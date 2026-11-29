#!/usr/bin/env bash
set -euo pipefail
design_dir="$(cd "$(dirname "$0")" && pwd)"
baseline="$design_dir/../original/apps/globalchat_uniapp"
runtime="$design_dir/.app"
mkdir -p "$runtime/src"
cp "$baseline"/{package.json,package-lock.json,index.html,tsconfig.json,vite.config.ts} "$runtime/"
cp -a "$baseline/src/." "$runtime/src/"
cp "$baseline/src/pages/chat-single.vue" "$runtime/src/pages/chat-single-baseline.vue"
node - "$runtime/src/pages.json" <<'JS'
const fs = require('node:fs')
const path = process.argv[2]
const tokenModule = path.replace(/pages\.json$/, 'theme/tokens.ts')
const tokens = fs.readFileSync(tokenModule, 'utf8')
fs.writeFileSync(tokenModule, tokens.replace('../../../../design/', '../../../../original/design/'))
const config = JSON.parse(fs.readFileSync(path, 'utf8'))
const chat = config.pages.find(page => page.path === 'pages/chat-single')
config.pages.push({ ...chat, path: 'pages/chat-single-baseline' })
fs.writeFileSync(path, JSON.stringify(config, null, 2))
JS
cp -a "$design_dir/pages" "$design_dir/static" "$runtime/src/"
node "$design_dir/scripts/apply-four-tabs.mjs" "$runtime"
cp "$design_dir/call-friends/pages/"*.vue "$runtime/src/pages/"
if [[ -d "$baseline/node_modules" && ! -e "$runtime/node_modules" ]]; then
  ln -s "$baseline/node_modules" "$runtime/node_modules"
fi
