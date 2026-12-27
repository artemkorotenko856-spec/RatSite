#!/usr/bin/env bash
set -euo pipefail

VER="${GO_VERSION:-1.23.4}"
DIR="$PWD/tools"
mkdir -p "$DIR"

if [ ! -x "$DIR/go/bin/go" ]; then
  echo "==> устанавливаю go $VER"
  for i in 1 2 3; do
    if curl -fsSL --retry 3 "https://go.dev/dl/go${VER}.linux-amd64.tar.gz" -o /tmp/go.tgz; then
      break
    fi
    echo "==> попытка $i не удалась, повтор"
    sleep 3
  done
  tar -C "$DIR" -xzf /tmp/go.tgz
  rm -f /tmp/go.tgz
fi

export GOROOT="$DIR/go"
export PATH="$GOROOT/bin:$PATH"
export GOCACHE="$DIR/gocache"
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
  echo "==> кэш: $(du -sh "$GOCACHE" 2>/dev/null | cut -f1)"
fi

echo "==> go готов"
