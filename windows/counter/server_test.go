package main

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestEmbeddedFiles(t *testing.T) {
	index, worker := []byte("home"), []byte("worker")
	raw := []byte(fmt.Sprintf(`{"version":"0.6.0-test.1","files":{"/index.html":"%s","/manifest.webmanifest":"%s"}}`, digest(index), digest(index)))
	files := fstest.MapFS{"index.html": {Data: index}, "manifest.webmanifest": {Data: index}, "sw.js": {Data: worker}, "release.json": {Data: raw}, "private.key": {Data: index}}
	assets, licensed, err := load(files, digest(raw), digest(worker))
	if err != nil || licensed || len(assets) != 4 {
		t.Fatal(err)
	}
	for _, name := range []string{"index.html", "sw.js", "release.json"} {
		saved := files[name]
		files[name] = &fstest.MapFile{Data: []byte("changed")}
		if _, _, err := load(files, digest(raw), digest(worker)); err == nil {
			t.Fatal(name)
		}
		files[name] = saved
	}
}

func TestLoopbackOnly(t *testing.T) {
	host := address(true)
	if host == address(false) {
		t.Fatal("shared shop origin")
	}
	h := handler(host, map[string][]byte{"/index.html": []byte("shop")})
	for _, c := range []struct {
		method, host, url, origin, site string
		want                            int
	}{
		{"GET", host, "/?sole-try=token", "", "none", 200},
		{"HEAD", host, "/", "http://" + host, "same-origin", 200},
		{"POST", host, "/", "", "", 403},
		{"GET", "external.test", "/", "", "", 403},
		{"GET", host, "/", "https://external.test", "", 403},
		{"GET", host, "/", "", "cross-site", 403},
		{"GET", host, "/", "", "same-site", 403},
		{"GET", host, "/../issuer.pk8", "", "", 404},
		{"GET", host, "/admin.js", "", "", 404},
	} {
		req := httptest.NewRequest(c.method, "http://"+c.host+c.url, nil)
		req.Header.Set("Origin", c.origin)
		req.Header.Set("Sec-Fetch-Site", c.site)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != c.want || (c.want != 200 && w.Body.String() == "shop") {
			t.Fatal(c, w.Code)
		}
	}
}

func TestRelayPolicy(t *testing.T) {
	for _, bad := range []string{"", "http://example.com", "https://*.example.org", "https://a.com; script-src *", "https://a.com/path", "https://a.com https://b.com"} {
		if relayPolicy(bad) != "" {
			t.Fatal("unexpected relay origin")
		}
	}
	if relayPolicy("https://relay.example.org") != " https://relay.example.org" {
		t.Fatal("missing relay")
	}
}
