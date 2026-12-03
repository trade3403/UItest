import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const changes = {
  "call-live.vue": [
    [
      ":class=\"{ video: showVideo }\"",
      ":class=\"{ video: showVideo, 'video-in-call': showVideo && view.phase === 'active', 'incoming-call': isIncoming }\""
    ],
    [
      "<DesignIcon name=\"mic\" color=\"#dce8fa\" />",
      "<DesignIcon name=\"mic\" color=\"currentColor\" />"
    ],
    [
      "<DesignIcon name=\"camera\" color=\"#dce8fa\" />",
      "<DesignIcon name=\"camera\" color=\"currentColor\" />"
    ],
    [
      "        <view class=\"hang\">\n          <button v-if=\"isIncoming\" class=\"accept\" aria-label=\"接听\" @click=\"onAccept\">\n            <DesignIcon name=\"phone\" color=\"#fff\" />\n          </button>\n          <button class=\"end\" aria-label=\"挂断\" @click=\"isIncoming ? onReject() : onHangup()\">\n            <DesignIcon name=\"phone\" color=\"#fff\" />\n          </button>\n        </view>",
      "        <view class=\"hang\">\n          <view class=\"call-action\">\n            <button class=\"end\" :aria-label=\"isIncoming ? '拒绝' : view.phase === 'outgoing' ? '取消呼叫' : '挂断'\" @click=\"isIncoming ? onReject() : onHangup()\">\n              <DesignIcon name=\"phone\" color=\"#fff\" />\n            </button>\n            <text>{{ isIncoming ? '拒绝' : view.phase === 'outgoing' ? '取消' : '挂断' }}</text>\n          </view>\n          <view v-if=\"isIncoming\" class=\"call-action\">\n            <button class=\"accept\" aria-label=\"接听\" @click=\"onAccept\"><DesignIcon name=\"phone\" color=\"#fff\" /></button>\n            <text>接听</text>\n          </view>\n        </view>"
    ]
  ],
  "chat-contacts.vue": [
    [
      "const shownRows = computed<Row[]>(() => {",
      "const friendIdInput = ref('')\nfunction continueFriendApplication() {\n  const id = friendIdInput.value.trim()\n  if (id) go('application', id)\n}\nconst shownRows = computed<Row[]>(() => {"
    ],
    [
      "<view class=\"groups contacts\"",
      "<view class=\"groups contacts\" :data-friend-mode=\"mode\""
    ],
    [
      "      <template v-else-if=\"mode === 'application'\">",
      "      <template v-else-if=\"mode === 'application'\">\n        <view class=\"friend-applicant\">\n          <ChatAvatar :label=\"contact.slice(0,1)\" color=\"#275b4d\" :size=\"44\" />\n          <view><text class=\"title\">{{ contact }}</text><text class=\"hint\">申请对象</text></view>\n        </view>"
    ],
    [
      "        <template v-if=\"mode === 'requests' && authenticated\">",
      "        <view v-if=\"mode === 'add'\" class=\"friend-id-form\">\n          <label><text>GlobalChat ID</text><input v-model=\"friendIdInput\" maxlength=\"32\" placeholder=\"输入对方账号 ID\" confirm-type=\"next\" @confirm=\"continueFriendApplication\" /></label>\n          <button :disabled=\"!friendIdInput.trim()\" @click=\"continueFriendApplication\">继续</button>\n        </view>\n        <template v-if=\"mode === 'requests' && authenticated\">"
    ]
  ]
}
const styles = {
  "call-live.vue": "\n.call-live,.call-live.video { background:#f4f4ee; color:#20352f; }\n.call-live { font-family:-apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",system-ui,sans-serif; }\n.call-live .overlay { min-height:100dvh; background:none; padding:max(44px,env(safe-area-inset-top)) 16px max(28px,env(safe-area-inset-bottom)); }\n.call-live .peer-block { margin-top:clamp(24px,9vh,80px); gap:8px; text-align:center; }\n.call-live .peer-name { font-size:26px; line-height:34px; letter-spacing:normal; overflow-wrap:anywhere; }\n.call-live .status,.call-live .error { font-size:14px; line-height:22px; color:#586a61; }\n.call-live .error { color:#9e2f36; }\n.call-live .controls { flex-flow:row wrap; justify-content:center; align-items:flex-start; gap:16px; }\n.call-live .row,.call-live .hang { gap:16px; }\n.call-live .ctrl,.call-live .call-action { width:64px; font-size:12px; line-height:18px; color:#20352f; }\n.call-live .call-action { display:grid; justify-items:center; gap:8px; }\n.call-live .ctrl::before { background:#e3eee7; }\n.call-live .ctrl.on::before { background:#afcdbe; }\n.call-live .accept,.call-live .end { width:54px; height:54px; }\n.call-live .accept { background:#275b4d; }\n.call-live .end { background:#bb343e; }\n.call-live .local-host { inset:max(16px,env(safe-area-inset-top)) 16px auto auto; width:clamp(74px,24vw,112px); height:auto; aspect-ratio:7/10; }\n.call-live.video-in-call { background:#141c19; color:white; }\n.video-in-call .overlay { background:linear-gradient(180deg,#101915a6,transparent 28%,transparent 72%,#101915c7); }\n.video-in-call .peer-block { align-items:flex-start; margin-top:0; max-width:65%; text-align:left; }\n.video-in-call .peer-name { font-size:17px; line-height:25px; }\n.video-in-call .status,.video-in-call .call-action,.video-in-call .ctrl { color:white; }\n.video-in-call .ctrl :deep(.design-icon) { color:#20352f; }\n",
  "chat-contacts.vue": "\n.contacts:is([data-friend-mode=\"add\"],[data-friend-mode=\"profile\"],[data-friend-mode=\"application\"],[data-friend-mode=\"requests\"]) {\n  --friend-canvas:#f4f4ee; --friend-ink:#20352f; --friend-accent:#275b4d; --friend-soft:#e3eee7; --friend-line:#dce2da;\n  background:var(--friend-canvas); color:var(--friend-ink); max-width:480px; margin-inline:auto;\n  font:14px/22px -apple-system,BlinkMacSystemFont,\"PingFang SC\",\"Noto Sans CJK SC\",system-ui,sans-serif;\n}\n.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) { padding:12px 16px 24px; }\n.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) .group-row {\n  min-height:62px; margin:0; border-radius:0; background:#fff; border-bottom:1px solid var(--friend-line);\n}\n.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) .group-row .title { font-size:16px; line-height:23px; }\n.friend-id-form,.friend-applicant { display:flex; align-items:center; gap:12px; padding:12px; background:#fff; border-radius:10px; margin:0 0 12px; }\n.friend-id-form label { flex:1; min-width:0; display:grid; gap:4px; }\n.friend-id-form :is(input,uni-input) { min-height:44px; padding-inline:8px; background:var(--friend-canvas); font-size:14px; }\n.friend-id-form button,.contacts-application .primary,.contacts-profile .primary { min-height:44px; background:var(--friend-accent); color:#fff; }\n.friend-id-form button { padding-inline:12px; }\n.friend-id-form button[disabled] { opacity:.5; }\n.contacts-application .fields { padding-inline:0; }\n.contacts-application .primary.save { width:100%; margin:16px 0; padding:0; }\n.contacts-requests .friend-review { min-height:44px; color:var(--friend-accent); background:var(--friend-soft); }\n.contacts-requests .friend-review.secondary { background:#fff; border:1px solid var(--friend-line); }\n@media(max-width:359px) { .contacts-requests .group-row { flex-wrap:wrap; } }\n"
}

styles["chat-contacts.vue"] += "\n/* Responsive forest visual system: application remains the reference. */\n.contacts[data-friend-mode=\"list\"],.contacts[data-friend-mode=\"add\"],.contacts[data-friend-mode=\"requests\"],.contacts[data-friend-mode=\"profile\"] { --friend-canvas:#f4f4ee; --friend-ink:#20352f; --friend-accent:#275b4d; --friend-line:#dce2da; background:var(--friend-canvas); color:var(--friend-ink); }\n.contacts:not([data-friend-mode=\"application\"]) .group-header { background:#fff; color:#20352f; min-height:48px; }\n.contacts:is([data-friend-mode=\"list\"],[data-friend-mode=\"add\"],[data-friend-mode=\"requests\"],[data-friend-mode=\"profile\"]) .group-row { box-sizing:border-box; min-height:64px; border-radius:12px; margin-bottom:8px; padding:10px 12px; background:#fff; }\n.contacts:is([data-friend-mode=\"list\"],[data-friend-mode=\"add\"],[data-friend-mode=\"requests\"],[data-friend-mode=\"profile\"]) .group-row .title { font-size:16px; line-height:23px; color:#20352f; }\n.contacts:is([data-friend-mode=\"list\"],[data-friend-mode=\"add\"],[data-friend-mode=\"requests\"],[data-friend-mode=\"profile\"]) .hint { font-size:13px; line-height:19px; color:#586a61; }\n.contacts .directory-shortcuts button { background:#fff; border-radius:12px; min-width:0; min-height:64px; color:#275b4d; }\n.contacts .friend-id-form { border-radius:12px; padding:12px; }\n.contacts .friend-id-form button { border-radius:10px; min-height:44px; }\n.contacts .contacts-profile .primary { border-radius:12px; min-height:48px; }\n@media(max-width:359px){ .contacts .friend-id-form { flex-wrap:wrap; } .contacts .friend-id-form label { flex-basis:100%; } .contacts .friend-id-form button { width:100%; } }\n"

for (const [file, edits] of Object.entries(changes)) {
  const path = join(process.argv[2], 'src', 'pages', file)
  let source = readFileSync(path, 'utf8')
  for (const [before, after] of edits) {
    if (!source.includes(before)) throw new Error(file + ': missing template anchor ' + before)
    source = source.replace(before, after)
  }
  writeFileSync(path, source + '\n<style scoped>\n' + styles[file] + '</style>\n')
}
