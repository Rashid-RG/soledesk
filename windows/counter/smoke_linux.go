// Local test harness for the same embedded bytes and HTTP handler as Windows.
package main

import (
	"fmt"
	"os"
)

func report(message string) { fmt.Fprintln(os.Stderr, message) }
func openCounter(url string, licensed bool) error {
	fmt.Println(url)
	_, err := fmt.Scanln()
	return err
}
