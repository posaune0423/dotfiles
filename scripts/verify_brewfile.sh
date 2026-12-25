#!/bin/sh
# Enforce the Brewfile ownership contract: CLI tools belong to Nix, so a
# `brew` formula must not share a name with a Nix tool or appear in
# HOMEBREW_FORBIDDEN_FORMULAE (.zshenv), and no entry may be declared twice.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
BREWFILE="${BREWFILE:-$REPO_ROOT/.config/homebrew/Brewfile}"
NIX_TOOLS="${NIX_TOOLS:-$REPO_ROOT/nix/tools.nix}"
ZSHENV="${ZSHENV:-$REPO_ROOT/.zshenv}"
LOCKFILE="${BREW_LOCKFILE:-$REPO_ROOT/.config/homebrew/Brewfile.lock}"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-brewfile.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

# A missing input would otherwise parse as empty and pass silently.
for f in "$BREWFILE" "$NIX_TOOLS" "$ZSHENV" "$LOCKFILE"; do
  if [ ! -r "$f" ]; then
    echo "[fail] cannot read $f" >&2
    exit 1
  fi
done

FAIL=0

# Every check below (and update.sh's drift report) parses `type "name"` at
# column 0, and App Store apps by `id:`. Brewfile is Ruby, so reject any other
# spelling (single quotes, indentation, missing id) instead of skipping it.
grep -vnE '^[[:space:]]*(#|$)|^(tap|brew|cask) "[^"]+"|^mas "[^"]+", id: [0-9]+' "$BREWFILE" > "$WORK_DIR/unsupported" || true
if [ -s "$WORK_DIR/unsupported" ]; then
  echo '[fail] write declarations as: type "name" (double quotes, no indentation; mas needs id:):' >&2
  sed 's/^/  /' "$WORK_DIR/unsupported" >&2
  FAIL=1
fi

# `brew "tap/name/formula@1"` -> formula@1
sed -nE 's/^brew "([^"]+)".*/\1/p' "$BREWFILE" | sed 's#.*/##' | sort -u > "$WORK_DIR/brew"
sed 's/@.*//' "$WORK_DIR/brew" | sort -u > "$WORK_DIR/brew-unversioned"

# Homebrew formula -> Nix package, where the same tool goes by a different name.
cat > "$WORK_DIR/aliases" << 'EOF'
1password-cli _1password-cli
awscli awscli2
docker docker-client
ethereum go-ethereum
git-delta delta
libpq postgresql_17
mysql mysql84
mysql-client mysql84
node nodejs_26
pnpm pnpm_10
poppler poppler-utils
postgresql postgresql_17
sevenzip _7zz
EOF
awk 'NR == FNR { alias[$1] = $2; next } { print ($1 in alias) ? alias[$1] : $1 }' \
  "$WORK_DIR/aliases" "$WORK_DIR/brew-unversioned" | sort -u > "$WORK_DIR/brew-as-nix"

# One package per line: `tool`, `dotfiles.tool`, or `python3Packages.tool` -> tool
sed -nE 's/^  ([A-Za-z0-9_.-]+)( #.*)?$/\1/p' "$NIX_TOOLS" |
  sed 's/.*\.//' | sort -u > "$WORK_DIR/nix"
if [ ! -s "$WORK_DIR/nix" ]; then
  echo "[fail] no tools found in $NIX_TOOLS" >&2
  FAIL=1
fi

sed -nE 's/^(tap|brew|cask|mas) "([^"]+)".*/\1 \2/p' "$BREWFILE" | sort | uniq -d > "$WORK_DIR/duplicates"
if [ -s "$WORK_DIR/duplicates" ]; then
  echo "[fail] declared more than once in Brewfile:" >&2
  sed 's/^/  /' "$WORK_DIR/duplicates" >&2
  FAIL=1
fi

comm -12 "$WORK_DIR/brew-as-nix" "$WORK_DIR/nix" > "$WORK_DIR/overlap"
if [ -s "$WORK_DIR/overlap" ]; then
  echo "[fail] managed by both Homebrew and Nix (keep it in Nix only):" >&2
  sed 's/^/  /' "$WORK_DIR/overlap" >&2
  FAIL=1
fi

# Forbidden names are unversioned, so `openjdk@17` must match `openjdk`.
sed -nE 's/^export HOMEBREW_FORBIDDEN_FORMULAE="([^"]*)".*/\1/p' "$ZSHENV" |
  tr ' ' '\n' | sed '/^$/d' | sort -u > "$WORK_DIR/forbidden"
if [ ! -s "$WORK_DIR/forbidden" ]; then
  echo "[fail] HOMEBREW_FORBIDDEN_FORMULAE not found in $ZSHENV" >&2
  FAIL=1
fi
comm -12 "$WORK_DIR/brew-unversioned" "$WORK_DIR/forbidden" > "$WORK_DIR/forbidden-hits"
if [ -s "$WORK_DIR/forbidden-hits" ]; then
  echo "[fail] listed in HOMEBREW_FORBIDDEN_FORMULAE (add it to nix/tools.nix instead):" >&2
  sed 's/^/  /' "$WORK_DIR/forbidden-hits" >&2
  FAIL=1
fi

# scripts/brew-lock.sh reads `formula version` lines and pins by formula name,
# so a locked formula must also be declared in the Brewfile.
sed -e 's/#.*//' -e '/^[[:space:]]*$/d' "$LOCKFILE" > "$WORK_DIR/lock"
grep -vE '^[^[:space:]]+ [^[:space:]]+$' "$WORK_DIR/lock" > "$WORK_DIR/lock-unsupported" || true
if [ -s "$WORK_DIR/lock-unsupported" ]; then
  echo "[fail] write Brewfile.lock entries as: formula version" >&2
  sed 's/^/  /' "$WORK_DIR/lock-unsupported" >&2
  FAIL=1
fi
awk '{ print $1 }' "$WORK_DIR/lock" | sort -u > "$WORK_DIR/lock-names"
comm -23 "$WORK_DIR/lock-names" "$WORK_DIR/brew" > "$WORK_DIR/lock-undeclared"
if [ -s "$WORK_DIR/lock-undeclared" ]; then
  echo "[fail] locked in Brewfile.lock but not declared as a formula in Brewfile:" >&2
  sed 's/^/  /' "$WORK_DIR/lock-undeclared" >&2
  FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then
  exit 1
fi

echo "[ok] Brewfile has no duplicates, no formula owned by Nix, and declares every locked formula"
