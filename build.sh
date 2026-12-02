#!/usr/bin/env bash
# Builds NodeForge for Windows (64-bit). Requires only Go 1.24+; there are no third-party modules.
set -euo pipefail
cd "$(dirname "$0")"
export CGO_ENABLED=0
mkdir -p dist cmd/nodeforge/stub
echo "1/3 runtime used inside exported applications"
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui" -o cmd/nodeforge/stub/player.bin ./cmd/player
echo "2/3 NodeForge editor"
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui" -o dist/NodeForge.exe ./cmd/nodeforge
echo "3/3 adding icon, version information and manifest"
go run ./tools/stamp dist/NodeForge.exe
ls -l dist/NodeForge.exe
