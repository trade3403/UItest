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
node - "$runtime/src/pages" <<'REMAINING_UI_JS'
const fs = require('node:fs')
const path = require('node:path')
const edits = {
  "app-sections.vue": [
    [
      "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53\" />",
      "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53 && ![41, 44, 51, 52, 57, 59, 60, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)\" />"
    ],
    [
      "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53\" bottom />",
      "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53 && ![41, 44, 51, 52, 57, 59, 60, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)\" bottom />"
    ],
    [
      "<text>{{ call ? 'GlobalChat 通话' : title }}</text><view class=\"spacer\" />",
      "<text v-if=\"!state\">{{ screen === 51 ? '多人通话' : call ? 'GlobalChat 通话' : title }}</text><view class=\"spacer\" />"
    ],
    [
      "<text v-if=\"screen === 51\" class=\"muted\">产品研发群 · 6 人正在通话</text>",
      "<text v-if=\"screen === 51\" class=\"muted\">多人通话 · 界面演示</text>"
    ],
    [
      "    <view v-else class=\"body list-body\" :class=\"{ 'profile-body': screen === 53 }\">",
      "    <view v-else-if=\"screen === 44\" class=\"body file-directory\">\n      <view class=\"section-label\"><text>最近文件</text><text class=\"muted\">演示列表</text></view>\n      <template v-for=\"category in (['file', 'mic', 'image'] as const)\" :key=\"category\">\n        <view v-if=\"list.some(row => row[2] === category)\" class=\"file-group\">\n          <text class=\"file-group-title\">{{ category === 'file' ? '文档' : category === 'mic' ? '音频' : '图片' }}</text>\n          <button v-for=\"row in list.filter(row => row[2] === category)\" :key=\"row[0]\" class=\"list-row\" @click=\"rowAction(row)\">\n            <view class=\"icon-tile\"><DesignIcon :name=\"category\" color=\"#275b4d\" /></view>\n            <view class=\"row-text\"><text>{{ row[0] }}</text><text class=\"muted\">{{ row[1] }}</text></view>\n            <DesignIcon class=\"row-arrow\" name=\"chevron\" color=\"#586a61\" />\n          </button>\n        </view>\n      </template>\n    </view>\n    <view v-else class=\"body list-body\" :class=\"{ 'profile-body': screen === 53 }\">"
    ],
    [
      "<view class=\"section-label\"><text>详细资料</text><text class=\"muted\">数据均为模拟输入</text></view>",
      "<view class=\"section-label\"><text>反馈信息</text><text class=\"muted\">演示表单</text></view>"
    ]
  ],
  "chat-contacts.vue": [
    [
      "<view class=\"groups contacts\"",
      "<view class=\"groups contacts\" :data-management-mode=\"mode\""
    ],
    [
      "v-if=\"mode === 'list' || searching\" class=\"search-field\"",
      "v-if=\"mode === 'list' || mode === 'blocked' || searching\" class=\"search-field\""
    ]
  ]
}
const styles = "\n<style scoped lang=\"scss\">\n\n.section:is(.screen-41,.screen-44,.screen-51,.screen-52,.screen-57,.screen-59,.screen-60,.screen-64,.screen-65,.screen-66,.screen-67,.screen-68,.screen-69,.screen-70,.screen-71,.screen-72,.screen-73),.contacts:is([data-management-mode=\"settings\"],[data-management-mode=\"blocked\"]) {\n  --surface:#f4f4ee; --paper:#fff; --toolbar:#fdfdfa; --ink:#20352f; --muted:#586a61;\n  --line:#dce2da; --accent:#275b4d; --soft:#e3eee7; --gutter:16px;\n  width:100%; max-width:480px; margin-inline:auto; background:var(--surface); color:var(--ink);\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",system-ui,sans-serif;\n  .top,.group-header { background:var(--toolbar); border-bottom:1px solid var(--line); color:var(--ink); min-height:56px; font-size:17px; line-height:25px; padding-inline:var(--gutter); }\n  .top button,.group-header button,.primary { min-height:44px; }\n  .body,.group-body { min-height:0; padding-inline:var(--gutter); }\n  .muted,.hint { color:var(--muted); font-size:12px; line-height:18px; }\n  .list-row,.group-row { min-height:62px; width:100%; border-radius:0; margin:0; background:var(--paper); border-bottom:1px solid var(--line); text-align:left; box-sizing:border-box; }\n  .row-text,.row-content { min-width:0; overflow-wrap:anywhere; }\n  .row-text > :first-child,.group-row .title { font-size:16px; line-height:23px; font-weight:600; }\n  .icon-tile,.tile { background:var(--soft); color:var(--accent); }\n  .primary { background:var(--accent); color:#fff; }\n}\n.screen-41 .scanner-body { background:#14221c; color:#fdfdfa; }\n.screen-41 .scan-frame { width:min(70vw,300px); max-width:100%; }\n.screen-44 .file-directory { overflow:auto; }\n.screen-44 .file-group { margin:0 0 12px; border:1px solid var(--line); border-radius:12px; overflow:hidden; background:var(--paper); }\n.screen-44 .file-group-title { display:block; background:var(--soft); padding:8px 12px; font-weight:600; }\n.screen-51 .call-grid { gap:8px; }\n.screen-51 .caller { border-radius:12px; overflow:hidden; background:var(--soft); color:var(--ink); }\n.screen-66 .notice-card,.screen-68 .report-field { border:1px solid var(--line); border-radius:12px; background:var(--paper); }\n.screen-68 .report-field { padding:12px; }\n.section .state-body { display:flex; flex-direction:column; align-items:stretch; justify-content:center; gap:24px; }\n.section .state-bubble { background:var(--soft)!important; }\n.section .state-title { font-size:22px; line-height:30px; }\n.section .state-copy { text-align:center; }\n.section .state-actions { width:min(100%,360px); margin-inline:auto; }\n.section .state-actions button { min-height:44px; }\n@media(max-width:359px) { .section,.contacts { --gutter:12px; } }\n</style>\n"
for (const [name, replacements] of Object.entries(edits)) {
  const file = path.join(process.argv[2], name)
  let page = fs.readFileSync(file, 'utf8')
  for (const [before, after] of replacements) {
    if (!page.includes(before)) throw new Error(name + ': template anchor changed')
    page = page.replace(before, after)
  }
  fs.writeFileSync(file, page + styles)
}
REMAINING_UI_JS
if [[ -d "$baseline/node_modules" && ! -e "$runtime/node_modules" ]]; then
  ln -s "$baseline/node_modules" "$runtime/node_modules"
fi
