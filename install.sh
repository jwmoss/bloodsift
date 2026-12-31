#!/bin/sh
# Download a native binary. Run in a function so a partial pipe cannot install it.
install_bloodsift() (
  set -eu
  case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) platform=macos-arm64 ;;
  Linux-x86_64) platform=linux-x86_64 ;;
  Linux-aarch64 | Linux-arm64) platform=linux-arm64 ;;
  *)
    echo "Bloodsift supports Apple Silicon Macs and 64-bit Linux on ARM or x86." >&2
    exit 1
    ;;
  esac

  dest=${BLOODSIFT_INSTALL_DIR:-"$HOME/.local/bin"}
  asset="bloodsift-$platform.tar.gz"
  base=https://github.com/jwmoss/bloodsift/releases/latest/download
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/bloodsift.XXXXXXXX")
  stage=
  trap 'if [ -n "$stage" ]; then rm -f -- "$stage"; fi
    rm -f -- "$tmp/archive" "$tmp/checksums" "$tmp/bloodsift"
    rmdir "$tmp"' EXIT
  trap 'exit 1' HUP INT TERM

  download() {
    curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$base/$1" -o "$2"
  }
  download SHA256SUMS "$tmp/checksums"
  download "$asset" "$tmp/archive"
  expected=$(awk -v file="$asset" '$2 == file {print $1}' "$tmp/checksums")
  if command -v sha256sum >/dev/null; then
    actual=$(sha256sum <"$tmp/archive")
  else
    actual=$(shasum -a 256 <"$tmp/archive")
  fi
  if [ "${actual%% *}" != "$expected" ]; then
    echo "Bloodsift checksum mismatch. Installation stopped." >&2
    exit 1
  fi
  tar -xOzf "$tmp/archive" bloodsift >"$tmp/bloodsift"
  test -s "$tmp/bloodsift"
  mkdir -p "$dest"
  if [ -d "$dest/bloodsift" ]; then
    echo "Destination is a directory: $dest/bloodsift" >&2
    exit 1
  fi
  stage=$(mktemp "$dest/.bloodsift.XXXXXXXX")
  cp "$tmp/bloodsift" "$stage"
  chmod 755 "$stage"
  mv -f "$stage" "$dest/bloodsift"
  stage=
  echo "Installed $dest/bloodsift"
  case ":$PATH:" in
  *":$dest:"*) ;;
  *) echo "Add $dest to PATH to run bloodsift." ;;
  esac
)
install_bloodsift
