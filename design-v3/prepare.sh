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
node - "$runtime/src/pages" <<'CHAT_TOOLS_JS'
const fs = require('node:fs')
const path = require('node:path')
const rules = {
  "chat-directory.vue": [
    [
      "<view class=\"directory\">",
      "<view class=\"directory\" :class=\"{ 'message-search': !pinned }\">"
    ],
    [
      "        <template v-if=\"!query.trim()\">",
      "        <view class=\"categories\">\n          <button v-for=\"item in categories\" :key=\"item.label\" @click=\"query = item.label\">\n            <view class=\"tile\"><DesignIcon :name=\"item.icon\" :color=\"blue\" /></view>\n            <view><text class=\"name\">{{ item.label }}</text><text class=\"hint\">{{ item.hint }}</text></view>\n          </button>\n        </view>\n        <template v-if=\"!query.trim()\">"
    ],
    [
      "          <view class=\"section-title\">分类搜索</view>\n          <view class=\"categories\">\n            <button v-for=\"item in categories\" :key=\"item.label\" @click=\"query = item.label\">\n              <view class=\"tile\"><DesignIcon :name=\"item.icon\" :color=\"blue\" /></view>\n              <view><text class=\"name\">{{ item.label }}</text><text class=\"hint\">{{ item.hint }}</text></view>\n            </button>\n          </view>\n",
      ""
    ]
  ],
  "chat-tools.vue": [
    [
      "<view class=\"tools\" :class=\"{ dark: mode === 'image' }\">",
      "<view class=\"tools\" :class=\"{ dark: mode === 'image' }\" :data-tool=\"mode\">"
    ],
    [
      "    <PhoneStatus />",
      ""
    ],
    [
      "    <PhoneStatus bottom />",
      ""
    ]
  ]
}
const style = "\n<style scoped>\n\n.tools,.directory.message-search {\n  --toolbar:#fdfdfa; --nav:#fdfdfa; --surface:#f4f4ee; --paper:#fff;\n  --ink:#20352f; --muted:#586a61; --accent:#275b4d; --soft:#e3eee7; --line:#dce2da;\n  --inset:16px;\n  color:var(--ink); background:var(--surface);\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",system-ui,sans-serif;\n}\n.tools:not(.dark) .tools-header,.message-search .directory-header {\n  background:var(--toolbar); color:var(--ink); border-bottom:1px solid var(--line);\n  padding-inline:var(--inset); font-size:17px; line-height:25px; font-weight:600;\n}\n.tools-header button,.directory-header button { min-width:44px; min-height:44px; }\n.tools .tools-body,.message-search .directory-body { padding:12px var(--inset) 20px; }\n.tools:not(.dark) .hint,.message-search .hint { color:var(--muted); font-size:12px; line-height:18px; }\n.tools .tool-row,.message-search .popular-row {\n  box-sizing:border-box; min-height:62px; width:100%; margin:0; padding:8px 12px; gap:12px;\n  background:var(--paper); border-radius:0; border-bottom:1px solid var(--line); text-align:left;\n}\n.tools .bold,.message-search .popular-row .name { font-size:16px; line-height:23px; font-weight:600; margin:0; }\n.message-search .search,.tools .contact-search { background:var(--soft); min-height:44px; border-radius:11px; }\n.message-search .search :is(input,uni-input),.tools .contact-search :is(input,uni-input) { font-size:14px; line-height:22px; min-width:0; }\n.message-search .categories { grid-template-columns:repeat(4,minmax(0,1fr)); gap:4px; }\n.message-search .categories button { min-height:54px; display:grid; place-items:center; padding:4px 0; gap:2px; }\n.message-search .categories .tile { width:24px; height:24px; background:transparent; }\n.message-search .categories .name { font-size:12px; line-height:18px; margin:0; }\n.message-search .categories .hint { display:none; }\n.message-search .popular { margin-top:18px; }\n.tools .primary,.tools .check.checked { background:var(--accent); }\n.tools .soft,.tools .row-icon { background:var(--soft); color:var(--accent); }\n.tools .primary[disabled],.tools .soft[disabled] { opacity:.55; }\n.tools .gallery { gap:4px; }\n.tools .picker-footer { padding:8px var(--inset) max(12px,env(safe-area-inset-bottom)); background:var(--toolbar); border-top:1px solid var(--line); }\n.tools .buttons { gap:8px; grid-template-columns:1fr 1.3fr; }\n.tools.dark { background:#111713; color:#fdfdfa; }\n.tools.dark .tools-header,.tools.dark .image-actions { background:#111713; color:#fdfdfa; }\n.tools.dark .image-frame :is(image,uni-image) { height:clamp(220px,60dvh,590px); border-radius:0; }\n.tools .image-actions button { min-height:44px; }\n.tools .file-card { text-align:left; border-radius:12px; margin:4px 0 16px; padding:16px; border:1px solid var(--line); }\n.tools .quote { background:var(--soft); border-left:3px solid var(--accent); }\n.tools button { transition: background-color 160ms ease, transform 140ms ease; }\n.tools button:active,.message-search button:active { transform:scale(.985); }\n.tools button:focus-visible,.message-search button:focus-visible,.tools input:focus-visible,.message-search input:focus-visible { outline:2px solid #275b4d; outline-offset:2px; }\n@media(max-width:359px) { .tools,.directory.message-search { --inset:12px; } }\n@media(prefers-reduced-motion:reduce) { .tools button,.message-search button { transition:none; } }\n</style>\n"
for (const [file, replacements] of Object.entries(rules)) {
  const target = path.join(process.argv[2], file)
  let source = fs.readFileSync(target, 'utf8')
  for (const [before, after] of replacements) {
    if (!source.includes(before)) throw new Error(file + ': template anchor changed')
    source = source.replace(before, after)
  }
  fs.writeFileSync(target, source + style)
}
CHAT_TOOLS_JS
cp "$design_dir/call-friends/pages/"*.vue "$runtime/src/pages/"
if [[ -d "$baseline/node_modules" && ! -e "$runtime/node_modules" ]]; then
  ln -s "$baseline/node_modules" "$runtime/node_modules"
fi
