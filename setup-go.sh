#!/usr/bin/env bash
set -euo pipefail

VER="${GO_VERSION:-1.23.4}"
DIR="$PWD/.tools"
mkdir -p "$DIR"

if [ ! -x "$DIR/go/bin/go" ]; then
  echo "==> устанавливаю go $VER"
  curl -fsSL "https://go.dev/dl/go${VER}.linux-amd64.tar.gz" -o /tmp/go.tgz
  tar -C "$DIR" -xzf /tmp/go.tgz
  rm -f /tmp/go.tgz
fi

export GOROOT="$DIR/go"
export PATH="$GOROOT/bin:$PATH"
export GOCACHE="${GOCACHE:-/tmp/gocache}"
export GOOS=windows
export GOARCH=amd64
export CGO_ENABLED=0
export GOTOOLCHAIN=local
export GOFLAGS=-p=1

go version

if [ -f agent.go ]; then
  echo "==> прогреваю кэш сборки"
  T=$(mktemp -d)
  cp agent.go "$T/"
  printf 'module agent\n\ngo 1.21\n' > "$T/go.mod"
  ( cd "$T" && go build -trimpath -o /tmp/warm.exe . )
  rm -rf "$T"
fi

echo "==> go готов"
