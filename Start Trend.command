#!/usr/bin/env bash
# Double-click in Finder to run Trend (production build) on this Mac.
# Pulls the market data the CSV is missing (last ~30 days from Yahoo) before starting.
# Also builds the Chrome extension for TradingView into extension/dist (see extension/README.md).
# Needs Node.js 20.9+; installs uv (which brings Python) on first run if it is missing.
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

pause_exit() { echo; read -r -p "Press Enter to close this window." _; exit "${1:-1}"; }

if ! command -v uv >/dev/null 2>&1; then
  echo "Trend needs 'uv' (it manages Python for the app)."
  read -r -p "Install it now from astral.sh? [Y/n] " ans
  case "$ans" in [nN]*) echo "See https://docs.astral.sh/uv/getting-started/installation/"; pause_exit ;; esac
  curl -LsSf https://astral.sh/uv/install.sh | sh || pause_exit
  export PATH="$HOME/.local/bin:$PATH"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Trend needs Node.js 20.9 or newer."
  if command -v brew >/dev/null 2>&1; then
    read -r -p "Install it now with Homebrew? [Y/n] " ans
    case "$ans" in [nN]*) pause_exit ;; esac
    brew install node || pause_exit
  else
    echo "Install the LTS version from https://nodejs.org, then double-click 'Start Trend' again."
    open "https://nodejs.org/en/download" 2>/dev/null
    pause_exit
  fi
fi

uv run --project backend --no-dev --locked --quiet python launcher/launch.py "$@"
status=$?
[ $status -eq 0 ] || pause_exit $status
