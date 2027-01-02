//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
)

func main() {
	dir := filepath.Join(os.TempDir(), "wr_test")
	os.MkdirAll(dir, 0o755)
	f, _ := os.Create(filepath.Join(dir, "alive.txt"))
	if f != nil {
		f.WriteString("ok " + time.Now().Format("15:04:05"))
		f.Close()
	}
	c := exec.Command("notepad.exe")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	c.Start()
	time.Sleep(3 * time.Second)
}
