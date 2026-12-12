#!/bin/sh
# The gateway's gfx.h must be a byte-for-byte copy of the TAG's gfx.c
# (the Arduino build cannot include files outside the sketch folder).
# Fix a failure with: cp tag/dabao/screen/gfx.c gateway/baobid_gateway/gfx.h
cd "$(dirname "$0")/.." || exit 1
if cmp -s tag/dabao/screen/gfx.c gateway/baobid_gateway/gfx.h; then
  echo "gfx copy OK"
else
  echo "gateway/baobid_gateway/gfx.h differs from tag/dabao/screen/gfx.c" >&2
  exit 1
fi
