#!/usr/bin/env bash
# One-time setup on a Mac. Run:  ./setup_mac.sh
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v python3 >/dev/null; then
  echo "Python 3 is missing. Install it with:  brew install python@3.12"
  exit 1
fi

python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip >/dev/null
pip install -r requirements-mac.txt

mkdir -p ~/.jarvis
[ -f ~/.jarvis/.env ] || cp .env.example ~/.jarvis/.env

echo
python -m jarvis --check || true
echo
echo "Next:"
echo "  1. ./run --login         (log in to Claude, ChatGPT, Gemini once, then quit that Chrome)"
echo "  2. ant auth login        (or put ANTHROPIC_API_KEY in ~/.jarvis/.env)"
echo "  3. ./run                 (hold Right Option, speak, let go)"
echo "     ./run --wake          (or just say \"Hey Jarvis, open Claude\")"
