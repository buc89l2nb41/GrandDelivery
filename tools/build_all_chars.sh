#!/usr/bin/env bash
# Rebuild every character + the cow from their specs, then compress for the web. (METHODS §18-19)
set -e
cd "$(dirname "$0")/.."
BL="${BLENDER:-D:/Program Files/Blender Foundation/Blender 5.1/blender.exe}"
export BLENDER_USER_RESOURCES="${BLENDER_USER_RESOURCES:-D:/Claude/GrandDelivery/_blender_user}"
for spec in tools/chars/*.json; do
  echo "== $spec"; "$BL" -b -P tools/bl_human.py -- "$spec" 2>&1 | grep -E "EXPORTED|ATLAS|Error|Traceback" || true
done
"$BL" -b --factory-startup -P tools/bl_cow.py -- assets_src/chars/cow.glb 2>&1 | grep -E "COW|EXPORTED|Error|Traceback" || true
node tools/build_chars.mjs assets_src/chars public/chars 1024
