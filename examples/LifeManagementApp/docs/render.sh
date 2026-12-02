#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

D2="${D2:-d2}"
if ! command -v "$D2" >/dev/null 2>&1; then
  D2="$HOME/.local/bin/d2"
fi

"$D2" --layout=dagre --pad=40 docs/architecture.d2 docs/architecture.svg
"$D2" --layout=dagre --pad=40 --scale=1 docs/architecture.d2 docs/architecture.png
"$D2" --layout=dagre --pad=40 --scale=0.25 docs/architecture.d2 docs/architecture-preview.png

echo "rendered: docs/architecture.svg (vector), docs/architecture.png, docs/architecture-preview.png"
