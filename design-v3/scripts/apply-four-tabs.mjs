import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const edits = {
  "chat-contacts": [
    [
      "<view class=\"group-header\">",
      "<view class=\"group-header\" :class=\"{ 'directory-header': mode === 'list' }\">"
    ],
    [
      "<view v-if=\"mode === 'list' || searching\" class=\"search-field\">",
      "<view v-if=\"mode === 'list' || searching\" class=\"search-field\">"
    ],
    [
      "        <view class=\"group-section\"><view><text class=\"title\">{{ mode === 'list' ? '常用联系人' : mode === 'settings' ? '偏好与安全控制' : '最近' }}</text><text class=\"hint\">{{ mode === 'list' ? '按最近互动排序' : mode === 'settings' ? '开关与参数均为设计预览' : (socialConfigured ? (mode === 'blocked' ? '服务端黑名单 · 点击解除' : '真实账号数据') : '本地模拟列表') }}</text></view><button v-if=\"mode === 'requests' || mode === 'add' || mode === 'blocked'\" @click=\"filtered = !filtered\">{{ filtered ? '恢复排序' : '筛选' }}</button></view>",
      "        <view v-if=\"mode === 'list'\" class=\"directory-shortcuts\">\n          <button v-for=\"item in shownRows.filter(row => ['requests', 'groups', 'tags'].includes(row[2] || ''))\" :key=\"item[0]\" @click=\"activate(item)\">\n            <DesignIcon :name=\"item[2] === 'groups' ? 'users' : item[2] === 'requests' ? 'user' : 'grid'\" color=\"#275b4d\" />\n            <text>{{ item[0] }}</text>\n          </button>\n        </view>\n        <text v-if=\"mode === 'list'\" class=\"directory-label\">联系人</text>\n        <view v-else class=\"group-section\"><view><text class=\"title\">{{ mode === 'settings' ? '偏好与安全控制' : '最近' }}</text><text class=\"hint\">{{ mode === 'settings' ? '开关与参数均为设计预览' : (socialConfigured ? (mode === 'blocked' ? '服务端黑名单 · 点击解除' : '真实账号数据') : '本地模拟列表') }}</text></view><button v-if=\"mode === 'requests' || mode === 'add' || mode === 'blocked'\" @click=\"filtered = !filtered\">{{ filtered ? '恢复排序' : '筛选' }}</button></view>"
    ],
    [
      "        <button v-if=\"mode !== 'requests' || !authenticated\" v-for=\"(item,i) in shownRows\" :key=\"item[0]\" class=\"group-row\" @click=\"activate(item)\">",
      "        <button v-if=\"mode !== 'requests' || !authenticated\" v-for=\"(item,i) in (mode === 'list' ? shownRows.filter(row => !['requests', 'groups', 'tags'].includes(row[2] || '')).slice().sort((a,b) => a[0].localeCompare(b[0], 'zh-Hans-CN-u-co-pinyin')) : shownRows)\" :key=\"item[0]\" class=\"group-row\" @click=\"activate(item)\">"
    ],
    [
      "<PhoneStatus />",
      "<PhoneStatus v-if=\"mode !== 'list'\" />"
    ],
    [
      "<PhoneStatus bottom />",
      "<PhoneStatus v-if=\"mode !== 'list'\" bottom />"
    ]
  ],
  "moments": [
    [
      "<view class=\"moment-header\">",
      "<view v-if=\"onlyMine\" class=\"moment-header\">"
    ],
    [
      "<view class=\"cover\">",
      "<view class=\"cover\">\n        <button v-if=\"!onlyMine\" class=\"cover-action\" aria-label=\"发表朋友圈\" @click=\"showCompose = !showCompose\">\n          <DesignIcon name=\"camera\" color=\"#275b4d\" />\n        </button>"
    ],
    [
      "<PhoneStatus />",
      "<PhoneStatus v-if=\"onlyMine\" />"
    ],
    [
      "<PhoneStatus bottom />",
      "<PhoneStatus v-if=\"onlyMine\" bottom />"
    ]
  ],
  "app-sections": [
    [
      "<view class=\"top\">",
      "<view v-if=\"screen !== 45 && screen !== 53\" class=\"top\">"
    ],
    [
      "<view v-if=\"searchOpen || screen === 45\" class=\"list-search\">",
      "<view v-if=\"screen === 45\" class=\"filters\"><button role=\"button\" v-for=\"(label, i) in ['全部', '未接', '语音', '视频']\" :key=\"label\" class=\"muted\" :class=\"{ active: i === filter }\" @click=\"filter = i\">{{ label }}</button></view>\n      <view v-if=\"searchOpen || screen === 45\" class=\"list-search\">"
    ],
    [
      "          <view v-else class=\"filters\"><button role=\"button\" v-for=\"(label, i) in ['全部', '未接', '语音', '视频']\" :key=\"label\" class=\"muted\" :class=\"{ active: i === filter }\" @click=\"filter = i\">{{ label }}</button></view>",
      ""
    ],
    [
      "v-if=\"screen !== 53 && screen !== 64\" class=\"section-label\"",
      "v-if=\"screen !== 45 && screen !== 53 && screen !== 64\" class=\"section-label\""
    ],
    [
      "<PhoneStatus />",
      "<PhoneStatus v-if=\"screen !== 45 && screen !== 53\" />"
    ],
    [
      "<PhoneStatus bottom />",
      "<PhoneStatus v-if=\"screen !== 45 && screen !== 53\" bottom />"
    ]
  ]
}
const style = "\n<style scoped>\n.contacts:has(.directory-shortcuts), .moments-page, .section:is(.screen-45,.screen-53) {\n  --canvas:#f4f4ee; --paper:#fff; --ink:#20352f; --accent:#275b4d; --tint:#e3eee7;\n  --gutter:18px;\n  width:100%; max-width:480px; margin-inline:auto; background:var(--canvas); color:var(--ink);\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",\"Microsoft YaHei\",system-ui,sans-serif;\n}\n.directory-shortcuts { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:12px 0 16px; }\n.directory-shortcuts button { display:flex; justify-content:center; align-items:center; gap:8px; min-height:52px; background:var(--tint); color:var(--accent); font-size:13px; border-radius:10px; }\n.directory-label { display:block; margin:0 0 8px; font-weight:600; }\n.contacts-list .search-field { margin:0; min-height:44px; }\n.contacts-list .group-row, .section:is(.screen-45,.screen-53) .list-row { width:100%; min-height:62px; text-align:left; background:var(--paper); }\n.contacts-list .group-row .title, .section:is(.screen-45,.screen-53) .row-text > :first-child, .moments-page .post-author { font-size:17px; line-height:25px; font-weight:600; }\n.section:is(.screen-45,.screen-53) .list-body { padding:16px var(--gutter); }\n.section.screen-45 .filters { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 12px; }\n.section.screen-45 .filters button { min-height:44px; padding:0 12px; border-radius:9px; }\n.section.screen-45 .filters .active { background:var(--accent); color:white; }\n.moments-page .cover { position:relative; min-height:190px; background:linear-gradient(transparent 45%,#11231c99),url('/static/single/lake.jpg') center / cover; }\n.moments-page .cover-decoration { display:none; }\n.moments-page .cover-action { position:absolute; top:12px; right:var(--gutter); z-index:1; width:44px; height:44px; display:grid; place-items:center; background:var(--paper); border-radius:10px; }\n@media (max-width:359px) {\n  .contacts:has(.directory-shortcuts), .moments-page, .section:is(.screen-45,.screen-53) { --gutter:14px; }\n  .directory-shortcuts button { flex-direction:column; gap:2px; padding:4px 0; }\n}\n</style>\n"

for (const [name, replacements] of Object.entries(edits)) {
  const path = join(process.argv[2], 'src', 'pages', name + '.vue')
  let source = readFileSync(path, 'utf8')
  for (const [before, after] of replacements) {
    if (!source.includes(before)) throw new Error(name + ': template changed: ' + before)
    source = source.replace(before, after)
  }
  writeFileSync(path, source + style)
}
