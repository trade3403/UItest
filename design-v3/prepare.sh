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
node - "$runtime/src/pages/app-sections.vue" <<'PROFILE_SETTINGS_JS'
const fs = require('node:fs')
const file = process.argv[2]
let page = fs.readFileSync(file, 'utf8')
const changes = [
  [
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53\" />",
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53 && ![43, 54, 55, 56, 58, 61, 62, 63].includes(screen)\" />"
  ],
  [
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53\" bottom />",
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53 && ![43, 54, 55, 56, 58, 61, 62, 63].includes(screen)\" bottom />"
  ],
  [
    "    <view v-else class=\"body list-body\" :class=\"{ 'profile-body': screen === 53 }\">",
    "    <view v-else-if=\"screen === 58\" class=\"body settings-index\">\n      <view v-for=\"group in [[59, 60], [61, 62, 63], [64]]\" :key=\"group[0]\" class=\"settings-group\">\n        <button v-for=\"target in group\" :key=\"target\" class=\"settings-link\" @click=\"navigate(target)\">\n          <text>{{ sections[target] }}</text><DesignIcon name=\"chevron\" color=\"#586a61\" />\n        </button>\n      </view>\n      <button v-if=\"meAccount\" class=\"settings-logout\" @click=\"logoutProfile\">退出登录</button>\n    </view>\n    <view v-else class=\"body list-body\" :class=\"{ 'profile-body': screen === 53 }\">"
  ],
  [
    "    <view v-if=\"nav\" class=\"nav\">",
    "    <view v-if=\"nav && screen !== 58\" class=\"nav\">"
  ],
  [
    "<text class=\"muted qr-hint\">扫一扫，添加我为好友</text>",
    "<text class=\"muted qr-hint\">{{ screen === 55 ? '二维码示意' : '扫一扫，添加我为好友' }}</text>"
  ],
  [
    "<text class=\"muted\">设备缓存占用</text>",
    "<text class=\"muted\">设备缓存占用 · 演示数据</text>"
  ]
]
for (const [before, after] of changes) {
  if (!page.includes(before)) throw new Error('Profile template anchor changed: ' + before)
  page = page.replace(before, after)
}
fs.writeFileSync(file, page + "\n<style scoped lang=\"scss\">\n\n.section:is(.screen-43,.screen-54,.screen-55,.screen-56,.screen-58,.screen-61,.screen-62,.screen-63) {\n  --surface:#f4f4ee; --paper:#fff; --toolbar:#fdfdfa; --ink:#20352f; --muted:#586a61;\n  --line:#dce2da; --accent:#275b4d; --soft:#e3eee7; --gutter:16px;\n  width:100%; max-width:480px; margin-inline:auto; color:var(--ink); background:var(--surface);\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",system-ui,sans-serif;\n  .top { background:var(--toolbar); border-bottom:1px solid var(--line); min-height:56px; padding-inline:var(--gutter); font-size:17px; line-height:25px; }\n  .top button,.primary,.secondary,.choice { min-height:44px; }\n  .body { min-height:0; overflow:auto; padding:16px var(--gutter) max(20px,env(safe-area-inset-bottom)); }\n  .muted { color:var(--muted); font-size:12px; line-height:18px; }\n  .primary { background:var(--accent); color:white; }\n  .secondary { background:var(--paper); color:var(--accent); border:1px solid var(--line); }\n  .list-row,.choice,.storage-row { width:100%; box-sizing:border-box; min-height:60px; margin:0; border-radius:0; background:var(--paper); border-bottom:1px solid var(--line); text-align:left; }\n  .row-text { min-width:0; overflow-wrap:anywhere; }\n  .row-text > :first-child { font-size:16px; line-height:23px; font-weight:600; }\n  .icon-tile { background:var(--soft); color:var(--accent); }\n}\n.screen-54 .edit-fields { background:var(--paper); padding:12px; border-radius:12px; margin:12px 0; }\n.screen-54 .edit-input { background:var(--surface); min-height:44px; font-size:14px; }\n.screen-55 .qr-card,.screen-63 .storage-card { background:var(--paper); border:1px solid var(--line); border-radius:12px; }\n.screen-55 .qr { max-width:100%; }\n.screen-58 .settings-group { background:var(--paper); border:1px solid var(--line); border-radius:12px; overflow:hidden; margin-bottom:12px; }\n.screen-58 .settings-link { display:flex; width:100%; align-items:center; justify-content:space-between; min-height:52px; padding:8px 12px; background:transparent; color:var(--ink); text-align:left; border-radius:0; }\n.screen-58 .settings-link + .settings-link { border-top:1px solid var(--line); }\n.screen-58 .settings-logout { width:100%; min-height:44px; color:#982f35; background:var(--paper); border-radius:10px; }\n.screen-61 .radio.selected { color:white; background:var(--accent); border-color:var(--accent); }\n.screen-61 .theme-choice:has(.selected) { background:var(--soft); }\n.screen-63 .meter > :first-child { background:var(--accent); }\n@media(max-width:359px) { .section:is(.screen-43,.screen-54,.screen-55,.screen-56,.screen-58,.screen-61,.screen-62,.screen-63) { --gutter:12px; } }\n</style>\n")
PROFILE_SETTINGS_JS
if [[ -d "$baseline/node_modules" && ! -e "$runtime/node_modules" ]]; then
  ln -s "$baseline/node_modules" "$runtime/node_modules"
fi
