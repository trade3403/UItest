import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const edits = {
  "chat-groups.vue": [
    ["@click=\"navigate('/pages/chat-single?group='+item.id)\"","@click=\"navigate('/pages/chat-single-baseline?group='+encodeURIComponent(item.id))\""],
    [
      "  <view class=\"groups\">\n    <PhoneStatus />\n",
      "  <view class=\"groups group-redesign\">\n\n"
    ],
    [
      "        <view v-if=\"socialConfigured && !live\" class=\"group-section\"><view><text class=\"hint\">请先登录真实账号使用群组功能</text></view><button @click=\"navigate('/pages/account-access?screen=3')\">前往登录</button></view><view class=\"group-section\"><view><text class=\"title\">我加入的群组</text><text class=\"hint\">共 {{ socialConfigured ? groupRows.length : 12 + created.length }} 个群聊</text></view><button @click=\"go('create')\">新建群聊</button></view>\n",
      "        <view v-if=\"socialConfigured && !live\" class=\"group-section\"><view><text class=\"hint\">请先登录真实账号使用群组功能</text></view><button @click=\"navigate('/pages/account-access?screen=3')\">前往登录</button></view>\n        <view class=\"group-quick\">\n          <button class=\"group-create\" @click=\"go('create')\">创建群聊</button>\n          <button v-if=\"socialConfigured\" @click=\"go('invitations')\">收到的邀请 ({{ invitationRows.length }})</button>\n        </view>\n        <view class=\"group-section\"><view><text class=\"title\">我的群组</text><text class=\"hint\">共 {{ groupRows.length }} 个群聊</text></view></view>\n"
    ],
    [
      "          <button @click=\"go('invitations')\">收到的邀请 ({{ invitationRows.length }})</button>\n",
      "\n"
    ],
    [
      "          <button v-for=\"item in options\" :key=\"item.title\" class=\"group-row\" @click=\"activate(item)\"><view class=\"tile\"><DesignIcon :name=\"item.icon\" :color=\"blue\" /></view><view class=\"row-content\"><text class=\"title\">{{ item.title }}</text><text class=\"hint\">{{ item.title === '群聊名称' ? group.name : item.title === '消息免打扰' && muted ? '已开启' : item.note }}</text></view><DesignIcon name=\"chevron\" color=\"#8a9bb2\" /></button>\n",
      "          <view class=\"group-identity\">\n            <ChatAvatar :label=\"group.name[0]\" color=\"#275b4d\" :size=\"52\" />\n            <view class=\"row-content\"><text class=\"title\">{{ group.name }}</text></view>\n            <button class=\"group-create\" @click=\"go('members')\">查看群成员</button>\n          </view>\n          <button v-for=\"item in options\" :key=\"item.title\" class=\"group-row\" @click=\"activate(item)\"><view class=\"tile\"><DesignIcon :name=\"item.icon\" :color=\"blue\" /></view><view class=\"row-content\"><text class=\"title\">{{ item.title }}</text><text class=\"hint\">{{ item.title === '群聊名称' ? group.name : item.title === '消息免打扰' && muted ? '已开启' : item.note }}</text></view><DesignIcon name=\"chevron\" color=\"#8a9bb2\" /></button>\n"
    ],
    [
      "        <view v-if=\"showSearch\" class=\"search-field\"><DesignIcon name=\"search\" color=\"#8a9bb2\"/><input v-model=\"query\" placeholder=\"搜索成员\" /></view>\n        <view class=\"group-section\"><view><text class=\"title\">最近</text><text class=\"hint\">{{ socialConfigured ? '服务端实际群成员' : '本地模拟列表' }}</text></view><button @click=\"onlyOnline = !onlyOnline\">{{ onlyOnline ? '显示全部' : '筛选' }}</button></view>\n",
      "        <view class=\"search-field\"><DesignIcon name=\"search\" color=\"#8a9bb2\"/><input v-model=\"query\" placeholder=\"搜索成员\" /></view>\n        <view class=\"group-section\"><view><text class=\"title\">群成员列表</text><text class=\"hint\">{{ socialConfigured ? '服务端实际群成员' : '本地模拟列表' }}</text></view><button @click=\"onlyOnline = !onlyOnline\">{{ onlyOnline ? '显示全部' : '筛选' }}</button></view>\n"
    ],
    [
      "    <PhoneStatus bottom />\n",
      "\n"
    ]
  ],
  "chat-single-baseline.vue": [
    [
      "        <text class=\"name\">{{ group ? group.name + (socialConfigured ? '' : ' (' + group.count + ')') : contact }}</text>\n",
      "        <text class=\"name\">{{ group ? group.name : contact }}</text>\n"
    ],
    [
      "            <text v-if=\"group && item.sender_id !== currentAccount()\" class=\"presence\">{{ item.sender_id }}</text>\n",
      "            <text v-if=\"group && item.sender_id !== currentAccount()\" class=\"group-sender\">{{ item.sender_id }}</text>\n"
    ]
  ]
}
const styles = "\n<style scoped>\n\n.group-redesign,.group-thread {\n  --gc-canvas:#f4f4ee; --gc-paper:#fff; --gc-toolbar:#fdfdfa; --gc-ink:#20352f; --gc-muted:#586a61;\n  --gc-line:#dce2da; --gc-accent:#275b4d; --gc-soft:#e3eee7; --gc-inset:16px;\n  width:100%; max-width:480px; margin-inline:auto; color:var(--gc-ink); background:var(--gc-canvas);\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",\"Microsoft YaHei\",system-ui,sans-serif;\n}\n.group-redesign .group-header,.group-thread .thread-header,.group-thread .composer { background:var(--gc-toolbar); border-bottom:1px solid var(--gc-line); color:var(--gc-ink); }\n.group-redesign .group-header { min-height:56px; height:auto; padding:0 var(--gc-inset); }\n.group-redesign .group-header > :is(text,uni-text),.group-thread .thread-header .name { font-size:17px; line-height:25px; font-weight:600; }\n.group-redesign .group-header button,.group-thread .thread-header button { min-width:44px; min-height:44px; }\n.group-redesign .group-body { padding:12px var(--gc-inset) 20px; }\n.group-redesign .group-quick { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 16px; }\n.group-redesign .group-quick button,.group-redesign .group-create { min-height:44px; padding:0 12px; color:var(--gc-accent); background:var(--gc-soft); border-radius:9px; font-size:14px; line-height:20px; font-weight:600; }\n.group-redesign .group-identity { display:flex; flex-wrap:wrap; align-items:center; gap:12px; background:var(--gc-paper); padding:14px 12px; margin-bottom:12px; border-radius:12px; }\n.group-redesign .group-row { min-height:62px; width:100%; margin:0; padding:8px 12px; box-sizing:border-box; background:var(--gc-paper); border-radius:0; border-bottom:1px solid var(--gc-line); text-align:left; }\n.group-redesign .group-row .title { font-size:16px; line-height:23px; font-weight:600; overflow-wrap:anywhere; }\n.group-redesign .row-content { min-width:0; }\n.group-redesign .hint,.group-thread .presence { color:var(--gc-muted); font-size:12px; line-height:18px; }\n.group-redesign .search-field { min-height:44px; margin:0 0 12px; background:var(--gc-soft); }\n.group-redesign .fields { padding-inline:0; }\n.group-redesign .fields :is(input,uni-input),.group-redesign .avatar-choice { font-size:14px; min-height:44px; }\n.group-redesign .primary,.group-thread .send { background:var(--gc-accent); color:white; }\n.group-redesign .primary:disabled,.group-redesign .primary[disabled] { opacity:.55; }\n.group-redesign .primary.save { width:100%; margin:20px 0; padding:0; }\n.group-redesign .review-button { min-height:44px; color:var(--gc-accent); background:var(--gc-soft); }\n.group-redesign .review-button.secondary { background:var(--gc-paper); border:1px solid var(--gc-line); }\n.group-redesign .tile { background:var(--gc-soft); }\n.group-thread .messages { background:var(--gc-canvas); }\n.group-thread .bubble.first { background:var(--gc-paper); color:var(--gc-ink); }\n.group-thread .bubble.reply { background:var(--gc-accent); color:white; }\n.group-thread .group-sender { display:block; color:var(--gc-accent); font-size:12px; line-height:18px; font-weight:600; margin-bottom:4px; }\n.group-thread .message-time { font-size:10px; line-height:15px; font-variant-numeric:tabular-nums; }\n@media(max-width:359px) {\n  .group-redesign,.group-thread { --gc-inset:14px; }\n  .group-redesign :is(.group-approvals,.group-invitations) .group-row { flex-wrap:wrap; }\n}\n</style>\n"

for (const [file, replacements] of Object.entries(edits)) {
  const path = join(process.argv[2], 'src', 'pages', file)
  let source = readFileSync(path, 'utf8')
  for (const [before, after] of replacements) {
    if (!source.includes(before)) throw new Error(file + ': template anchor changed')
    source = source.replace(before, after)
  }
  writeFileSync(path, source + styles)
}
