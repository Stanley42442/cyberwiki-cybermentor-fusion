#!/bin/sh
# CyberWiki on a phone (Acode terminal, Alpine Linux). Safe to run again.
# Usage: sh scripts/phone-setup.sh
set -eu

REF=edksbqtouccmbvlrtnsw
CLI=2.103.0   # same version as the laptop
cd "$(dirname "$0")/.."

case "$(uname -m)" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64) ARCH=amd64 ;;
  *) echo "This terminal is $(uname -m). The Supabase CLI has no build for it. Stop here and tell Claude."; exit 1 ;;
esac

apk update
apk add bash git curl nodejs npm direnv

if ! command -v supabase >/dev/null 2>&1; then
  pkg=$(mktemp -d)/supabase.apk
  curl -fL -o "$pkg" "https://github.com/supabase/cli/releases/download/v$CLI/supabase_${CLI}_linux_$ARCH.apk"
  apk add --allow-untrusted "$pkg"
  rm -f "$pkg"
fi
command -v pnpm >/dev/null 2>&1 || npm install -g pnpm@10

grep -qs 'direnv hook bash' "$HOME/.bashrc" || echo 'eval "$(direnv hook bash)"' >> "$HOME/.bashrc"
grep -qs 'bashrc' "$HOME/.profile" || echo '[ -n "$BASH_VERSION" ] && . "$HOME/.bashrc"' >> "$HOME/.profile"

grep -qx '.envrc' .gitignore || echo '.envrc' >> .gitignore
if [ ! -f .envrc ]; then
  printf 'Paste the Supabase access token (hidden), then press return: '
  stty -echo; read -r token; stty echo; echo
  [ -n "$token" ] || { echo "No token entered."; exit 1; }
  (umask 077; printf 'export SUPABASE_ACCESS_TOKEN="%s"\n' "$token" > .envrc)
fi
direnv allow

echo
echo "node $(node -v), pnpm $(pnpm -v), supabase $(supabase --version)"
echo "Ready. Type: bash"
