#!/usr/bin/env bash
# NSIS calls this for the temporary uninstaller and the final installer.
set -euo pipefail
file=$1
out="$file.signed"
osslsigncode sign -certs test.crt -key test.key -h sha256 -n "SoleDesk TEST ONLY" -in "$file" -out "$out"
osslsigncode verify -CAfile test.crt -in "$out"
mv "$out" "$file"
