package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"time"
)

var types = map[string]string{
	".woff2": "font/woff2",
	".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8",
	".json": "application/json", ".webmanifest": "application/manifest+json",
	".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
}

type release struct {
	Version string
	Issuer  string
	Files   map[string]string
}

func digest(data []byte) string { return fmt.Sprintf("%x", sha256.Sum256(data)) }

func address(licensed bool) string {
	if licensed {
		return "127.0.0.1:48762"
	}
	return "127.0.0.1:48761"
}

// Pin both the manifest and service worker inside the executable. Never serve
// from the working directory, the installed folder or the browser profile.
func load(files fs.FS, manifestHash, workerHash string) (map[string][]byte, bool, error) {
	invalid := errors.New("Invalid SoleDesk TEST package. Keep your shop data and contact the publisher.")
	raw, err := fs.ReadFile(files, "release.json")
	var r release
	if err != nil || digest(raw) != manifestHash || json.Unmarshal(raw, &r) != nil ||
		!regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+-test\.[0-9]+$`).MatchString(r.Version) ||
		r.Files["/index.html"] == "" || r.Files["/manifest.webmanifest"] == "" || r.Files["/sw.js"] != "" {
		return nil, false, invalid
	}
	r.Files["/sw.js"] = workerHash
	assets := map[string][]byte{"/release.json": raw}
	for name, hash := range r.Files {
		if !strings.HasPrefix(name, "/") || !fs.ValidPath(name[1:]) || types[path.Ext(name)] == "" || name == "/release.json" {
			return nil, false, invalid
		}
		data, err := fs.ReadFile(files, name[1:])
		if err != nil || digest(data) != hash {
			return nil, false, invalid
		}
		assets[name] = data
	}
	return assets, r.Issuer != "", nil
}

func relayPolicy(origin string) string {
	if regexp.MustCompile(`^(https://[A-Za-z0-9.-]+(:[0-9]{1,5})?|http://127[.]0[.]0[.]1:[0-9]{1,5})$`).MatchString(origin) {
		return " " + origin
	}
	return ""
}

func handler(host string, files map[string][]byte) http.Handler {
	relay := relayPolicy(os.Getenv("SOLEDESK_TEST_RELAY"))
	// The initial page contains one inline rollback watchdog. Permit just its bytes.
	watchdog := ""
	if match := regexp.MustCompile(`(?s)<script>(.*?)</script>`).FindSubmatch(files["/index.html"]); match != nil {
		sum := sha256.Sum256(match[1])
		watchdog = " 'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
		if r.Host != host || (origin != "" && origin != "http://"+host) ||
			(site != "" && site != "none" && site != "same-origin") || (r.Method != "GET" && r.Method != "HEAD") {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		name := r.URL.Path
		if name == "/" {
			name = "/index.html"
		}
		data, ok := files[name]
		if !ok {
			http.NotFound(w, r)
			return
		}
		h := w.Header()
		h.Set("Content-Type", types[path.Ext(name)])
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; connect-src 'self'"+relay+"; script-src 'self'"+watchdog+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
		if r.Method == "GET" {
			w.Write(data)
		}
	})
}

func serve(assets map[string][]byte, licensed bool) error {
	host := address(licensed)
	listener, err := net.Listen("tcp4", host)
	if err != nil {
		return errors.New("The counter is already open or its local address is busy. Close other SoleDesk windows and retry.")
	}
	defer listener.Close()
	server := &http.Server{Handler: handler(host, assets), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 30 * time.Second}
	defer server.Close()
	go server.Serve(listener)
	return openCounter("http://"+host+"/", licensed)
}
