//go:build packaged

package main

import (
	"embed"
	"io/fs"
	"os"
)

//go:embed payload
var bundle embed.FS
var manifestHash, workerHash string

func main() {
	files, _ := fs.Sub(bundle, "payload")
	assets, licensed, err := load(files, manifestHash, workerHash)
	if err == nil {
		err = serve(assets, licensed)
	}
	if err != nil {
		report(err.Error())
		os.Exit(1)
	}
}
