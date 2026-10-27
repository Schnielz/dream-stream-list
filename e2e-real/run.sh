#!/bin/sh
set -eu
DREAM_STREAM_E2E_DIR=$(mktemp -d "${TMPDIR:-/tmp}/dream-stream-e2e.XXXXXXXX")
export DREAM_STREAM_E2E_DIR
trap 'rm -rf "$DREAM_STREAM_E2E_DIR"' EXIT HUP INT TERM
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$DREAM_STREAM_E2E_DIR/key.pem" -out "$DREAM_STREAM_E2E_DIR/cert.pem" -days 1 -subj '/CN=127.0.0.1' >/dev/null 2>&1
npm run build:api
npm run build:web
./node_modules/.bin/playwright test --config playwright.real.config.ts
