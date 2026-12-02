#!/usr/bin/env bash
# Every submodule entry in the checked-out commit needs a line in .gitmodules: without one,
# actions/checkout with persist-credentials: false fails, and so does every workflow after that.
set -euo pipefail
known="$(git config --file .gitmodules --get-regexp '^submodule\..*\.path$' | cut -d' ' -f2-)"
missing=0
while read -r path; do
  if ! grep -qxF -- "$path" <<< "$known"; then
    echo "::error::${path} is a submodule entry with no line in .gitmodules"
    missing=1
  fi
done < <(git ls-tree -r HEAD | awk -F'\t' '$1 ~ /^160000/ { print $2 }')
exit "$missing"
