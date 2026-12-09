#!/usr/bin/env bash
set -euo pipefail
design_dir="$(cd "$(dirname "$0")" && pwd)"
baseline="$design_dir/../original/apps/globalchat_uniapp"
runtime="$design_dir/.app"
mkdir -p "$runtime/src"
cp "$baseline"/{package.json,package-lock.json,index.html,tsconfig.json,vite.config.ts} "$runtime/"
cp -a "$baseline/src/." "$runtime/src/"
cp "$baseline/src/pages/chat-single.vue" "$runtime/src/pages/chat-single-baseline.vue"
# Retained group calls must return to the real conversation, not the design demonstration.
sed -i "s@/pages/chat-single?group=@/pages/chat-single-baseline?group=@g" "$runtime/src/pages/group-call-live.vue"
sed -i "s@/pages/chat-single?\x27+@/pages/chat-single-baseline?\x27+@g" "$runtime/src/pages/chat-single-baseline.vue"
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
node "$design_dir/scripts/apply-group-design.mjs" "$runtime"
node "$design_dir/scripts/apply-call-friends.mjs" "$runtime"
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
const style = "\n<style scoped>\n\n.tools,.directory.message-search {\n  --toolbar:#fdfdfa; --nav:#fdfdfa; --surface:#f4f4ee; --paper:#fff;\n  --ink:#20352f; --muted:#586a61; --accent:#275b4d; --soft:#e3eee7; --line:#dce2da;\n  --inset:16px;\n  color:var(--ink); background:var(--surface);\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",system-ui,sans-serif;\n}\n.tools:not(.dark) .tools-header,.message-search .directory-header {\n  background:var(--toolbar); color:var(--ink); border-bottom:1px solid var(--line);\n  padding-inline:var(--inset); font-size:17px; line-height:25px; font-weight:600;\n}\n.tools-header button,.directory-header button { min-width:44px; min-height:44px; }\n.tools .tools-body,.message-search .directory-body { padding:12px var(--inset) 20px; }\n.tools:not(.dark) .hint,.message-search .hint { color:var(--muted); font-size:12px; line-height:18px; }\n.tools .tool-row,.message-search .popular-row {\n  box-sizing:border-box; min-height:62px; width:100%; margin:0; padding:8px 12px; gap:12px;\n  background:var(--paper); border-radius:0; border-bottom:1px solid var(--line); text-align:left;\n}\n.tools .bold,.message-search .popular-row .name { font-size:16px; line-height:23px; font-weight:600; margin:0; }\n.message-search .search,.tools .contact-search { background:var(--soft); min-height:44px; border-radius:11px; }\n.message-search .search :is(input,uni-input),.tools .contact-search :is(input,uni-input) { font-size:14px; line-height:22px; min-width:0; }\n.message-search .categories { grid-template-columns:repeat(4,minmax(0,1fr)); gap:4px; }\n.message-search .categories button { min-height:54px; display:grid; place-items:center; padding:4px 0; gap:2px; }\n.message-search .categories .tile { width:24px; height:24px; background:transparent; }\n.message-search .categories .name { font-size:12px; line-height:18px; margin:0; }\n.message-search .categories .hint { display:none; }\n.message-search .popular { margin-top:18px; }\n.tools .primary,.tools .check.checked { background:var(--accent); }\n.tools .soft,.tools .row-icon { background:var(--soft); color:var(--accent); }\n.tools .primary[disabled],.tools .soft[disabled] { opacity:.55; }\n.tools .gallery { gap:4px; }\n.tools .picker-footer { padding:8px var(--inset) max(12px,env(safe-area-inset-bottom)); background:var(--toolbar); border-top:1px solid var(--line); }\n.tools .buttons { gap:8px; grid-template-columns:1fr 1.3fr; }\n.tools.dark { background:#111713; color:#fdfdfa; }\n.tools.dark .tools-header,.tools.dark .image-actions { background:#111713; color:#fdfdfa; }\n.tools.dark .image-frame :is(image,uni-image) { height:clamp(220px,60dvh,590px); border-radius:0; }\n.tools .image-actions button { min-height:44px; }\n.tools .file-card { text-align:left; border-radius:12px; margin:4px 0 16px; padding:16px; border:1px solid var(--line); }\n.tools .quote { background:var(--soft); border-left:3px solid var(--accent); }\n@media(max-width:359px) { .tools,.directory.message-search { --inset:12px; } }\n</style>\n"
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
node - "$runtime/src/pages/app-sections.vue" <<'PROFILE_SETTINGS_JS'
const fs = require('node:fs')
const file = process.argv[2]
let page = fs.readFileSync(file, 'utf8')
const changes = [
  [
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53\" />",
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53 && ![41, 43, 44, 51, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)\" />"
  ],
  [
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53\" bottom />",
    "    <PhoneStatus v-if=\"screen !== 45 && screen !== 53 && ![41, 43, 44, 51, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)\" bottom />"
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
node - "$runtime/src/pages" <<'REMAINING_UI_JS'
const fs = require('node:fs')
const path = require('node:path')
const edits = {
  "app-sections.vue": [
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
node - "$runtime/src" <<'CHAT_INTERACTIONS_JS'
const fs = require('node:fs')
const path = require('node:path')
const screens = {
  "components/ChatComposerPanel.vue": {
    "replacements": [
      [
        "const tabs: {label:string; key:Exclude<ComposerPanel,'attachments'>}[] = [\n  {label:'最近',key:'recent'},{label:'表情',key:'recent'},{label:'动物',key:'recent'},\n  {label:'美食',key:'recent'},{label:'运动',key:'recent'},{label:'贴纸',key:'store'},\n  {label:'GIF',key:'gif'},{label:'收藏',key:'favorites'},\n]\nconst activeRecent = ref(0)\n",
        "const tabs: {label:string; key:Exclude<ComposerPanel,'attachments'>}[] = [\n  {label:'最近',key:'recent'}, {label:'收藏',key:'favorites'},\n  {label:'GIF',key:'gif'}, {label:'商店',key:'store'},\n]\n"
      ],
      [
        "v-for=\"(item,index) in tabs\" :key=\"item.label\" :class=\"{active: panel === item.key && (item.key !== 'recent' || activeRecent === index)}\" @click=\"activeRecent = index; emit('change',item.key)\"",
        "v-for=\"item in tabs\" :key=\"item.key\" :class=\"{active: panel === item.key}\" :aria-pressed=\"panel === item.key\" @click=\"emit('change',item.key)\""
      ]
    ],
    "style": "\n<style scoped>\n\n.panel:not(.panel-attachments) { box-sizing:border-box; background:#fdfdfa; color:#20352f; padding:0 12px 10px; border-top:1px solid #dce2da; }\n.panel:not(.panel-attachments) .panel-tabs { grid-template-columns:repeat(4,minmax(0,1fr)); position:sticky; top:0; z-index:1; gap:4px; background:#fdfdfa; padding:4px 0; }\n.panel:not(.panel-attachments) .panel-tabs button { min-height:44px; color:#586a61; border-radius:9px; font-size:13px; line-height:18px; }\n.panel:not(.panel-attachments) .panel-tabs .active { background:#e3eee7; color:#275b4d; font-weight:600; }\n.panel:not(.panel-attachments) .panel-tabs .active::after { display:none; }\n.panel .emoji-grid button,.panel .panel-heading button { min-height:44px; }\n.panel .recent { grid-template-columns:repeat(7,minmax(0,1fr)); }\n.panel .gif-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }\n.panel .gif-search { min-height:44px; background:#e3eee7; }\n.panel .gif-grid button,.panel .stickers button { background:#f4f4ee; border:1px solid #dce2da; }\n@media(max-width:359px) { .panel .recent { grid-template-columns:repeat(6,minmax(0,1fr)); } }\n</style>\n"
  },
  "pages/chat-single.vue": {
    "replacements": [
      [
        "import { nextTick, ref } from 'vue'",
        "import { nextTick, ref, watch } from 'vue'"
      ],
      [
        "const recording = ref(false)",
        "const recording = ref(false)\nconst elapsedRecording = ref('00:00')\nwatch(recording, (active, _, onCleanup) => {\n  elapsedRecording.value = '00:00'\n  if (!active) return\n  const started = Date.now()\n  const ticker = setInterval(() => {\n    const seconds = Math.floor((Date.now() - started) / 1000)\n    elapsedRecording.value = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')\n  }, 250)\n  onCleanup(() => clearInterval(ticker))\n})"
      ],
      [
        "    <view v-if=\"recording\" class=\"recording\">\n      <text>正在真实录音 · 点击发送 / 取消</text>\n      <view class=\"record-meter\"><text v-for=\"i in 12\" :key=\"i\" /></view>\n      <button aria-label=\"完成录音并发送语音\" :disabled=\"sending\" @click=\"finishRecording\"><DesignIcon name=\"mic\" color=\"white\" /></button>\n      <button class=\"cancel-record\" aria-label=\"取消录音\" @click=\"cancelRecording\">取消</button>\n    </view>\n",
        "    <view v-if=\"recording\" class=\"recording recording-panel\">\n      <view class=\"record-status\"><text>正在录音</text><text>{{ elapsedRecording }}</text></view>\n      <view class=\"record-meter\" aria-hidden=\"true\"><text v-for=\"i in 12\" :key=\"i\" /></view>\n      <view class=\"record-actions\">\n        <button class=\"cancel-record\" @click=\"cancelRecording\">取消</button>\n        <button class=\"record-submit\" :disabled=\"sending\" @click=\"finishRecording\">{{ sending ? '发送中…' : '结束并发送' }}</button>\n      </view>\n    </view>\n"
      ],
      [
        "<button v-if=\"!socialConfigured || selectedRealMessage()\" :disabled=\"mutationBusy || sending\" id=\"gc-message-delete\" @click=\"handleAction('删除')\">删除</button>",
        "<button v-if=\"!socialConfigured || selectedRealMessage()\" :disabled=\"mutationBusy || sending\" id=\"gc-message-delete\" class=\"delete-option\" @click=\"handleAction('删除')\">删除</button>"
      ]
    ],
    "style": "\n<style scoped>\n\n.thread .recording-panel { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; padding:10px var(--gutter); background:var(--toolbar); }\n.thread .record-status { display:flex; justify-content:center; gap:8px; font-size:13px; font-variant-numeric:tabular-nums; }\n.thread .record-status::before { content:''; width:7px; height:7px; align-self:center; border-radius:50%; background:#b73c45; }\n.thread .record-meter { width:100%; max-width:260px; margin-inline:auto; justify-content:center; }\n.thread .record-actions { display:grid; grid-template-columns:1fr 1.4fr; gap:8px; }\n.thread .record-actions button { min-height:44px; width:100%; font-size:14px; }\n.thread .record-actions .cancel-record { color:var(--ink); background:var(--canvas); }\n.thread .record-actions .record-submit { color:white; background:var(--accent); }\n.thread .message-actions-inner { box-sizing:border-box; padding:12px var(--gutter) max(12px,env(safe-area-inset-bottom)); }\n.thread .selected-message { overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }\n.thread .message-options { display:grid; }\n.thread .message-options button { text-align:left; justify-content:flex-start; padding-inline:10px; border-bottom:1px solid var(--line); font-size:14px; }\n.thread .message-options .delete-option { color:#922d35; }\n</style>\n"
  },
  "pages/chat-directory.vue": {
    "replacements": [
      [
        "<view class=\"directory\" :class=\"{ 'message-search': !pinned }\">",
        "<view class=\"directory\" :class=\"pinned ? 'pinned-directory' : 'message-search'\">"
      ],
      [
        "    <PhoneStatus />",
        "    <PhoneStatus v-if=\"!pinned\" />"
      ],
      [
        "    <PhoneStatus bottom />",
        "    <PhoneStatus v-if=\"!pinned\" bottom />"
      ]
    ],
    "style": "\n<style scoped>\n\n.directory.pinned-directory { background:#f4f4ee; color:#20352f; }\n.pinned-directory .directory-header { background:#fdfdfa; border-bottom:1px solid #dce2da; min-height:56px; }\n.pinned-directory .directory-body { padding:12px 16px; }\n.pinned-directory .pinned-row { background:#fff; min-height:64px; margin:0; border-radius:0; border-bottom:1px solid #dce2da; padding:8px 12px; box-sizing:border-box; }\n.pinned-directory .name { margin:0; font-size:16px; line-height:23px; font-weight:600; }\n.pinned-directory .hint { color:#586a61; font-size:12px; line-height:18px; }\n.pinned-directory .section-title button { min-height:44px; color:#275b4d; }\n.pinned-directory .pin-note { background:#e3eee7; }\n</style>\n"
  }
}
for (const [name, { replacements, style }] of Object.entries(screens)) {
  const target = path.join(process.argv[2], name)
  let source = fs.readFileSync(target, 'utf8')
  for (const [before, after] of replacements) {
    if (!source.includes(before)) throw new Error(name + ': template anchor changed')
    source = source.replace(before, after)
  }
  fs.writeFileSync(target, source + style)
}
CHAT_INTERACTIONS_JS
node "$design_dir/scripts/prepare-forest-final.mjs" "$runtime"
if [[ -d "$baseline/node_modules" && ! -e "$runtime/node_modules" ]]; then
  ln -s "$baseline/node_modules" "$runtime/node_modules"
fi
