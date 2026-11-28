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
        "<button @click=\"handleAction('删除')\">删除</button>",
        "<button class=\"delete-option\" @click=\"handleAction('删除')\">删除</button>"
      ]
    ],
    "style": "\n<style scoped>\n\n.thread .recording-panel { display:grid; grid-template-columns:minmax(0,1fr); gap:8px; padding:10px var(--gutter); background:var(--toolbar); }\n.thread .record-status { display:flex; justify-content:center; gap:8px; font-size:13px; font-variant-numeric:tabular-nums; }\n.thread .record-status::before { content:''; width:7px; height:7px; align-self:center; border-radius:50%; background:#b73c45; }\n.thread .record-meter { width:100%; max-width:260px; margin-inline:auto; justify-content:center; }\n.thread .record-actions { display:grid; grid-template-columns:1fr 1.4fr; gap:8px; }\n.thread .record-actions button { min-height:44px; width:100%; font-size:14px; }\n.thread .record-actions .cancel-record { color:var(--ink); background:var(--canvas); }\n.thread .record-actions .record-submit { color:white; background:var(--accent); }\n.thread .message-actions-inner { box-sizing:border-box; padding:12px var(--gutter) max(12px,env(safe-area-inset-bottom)); }\n.thread .selected-message { overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }\n.thread .message-options { display:grid; }\n.thread .message-options button { text-align:left; justify-content:flex-start; padding-inline:10px; border-bottom:1px solid var(--line); font-size:14px; }\n.thread .message-options .delete-option { color:#922d35; }\n</style>\n"
  },
  "pages/chat-directory.vue": {
    "replacements": [
      [
        "<view class=\"directory\">",
        "<view class=\"directory\" :class=\"{ 'pinned-directory': pinned }\">"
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
if [[ -d "$baseline/node_modules" && ! -e "$runtime/node_modules" ]]; then
  ln -s "$baseline/node_modules" "$runtime/node_modules"
fi
