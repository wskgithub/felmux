#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../native"
cargo build --locked --release --target-dir target
tmp=$(mktemp target/release/term_transport.XXXXXX)
trap 'rm -f -- "$tmp"' EXIT
cp target/release/libterm_transport.so "$tmp"
chmod 644 "$tmp"
mv "$tmp" target/release/term_transport.node
node -e 'const codec = require("./target/release/term_transport.node")
const data = Buffer.from("%output %1 a\\015\n")
const rows = new Uint32Array(4)
if (codec.decode(data, rows) !== 1 || data[1] !== 13 || rows[2] !== 2) throw Error("invalid transport")'
