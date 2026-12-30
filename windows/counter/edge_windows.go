package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

func report(message string) {
	title, _ := syscall.UTF16PtrFromString("SoleDesk TEST")
	body, _ := syscall.UTF16PtrFromString(message)
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), 0x10)
}

func openCounter(url string, licensed bool) error {
	base := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(base) {
		return errors.New("Cannot locate the local Windows user profile.")
	}
	edition := "Evaluation"
	if licensed {
		edition = "Licensed"
	}
	profile := filepath.Join(base, "RS Nextward", "SoleDesk TEST", edition, "Profile")
	for _, dir := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles")} {
		if !filepath.IsAbs(dir) {
			continue
		}
		edge := filepath.Join(dir, "Microsoft", "Edge", "Application", "msedge.exe")
		if _, err := os.Stat(edge); err != nil {
			continue
		}
		cmd := exec.Command(edge, "--user-data-dir="+profile, "--no-first-run", "--disable-background-mode", "--app="+url)
		if err := cmd.Run(); err != nil {
			return errors.New("Edge stopped unexpectedly. Reopen SoleDesk and check the last transaction before retrying.")
		}
		return nil
	}
	return errors.New("Microsoft Edge is required. Ask your administrator to install Edge and reopen SoleDesk.")
}
