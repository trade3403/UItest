import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const path=join(process.argv[2],'src/pages/chat-contacts.vue')
let s=readFileSync(path,'utf8')
function replace(a,b){if(!s.includes(a))throw Error('forest anchor missing: '+a);s=s.replace(a,()=>b)}
replace("list:'通讯录主页'","list:'通讯录'")
// Add-friend is an account lookup, not a recent-request list. Keep its form and shortcuts.
replace('<view v-else class="group-section"><view><text class="title">{{ mode === \'settings\' ? \'偏好与安全控制\' : \'最近\' }}</text>', '<view v-else-if="mode !== \'add\'" class="group-section"><view><text class="title">{{ mode === \'settings\' ? \'偏好与安全控制\' : \'最近\' }}</text>')
replace('<button aria-label="返回" @click="back">','<button v-if="mode !== \'list\'" aria-label="返回" @click="back">')
replace("['requests', 'groups', 'tags'].includes(row[2] || '')","['requests', 'groups', 'tags'].includes(row[2] || '')")
replace("mode === 'list' || mode === 'blocked' || searching","mode === 'list' || mode === 'blocked' || (searching && mode !== 'add')")
replace("mode === 'list' ? shownRows.filter(row => !['requests', 'groups', 'tags'].includes(row[2] || '')).slice().sort((a,b) => a[0].localeCompare(b[0], 'zh-Hans-CN-u-co-pinyin')) : shownRows","mode === 'list' ? shownRows.filter(row => !['requests', 'groups', 'tags'].includes(row[2] || '')).slice().sort((a,b) => a[0].localeCompare(b[0], 'zh-Hans-CN-u-co-pinyin')) : mode === 'add' ? shownRows.filter(row => row[2] !== 'id') : shownRows")
replace('<text v-if="!shownRows.length && !(mode === \'requests\' && authenticated) || mode === \'requests\' && authenticated && !incoming.length && !outgoing.length" class="hint">暂无匹配结果</text>', '<view v-if="mode === \'requests\' && authenticated && !incoming.length && !outgoing.length" class="forest-request-empty"><DesignIcon name="user" color="#275b4d" /><text class="title">暂无好友申请</text><text class="hint">新的好友申请将在这里显示</text><button @click="go(\'add\')">添加好友</button></view><text v-else-if="!shownRows.length && mode !== \'requests\'" class="hint">暂无匹配结果</text>')
replace("color=\"#243955\"","color=\"#20352f\"")
s=s.replaceAll('color="#243955"','color="#20352f"')
s=s.replace("i===1 ? blue : '#8a9bb2'","i===1 ? blue : '#586a61'")
s += `\n<style scoped>
.contacts[data-friend-mode="list"] .directory-header {justify-content:flex-start;background:white;}
.contacts[data-friend-mode="list"] .directory-header > text {flex:1; font-size:18px;font-weight:600;}
.contacts:not([data-friend-mode="application"]) .group-row {min-width:0;}
.contacts:not([data-friend-mode="application"]) .group-row .title {font-weight:600;}
.contacts .forest-request-empty {display:flex;flex-direction:column;align-items:center;gap:12px;padding:24px 16px;background:white;border-radius:12px;text-align:center;}
.contacts .forest-request-empty .title {font-size:16px;font-weight:600;}
.contacts .forest-request-empty button {background:#275b4d;color:white;min-height:44px;padding:0 24px;border-radius:10px;font-size:14px;}
.contacts .directory-shortcuts button {min-height:52px;}
.contacts .contacts-add .group-section {margin:16px 0 10px;}
.contacts .contacts-add .friend-id-form label {width:100%;min-width:0;}
.contacts .contacts-add .friend-id-form input {box-sizing:border-box;width:100%;}
.contacts .group-tabs button {min-width:0; font-size:12px;}
@media(max-width:359px){.contacts .group-tabs button{font-size:11px;} .contacts:not([data-friend-mode="application"]) .group-body{padding-inline:12px;}}
</style>\n`
writeFileSync(path,s)

/* Keep main contacts safe-area spacers and match home navigation icons. */
s=s.replace('<PhoneStatus v-if="mode !== \'list\'" />','<PhoneStatus />')
s=s.replace('<PhoneStatus v-if="mode !== \'list\'" bottom />','<PhoneStatus bottom />')
s=s.replace("['smile','user','grid','phone','user']","['chat','user','discover','phone','user']")
writeFileSync(path,s)
const app=join(process.argv[2],'src/App.vue')
let global=readFileSync(app,'utf8')
global += `\n<style lang="scss">
/* Action controls only: do not override message bubbles, list rows or icon layouts. */
button.primary,button.save,button.friend-review,button.empty-primary,button.settings-logout,button.record-submit,button.cancel-record,button.review-button,button.group-create,.friend-id-form button,.forest-request-empty button,.profile-actions button {
  box-sizing:border-box;
  display:flex !important;
  align-items:center !important;
  justify-content:center !important;
  text-align:center;
  min-height:44px;
  padding-block:0 !important;
  line-height:1.4 !important;
}
.friend-id-form button {min-height:48px;}
/* Replace platform default focus painting on scrolling surfaces only.
   Interactive controls retain keyboard focus indication. */
.chat-list,.group-body,.chat-list:focus,.group-body:focus {
  outline:none !important;
  -webkit-tap-highlight-color:transparent;
}
button:focus-visible {outline:2px solid #275b4d;outline-offset:-2px;}
</style>\n`
writeFileSync(app,global)

/* Android custom navigation: use the native status-bar metric, not a device model or fixed dp. */
const phone=join(process.argv[2],'src/components/PhoneStatus.vue')
let status=readFileSync(phone,'utf8')
status=status.replace('defineProps<{ bottom?: boolean }>()',`import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
defineProps<{ bottom?: boolean }>()
const nativeTop = ref(0)
function refreshInset() {
  // #ifdef APP-PLUS
  const info = uni.getSystemInfoSync()
  nativeTop.value = Math.max(0, Number(info.statusBarHeight || 0))
  // #endif
}
refreshInset()
onShow(refreshInset)`)
status=status.replace('class="phone-status" aria-hidden="true"','class="phone-status" :style="nativeTop > 0 ? { flexBasis: nativeTop + \'px\' } : {}" aria-hidden="true"')
writeFileSync(phone,status)
/* The native scroll-view can render its own focus highlight. For these two
   simple, non-virtualized lists use a normal overflow container instead.
   Keep the existing children, handlers and flexible sizing. */
for (const [file,cls] of [['chat-home.vue','chat-list'],['chat-contacts.vue','group-body']]) {
  const f=join(process.argv[2],'src/pages',file)
  let v=readFileSync(f,'utf8')
  if (file==='chat-home.vue') {
    const before='<scroll-view class="chat-list" scroll-y :show-scrollbar="false" :aria-label="copy.list">'
    if(!v.includes(before)) throw Error('home scroll anchor missing')
    v=v.replace(before,'<view class="chat-list gc-native-overflow" :aria-label="copy.list">').replace('</scroll-view>','</view>')
  } else {
    const before='<scroll-view class="group-body" :class="\'contacts-\' + mode" scroll-y>'
    if(!v.includes(before)) throw Error('contacts scroll anchor missing')
    v=v.replace(before,'<view class="group-body gc-native-overflow" :class="\'contacts-\' + mode">').replace('</scroll-view>','</view>')
  }
  v += `\n<style scoped>
.gc-native-overflow {overflow-y:auto;overflow-x:hidden;min-height:0;overscroll-behavior-y:contain;scrollbar-width:none;-webkit-overflow-scrolling:touch;}
.gc-native-overflow::-webkit-scrollbar {display:none;}
</style>\n`
  writeFileSync(f,v)
}


/* Directory: a vertical shortcut card followed by grouped real contacts.
   Keep the normal overflow view (round 34/35 Android compatibility fix). */
s=readFileSync(path,'utf8')
// Generate a fixed Unicode-to-initial table in the Node build host, not in
// Android's reduced JS engine. GB2312 level-one provides common initials;
// ICU on the build host extends coverage to the remaining BMP Han characters.
const buildLetters='ABCDEFGHJKLMNOPQRSTWXYZ'
const buildBounds=[...'阿八擦搭蛾发噶哈击喀拉妈拿哦啪期然撒塌挖昔压匝']
const buildCollator=new Intl.Collator('zh-Hans-CN-u-co-pinyin')
if(!buildBounds.every((v,i)=>!i||buildCollator.compare(buildBounds[i-1],v)<0))throw Error('build host requires pinyin ICU')
const initialTable=Array.from({length:0x9fff-0x3400+1},(_,i)=>{
  const c=String.fromCharCode(i+0x3400)
  for(let j=buildBounds.length-1;j>=0;j--)if(buildCollator.compare(c,buildBounds[j])>=0)return buildLetters[j]
  return 'A'
})
const gbDecoder=new TextDecoder('gb18030',{fatal:true})
const starts=[0xb0a1,0xb0c5,0xb2c1,0xb4ee,0xb6ea,0xb7a2,0xb8c1,0xb9fe,0xbbf7,0xbfa6,0xc0ad,0xc2e8,0xc4c3,0xc5b6,0xc5be,0xc6da,0xc8bb,0xc8f6,0xcbfa,0xcdda,0xcef4,0xd1b9,0xd4d1]
for(let hi=0xb0;hi<=0xd7;hi++)for(let lo=0xa1;lo<=0xfe;lo++){
  const code=hi*256+lo
  if(code>0xd7f9)continue
  const c=gbDecoder.decode(Uint8Array.of(hi,lo)).codePointAt(0)
  let j=starts.length-1
  while(j>0&&code<starts[j])j--
  initialTable[c-0x3400]=buildLetters[j]
}
for(const [name,letter] of Object.entries({'安':'A','阿':'A','白':'B','陈':'C','李':'L','刘':'L','王':'W','张':'Z','赵':'Z'})){
  if(initialTable[name.charCodeAt(0)-0x3400]!==letter)throw Error('pinyin table verification failed: '+name)
}
replace('onLoad(options => {',`const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('')
const initialTable = '${initialTable.join('')}'
const surnameInitials: Record<string,string> = {'曾':'Z','单':'S','解':'X','仇':'Q','区':'O','查':'Z','翟':'Z','乐':'Y'}
function contactInitial(name: string) {
  const first = Array.from(name.trim().normalize('NFKD'))[0] || ''
  if (/^[a-z]$/i.test(first)) return first.toUpperCase()
  if (surnameInitials[first]) return surnameInitials[first]
  const code = first.codePointAt(0) || 0
  return code >= 0x3400 && code <= 0x9fff ? initialTable[code-0x3400] || '#' : '#'
}
function contactSortKey(name:string) {
  return Array.from(name.trim()).map(c=>contactInitial(c)).join('')
}
const contactGroups = computed(() => {
  const buckets: Record<string,Row[]> = {}
  for (const item of shownRows.value.filter(row => row[2] === 'profile')) {
    const letter = contactInitial(item[0])
    ;(buckets[letter] ||= []).push(item)
  }
  return alphabet.filter(letter => buckets[letter]?.length).map(letter => ({
    letter, items: buckets[letter].slice().sort((a,b) => contactSortKey(a[0]).localeCompare(contactSortKey(b[0])) || a[0].localeCompare(b[0]))
  }))
})
const indexTarget = ref({letter:'', sequence:0})
function jumpToLetter(letter: string) {
  if (!contactGroups.value.some(group => group.letter === letter)) return
  indexTarget.value = {letter, sequence:indexTarget.value.sequence+1}
}
onLoad(options => {`)
replace('<text v-if="mode === \'list\'" class="directory-label">联系人</text>', '')
replace('<view v-else-if="mode !== \'add\'" class="group-section">', '<view v-if="mode !== \'list\' && mode !== \'add\'" class="group-section">')
replace('<view v-if="mode === \'list\'" class="directory-shortcuts">', '<view v-if="mode === \'list\' && !query.trim()" class="directory-shortcuts">')
replace('<text>{{ item[0] }}</text>\n          </button>\n        </view>', '<text>{{ item[0] }}</text><DesignIcon name="chevron" color="#586a61" />\n          </button>\n        </view>')
const oldRowStart='<button v-if="mode !== \'requests\' || !authenticated" v-for="(item,i) in (mode === \'list\' ? shownRows.filter(row => ![\'requests\', \'groups\', \'tags\'].includes(row[2] || \'\')).slice().sort((a,b) => a[0].localeCompare(b[0], \'zh-Hans-CN-u-co-pinyin\')) : mode === \'add\' ? shownRows.filter(row => row[2] !== \'id\') : shownRows)"'
replace(oldRowStart,`<template v-if="mode === 'list'">
          <view v-for="group in contactGroups" :key="group.letter" :id="'gc-contact-group-'+(group.letter === '#' ? 'other' : group.letter)" class="forest-letter-group">
            <text class="forest-letter-heading">{{ group.letter }}</text>
            <view class="forest-letter-card">
              <button v-for="(item,i) in group.items" :key="item[0]" class="group-row forest-contact-row" @click="activate(item)">
                <ChatAvatar :label="contactDisplayName(item[0]).slice(0,1)" :color="colors[i % colors.length]" :size="40" />
                <view class="row-content"><text class="title">{{ contactDisplayName(item[0]) }}</text></view>
              </button>
            </view>
          </view>
          <view v-if="!contactGroups.length" class="forest-contacts-empty">{{ loading ? '加载中…' : query.trim() ? '暂无匹配联系人' : '暂无联系人' }}</view>
        </template>
        <button v-if="mode !== 'list' && (mode !== 'requests' || !authenticated)" v-for="(item,i) in (mode === 'add' ? shownRows.filter(row => row[2] !== 'id') : shownRows)"`)
replace("!shownRows.length && mode !== 'requests'", "!shownRows.length && mode !== 'requests' && mode !== 'list'")
const opening='<view class="group-body gc-native-overflow" :class="\'contacts-\' + mode">'
replace(opening,'<view class="forest-directory-pane" :scrollTarget="indexTarget" :change:scrollTarget="directoryScroll.jump">'+opening)
replace('    <view v-if="mode === \'list\'" class="group-tabs">',`      <view v-if="mode === 'list'" class="forest-alphabet" aria-label="联系人字母索引">
        <button v-for="letter in alphabet" :key="letter" :id="'gc-contact-index-'+(letter === '#' ? 'other' : letter)" :disabled="!contactGroups.some(group => group.letter === letter)" @click="jumpToLetter(letter)">{{ letter }}</button>
      </view>
    </view>
    <view v-if="mode === 'list'" class="group-tabs">`)
s += `
<script module="directoryScroll" lang="renderjs">
export default {
  methods: {
    jump(value) {
      if (!value || !value.letter) return
      const group = document.getElementById('gc-contact-group-'+(value.letter === '#' ? 'other' : value.letter))
      if (!group) return
      const container = group.closest('.gc-native-overflow')
      if (!container) return
      container.scrollTop += group.getBoundingClientRect().top - container.getBoundingClientRect().top
    }
  }
}
</script>
<style scoped>
.forest-directory-pane {flex:1;min-height:0;display:flex;flex-direction:column;position:relative;overflow:hidden;}
.forest-directory-pane .contacts-list {padding:12px 34px 16px 16px !important;box-sizing:border-box;}
.contacts-list .directory-shortcuts {display:flex;flex-direction:column;gap:0;border-radius:12px;overflow:hidden;background:#fff;margin:12px 0 14px;}
.contacts-list .directory-shortcuts button {display:flex;flex-direction:row;justify-content:flex-start;align-items:center;gap:12px;min-height:52px;padding:8px 12px;background:white;border-radius:0;border-bottom:1px solid #edf0ea;font-size:16px;color:#20352f;text-align:left;}
.contacts-list .directory-shortcuts button:last-child {border-bottom:0;}
.contacts-list .directory-shortcuts button > text {flex:1;min-width:0;font-weight:500;}
.contacts-list .directory-shortcuts button > .design-icon:first-child {width:30px;height:30px;background:#e3eee7;border-radius:8px;padding:5px;box-sizing:border-box;}
.forest-letter-group {margin:0 0 10px;scroll-margin-top:0;}
.forest-letter-heading {display:block;font-size:13px;line-height:22px;color:#586a61;font-weight:600;padding:0 12px;}
.forest-letter-card {background:#fff;border-radius:12px;overflow:hidden;}
.contacts-list .forest-contact-row {min-height:56px;gap:12px;margin:0 !important;border-radius:0 !important;padding:8px 12px;border-bottom:1px solid #edf0ea;}
.contacts-list .forest-contact-row:last-child {border-bottom:0;}
.contacts-list .forest-contact-row .row-content {transform:none;}
.contacts-list .forest-contact-row .title {font-size:16px;line-height:22px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#20352f;}
.forest-contacts-empty {text-align:center;padding:32px 8px;color:#586a61;font-size:14px;}
.forest-alphabet {position:absolute;right:3px;top:8px;bottom:8px;width:26px;display:flex;flex-direction:column;justify-content:center;align-items:center;z-index:2;}
.forest-alphabet button {display:flex;align-items:center;justify-content:center;flex:1;min-height:0;max-height:22px;width:26px;line-height:1;font-size:11px;font-weight:600;color:#275b4d;background:transparent;border:0;}
.forest-alphabet button[disabled] {color:#a1aaa1;opacity:1;}
@media(max-width:359px){.forest-directory-pane .contacts-list {padding-left:12px !important;padding-right:32px !important;} .forest-alphabet{width:24px;right:2px;} .forest-alphabet button{width:24px;}}
</style>
`
writeFileSync(path,s)


// Round 41: chat thread visual fixes. Preserve the existing message and media handlers.
const threadPath=join(process.argv[2],'src/pages/chat-single.vue')
let thread=readFileSync(threadPath,'utf8')
function threadReplace(a,b){if(thread.split(a).length!==2)throw Error('thread anchor mismatch: '+a);thread=thread.replace(a,()=>b)}
threadReplace('<scroll-view class="messages" scroll-y :show-scrollbar="false" :scroll-into-view="scrollTarget" :aria-label="socialConfigured ? \'真实聊天记录\' : \'模拟聊天记录\'">','<view class="messages gc-thread-overflow" :scrollTarget="scrollTarget" :change:scrollTarget="threadScroll.jump" :aria-label="socialConfigured ? \'真实聊天记录\' : \'模拟聊天记录\'">')
// Only close the converted message list; preserve the separate history-search scroller.
{
  const start=thread.indexOf('<view class="messages gc-thread-overflow"')
  const end=thread.indexOf('</scroll-view>',start)
  if(start<0||end<0||thread.slice(start+1,end).includes('<scroll-view'))throw Error('thread message scroll closing anchor mismatch')
  thread=thread.slice(0,end)+'</view>'+thread.slice(end+'</scroll-view>'.length)
}
threadReplace("const avatar = '#e79b9d'","const avatar = '#487b68'")
threadReplace('contact.slice(-1)" :color="group','contact.slice(0,1)" :color="group')
threadReplace('color="#589cdd" :size="32" />','color="#487b68" :size="36" />')
threadReplace('<text class="message-time">{{ shortTime(item.created_at_ms) }}</text>\n          </view>','<text class="message-time">{{ shortTime(item.created_at_ms) }}</text>\n          </view>\n          <ChatAvatar v-if="item.sender_id === currentAccount()" label="我" color="#275b4d" :size="36" />')
threadReplace('<text class="message-time">09:39 <text class="checks">✓✓</text></text>\n        </view>','<text class="message-time">09:39 <text class="checks">✓✓</text></text>\n        </view>\n        <ChatAvatar label="我" color="#275b4d" :size="36" />')
threadReplace('<text class="message-time">{{ message.time }}</text>\n        </view>','<text class="message-time">{{ message.time }}</text>\n        </view>\n        <ChatAvatar label="我" color="#275b4d" :size="36" />')
thread += `
<script module="threadScroll" lang="renderjs">
export default {
  methods: {
    jump(target) {
      if (!target) return
      const row = document.getElementById(target)
      if (!row) return
      const container = row.closest('.gc-thread-overflow')
      if (container) container.scrollTop += row.getBoundingClientRect().bottom - container.getBoundingClientRect().bottom
    }
  }
}
</script>
<style scoped>
.thread .gc-thread-overflow {overflow-y:auto;overflow-x:hidden;min-height:0;outline:none!important;-webkit-tap-highlight-color:transparent;overscroll-behavior-y:contain;scrollbar-width:none;-webkit-overflow-scrolling:touch;}
.thread .gc-thread-overflow::-webkit-scrollbar {display:none;}
.thread .thread-header {flex-basis:58px;}
.thread .message-row {align-items:flex-start;gap:8px;margin-bottom:12px;}
.thread .message-row .bubble {flex:0 1 auto;min-width:0;max-width:min(calc(100% - 48px),278px);font-size:15px;line-height:23px;border-radius:12px;}
.thread .message-row .first {border-top-left-radius:4px;}
.thread .message-row .reply {border-top-right-radius:4px;min-width:0;}
.thread .message-time {font-size:11px;line-height:16px;font-weight:400;}
.thread .name {font-size:16px;font-weight:600;}
.thread .presence {font-size:12px;}
.thread .date {font-size:12px;font-weight:400;}
.thread .composer {padding:8px 12px;gap:8px;}
.thread .composer .input-shell {min-height:46px;}
.thread .composer .primary {width:46px;height:46px;}
.thread :deep(.panel) {flex-shrink:0;max-height:45vh;overflow-y:auto;}
.thread :deep(.panel-tabs button) {font-size:14px;}
.thread :deep(.panel .hint) {font-size:12px;line-height:18px;}
.thread :deep(.stickers button view text) {background:#e3eee7!important;color:#275b4d!important;font-size:12px;}
.thread :deep(.attachment-grid button) {font-size:12px;}
.thread :deep(.attachment-grid button > view:first-child),.thread :deep(.attachment-grid button > uni-view:first-child) {background:#e3eee7!important;}
@media(max-width:359px){.thread .thread-header{padding:0 4px;}.thread .thread-header button{width:40px;}.thread .message-row{padding-inline:12px;}.thread .composer{padding-inline:10px;gap:6px;}}
</style>
`
writeFileSync(threadPath,thread)
const composerPath=join(process.argv[2],'src/components/ChatComposerPanel.vue')
let composer=readFileSync(composerPath,'utf8')
// Replace a recent Unicode emoji that is rendered as a missing-glyph box on Android 11.
if(!composer.includes('🫶'))throw Error('favorite emoji anchor missing')
composer=composer.replace('🫶','💗')
writeFileSync(composerPath,composer)

// Round 42: decode route parameters once and format time consistently on both Android engines.
threadReplace("if (options?.contact) contact.value = options.contact","if (options?.contact) {\n    try { contact.value = decodeURIComponent(options.contact) }\n    catch { contact.value = options.contact }\n  }")
threadReplace("return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''","return Number.isFinite(d.getTime()) ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : ''")
writeFileSync(threadPath,thread)

// Round 44: tool pages retain native safe areas and avoid native scroll focus painting.
const toolsPath=join(process.argv[2],'src/pages/chat-tools.vue')
let toolsPage=readFileSync(toolsPath,'utf8')
function toolReplace(a,b){if(toolsPage.split(a).length!==2)throw Error('tools anchor mismatch: '+a);toolsPage=toolsPage.replace(a,()=>b)}
toolReplace('<view class="tools" :class="{ dark: mode === \'image\' }" :data-tool="mode">','<view class="tools" :class="{ dark: mode === \'image\' }" :data-tool="mode">\n    <PhoneStatus />')
toolReplace('  </view>\n</template>','    <PhoneStatus bottom />\n  </view>\n</template>')
toolReplace('<scroll-view class="tools-body" scroll-y>','<view class="tools-body gc-native-overflow">')
toolReplace('<scroll-view v-else class="tools-body" scroll-y>','<view v-else class="tools-body gc-native-overflow">')
if(toolsPage.split('</scroll-view>').length!==3)throw Error('tools scroll closing anchors')
toolsPage=toolsPage.replaceAll('</scroll-view>','</view>')
toolReplace('<text>{{ mode === \'image\' ? \'\' : titles[mode] }}</text>','<text>{{ titles[mode] }}</text>')
toolReplace('<button class="soft" :disabled="!selected.length" @click="go(\'image\')">','<button id="gc-tools-preview" class="soft" :disabled="!selected.length" @click="go(\'image\')">')
toolsPage=toolsPage.replaceAll('#247dfa','#275b4d').replaceAll('#e3efff','#e3eee7').replaceAll('#20354f','#20352f').replaceAll('默认浅蓝色','默认浅灰绿色')
toolsPage += `
<style scoped>
.tools {height:100vh;height:100dvh;min-height:0;overflow:hidden;}
.tools .gc-native-overflow {min-height:0;overflow-y:auto;overflow-x:hidden;outline:none!important;-webkit-tap-highlight-color:transparent;scrollbar-width:none;overscroll-behavior-y:contain;}
.tools .gc-native-overflow::-webkit-scrollbar {display:none;}
.tools.dark .tools-header {font-size:16px;font-weight:600;}
.tools .tools-header {flex-basis:56px;gap:8px;padding-inline:12px;}
.tools .tools-header button {flex:none;width:44px;min-height:44px;display:flex;align-items:center;justify-content:center;}
.tools .picker-footer {flex-shrink:0;padding-bottom:8px;}
.tools .picker-footer .buttons button,.tools .primary,.tools .soft {display:flex;align-items:center;justify-content:center;min-height:48px;text-align:center;}
.tools .section button {color:#275b4d;font-size:13px;min-height:32px;}
.tools .switch-line {font-size:13px;color:#586a61;}
.tools .image-frame image,.tools .image-frame uni-image {object-fit:contain;}
</style>
`
writeFileSync(toolsPath,toolsPage)

// Round 45: ES2022 Object.hasOwn is absent in some native App service engines.
// Keep the same own-property validation without requiring a new runtime API.
for (const page of ['chat-tools.vue','chat-groups.vue']) {
  const file=join(process.argv[2],'src/pages',page)
  let source=readFileSync(file,'utf8')
  const pattern=/Object\.hasOwn\(titles,\s*options\.mode\)/g
  const matches=source.match(pattern)||[]
  if(matches.length!==1)throw Error('mode validation anchor mismatch: '+page)
  source=source.replace(pattern,'Object.prototype.hasOwnProperty.call(titles, options.mode)')
  writeFileSync(file,source)
}

// Round 46: unify group screens with the verified single-chat forest layout.
const groupPath=join(process.argv[2],'src/pages/chat-groups.vue')
let groupPage=readFileSync(groupPath,'utf8')
function groupReplace(a,b){if(groupPage.split(a).length!==2)throw Error('group anchor mismatch: '+a);groupPage=groupPage.replace(a,()=>b)}
groupReplace('<view class="groups group-redesign">','<view class="groups group-redesign">\n    <PhoneStatus />')
groupReplace('  </view>\n</template>','    <PhoneStatus bottom />\n  </view>\n</template>')
groupReplace('<scroll-view class="group-body" scroll-y :class="\'group-\' + mode">','<view class="group-body gc-native-overflow" :class="\'group-\' + mode">')
groupReplace('</scroll-view>','</view>')
groupReplace("const blue = '#247dfa'","const blue = '#275b4d'")
groupPage=groupPage.replaceAll('#243955','#20352f').replaceAll('#8a9bb2','#586a61').replaceAll('#589cdd','#487b68')
groupReplace("['smile','user','grid','phone','user']","['chat','user','discover','phone','user']")
groupReplace("['消息','通讯录','朋友圈','通话','我']","['消息','通讯录','发现','通话','我']")
groupReplace("current:i===0","current:i===1")
groupReplace("i===0 ? blue","i===1 ? blue")
groupReplace('<text v-if="i===0" class="unread">15</text>','')
groupReplace('开关与参数均为设计预览','部分设置尚未接入服务端')
groupReplace('<button v-else class="primary soft" @click="editNotice">{{ editing ? \'保存公告\' : \'编辑公告\' }}</button>','<button v-else class="primary soft" :disabled="socialConfigured" @click="editNotice">{{ socialConfigured ? \'公告编辑暂未开放\' : editing ? \'保存公告\' : \'编辑公告\' }}</button>')
groupReplace('<button v-for="item in groupRows"','<view v-if="!groupRows.length" class="gc-group-empty"><text class="title">暂无群聊</text><text class="hint">创建群聊或申请加入群聊</text></view>\n        <button v-for="item in groupRows"')
groupReplace('<button v-for="[member,note,color] in memberRows"','<view v-if="!memberRows.length" class="gc-group-empty"><text class="title">暂无群成员</text><text class="hint">选择已加入的真实群聊查看成员</text></view>\n        <button v-for="[member,note,color] in memberRows"')
groupPage += `
<style scoped>
.group-redesign {--toolbar:#fdfdfa;--nav:#fdfdfa;overflow:hidden;min-height:0;}
.group-redesign .group-header {flex:0 0 56px;align-items:center;padding:0 12px;gap:8px;}
.group-redesign .group-header > :is(text,uni-text) {flex:1;min-width:0;transform:none;font-size:17px;line-height:24px;}
.group-redesign .group-header button {flex:none;width:44px;height:44px;margin:0;transform:none;display:flex;align-items:center;justify-content:center;}
.group-redesign .group-header .more,.group-redesign .group-header .search-action {margin:0;transform:none;}
.group-redesign .group-body.gc-native-overflow {min-height:0;overflow-y:auto;overflow-x:hidden;outline:none!important;scrollbar-width:none;overscroll-behavior-y:contain;-webkit-tap-highlight-color:transparent;}
.group-redesign .gc-native-overflow::-webkit-scrollbar {display:none;}
.group-redesign .group-section {gap:8px;margin:12px 0 10px;align-items:center;}
.group-redesign .group-section button {min-height:44px;color:#275b4d;font-size:13px;transform:none;}
.group-redesign .row-content {transform:none;}
.group-redesign .group-row .hint {margin-top:2px;}
.group-redesign .group-create .hint {color:#586a61;}
.group-redesign .group-body.group-create {background:#f4f4ee;}
.group-redesign .fields {font-size:14px;color:#20352f;}
.group-redesign .fields :deep(.uni-input-placeholder),.group-redesign .avatar-choice {color:#586a61;}
.group-redesign .fixed-actions {padding:8px 16px 12px;flex:none;}
.group-redesign .fixed-actions .primary {background:#275b4d;color:white;min-height:48px;}
.group-redesign .fixed-actions .primary[disabled] {background:#e3eee7;color:#586a61;opacity:1;}
.group-redesign .group-tabs {padding:0;background:#fdfdfa;border-top:1px solid #dce2da;flex-shrink:0;}
.group-redesign .group-tabs button {gap:4px;height:56px;color:#586a61;font-size:12px;}
.group-redesign .group-tabs .current {color:#275b4d;font-weight:600;}
.group-redesign .group-tabs button > :is(text,uni-text) {transform:none;}
.group-redesign .gc-group-empty {padding:22px 16px;background:white;border-radius:12px;text-align:center;margin:12px 0;}
.group-redesign .gc-group-empty .title {font-size:15px;font-weight:600;}
@media(max-width:359px){.group-redesign .group-tabs button{font-size:11px}.group-redesign .group-body{padding-inline:12px}}
</style>
`
writeFileSync(groupPath,groupPage)

const baselinePath=join(process.argv[2],'src/pages/chat-single-baseline.vue')
let baseline=readFileSync(baselinePath,'utf8')
function baselineReplace(a,b){if(baseline.split(a).length!==2)throw Error('group thread anchor mismatch: '+a);baseline=baseline.replace(a,()=>b)}
baselineReplace('<scroll-view class="messages" scroll-y :show-scrollbar="false" :scroll-into-view="scrollTarget" :aria-label="socialConfigured ? \'真实聊天记录\' : \'模拟聊天记录\'">','<view class="messages gc-group-thread-scroll" :scrollTarget="scrollTarget" :change:scrollTarget="groupThreadScroll.jump" :aria-label="socialConfigured ? \'真实聊天记录\' : \'模拟聊天记录\'">')
// Close only the message container; the conversation chooser has its own scroll-view.
const messageStart=baseline.indexOf('<view class="messages gc-group-thread-scroll"')
const messageEnd=baseline.indexOf('</scroll-view>',messageStart)
if(messageStart<0||messageEnd<0)throw Error('group message container closing anchor missing')
baseline=baseline.slice(0,messageEnd)+'</view>'+baseline.slice(messageEnd+'</scroll-view>'.length)
baselineReplace("const blue = '#247DFA'","const blue = '#275b4d'")
baselineReplace("const ink = '#243955'","const ink = '#20352f'")
baselineReplace("const avatar = '#e79b9d'","const avatar = '#487b68'")
baseline=baseline.replaceAll('#3796f6','#275b4d').replaceAll('#589cdd','#487b68').replaceAll('#247dfa','#275b4d').replaceAll('#8a9bb2','#586a61')
baselineReplace("return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''","return Number.isFinite(d.getTime()) ? String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0') : ''")
baselineReplace('<text class="message-time">{{ shortTime(item.created_at_ms) }}</text>\n          </view>','<text class="message-time">{{ shortTime(item.created_at_ms) }}</text>\n          </view>\n          <ChatAvatar v-if="item.sender_id === currentAccount()" label="我" color="#275b4d" :size="36" />')
baselineReplace('color="#487b68" :size="32" />','color="#487b68" :size="36" />')
baseline += `
<script module="groupThreadScroll" lang="renderjs">
export default {methods:{jump(target){if(!target)return;const row=document.getElementById(target);if(!row)return;const box=row.closest('.gc-group-thread-scroll');if(box)box.scrollTop+=row.getBoundingClientRect().bottom-box.getBoundingClientRect().bottom}}}
</script>
<style scoped>
.group-thread {--toolbar:#fdfdfa;--nav:#fdfdfa;background:#f4f4ee;color:#20352f;}
.group-thread .gc-group-thread-scroll {overflow-y:auto;overflow-x:hidden;min-height:0;outline:none!important;scrollbar-width:none;overscroll-behavior-y:contain;}
.group-thread .gc-group-thread-scroll::-webkit-scrollbar {display:none;}
.group-thread .thread-header {flex-basis:58px;align-items:center;padding:0 7px;gap:2px;}
.group-thread .identity {transform:none;}
.group-thread .thread-header button,.group-thread .thread-header .back {width:44px;height:44px;margin:0;}
.group-thread .name {overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:16px;}
.group-thread .presence {font-size:12px;line-height:18px;color:#586a61;}
.group-thread .date text {color:#586a61;background:transparent;font-size:12px;font-weight:400;}
.group-thread .message-row,.group-thread .incoming + .outgoing {gap:8px;padding:0 16px;margin:0 0 12px;align-items:flex-start;}
.group-thread .message-row .bubble {flex:0 1 auto;min-width:0;width:auto;max-width:min(calc(100% - 48px),278px);font-size:15px;line-height:23px;border-radius:12px;border:1px solid #dce2da;}
.group-thread .message-row .first {border-top-left-radius:4px;}
.group-thread .message-row .reply {border-top-right-radius:4px;border-color:#275b4d;}
.group-thread .reply .message-time {color:#d2e8dd;}
.group-thread .message-time {font-size:11px;line-height:16px;color:#586a61;font-weight:400;}
.group-thread .composer,.group-thread .composer.expanded {flex:0 0 auto;align-items:center;padding:8px 12px;gap:6px;border-top:1px solid #dce2da;background:#fdfdfa;}
.group-thread .composer button,.group-thread .composer button:last-child {min-width:44px;height:44px;}
.group-thread .composer .send,.group-thread .composer .panel-send {background:#275b4d;color:white;border-radius:12px;min-height:44px;padding:0 10px;}
.group-thread .input-shell {max-width:none;min-height:46px;background:#f6f7f2;border:1px solid #dce2da;border-radius:12px;}
.group-thread .input-shell input {font-size:14px;color:#20352f;}
@media(max-width:359px){.group-thread .thread-header button,.group-thread .thread-header .back{width:40px;min-width:40px}.group-thread .message-row{padding-inline:12px}.group-thread .composer{padding-inline:8px;gap:3px}}
</style>
`
writeFileSync(baselinePath,baseline)

// Round 47: native image sizing must use uni-app mode, not CSS object-fit alone.
// Reload the current file so the round-45 compatibility change is retained.
toolsPage=readFileSync(toolsPath,'utf8')
toolReplace('<image src="/static/chat/mountain-preview.webp" mode="scaleToFill" />','<image src="/static/chat/mountain-preview.webp" mode="aspectFit" />')
toolsPage += '\n<style scoped>\n.tools.dark .image-frame {min-height:0;gap:12px;}\n.tools.dark .image-frame :is(image,uni-image) {width:100%;height:clamp(160px,60dvh,590px);}\n.tools.dark .image-actions button {background:#263e35;}\n</style>\n'
writeFileSync(toolsPath,toolsPage)
// Avoid showing sample announcement text in a live group settings screen.
groupReplace("item.title === '群聊名称' ? group.name : item.title === '消息免打扰' && muted ? '已开启' : item.note","item.title === '群聊名称' ? group.name : item.title === '群公告' && socialConfigured ? '公告接口尚未接入' : item.title === '消息免打扰' && muted ? '已开启' : item.note")
writeFileSync(groupPath,groupPage)

// Round 48: check the final generated files, not intermediate snapshots.
for(const name of ['chat-tools.vue','chat-groups.vue']){
  const source=readFileSync(join(process.argv[2],'src/pages',name),'utf8')
  if(/Object\.hasOwn\(titles,/.test(source)||!source.includes('Object.prototype.hasOwnProperty.call(titles, options.mode)'))throw Error('Final native route compatibility regressed: '+name)
}

// Round 49: fourth-batch visual fixes. Always read the latest generated sources.
const fourthDir=join(process.argv[2],'src/pages')
function fourthPatch(name, edits, css) {
  const file=join(fourthDir,name)
  let source=readFileSync(file,'utf8')
  for(const [before,after] of edits){
    if(source.split(before).length!==2)throw Error('fourth batch anchor mismatch: '+name+' '+before)
    source=source.replace(before,()=>after)
  }
  writeFileSync(file,source+'\n<style scoped>\n'+css+'\n</style>\n')
}
fourthPatch('chat-directory.vue',[
  ['<PhoneStatus v-if="!pinned" />','<PhoneStatus />'],
  ['<PhoneStatus v-if="!pinned" bottom />','<PhoneStatus bottom />'],
  ['<scroll-view class="directory-body" scroll-y>','<view class="directory-body gc-native-overflow">'],
  ['</scroll-view>','</view>'],
],`
.directory {--toolbar:#fdfdfa;--nav:#fdfdfa;background:#f4f4ee;color:#20352f;overflow:hidden;height:100vh;height:100dvh;}
.directory .directory-body.gc-native-overflow {min-height:0;overflow-y:auto;overflow-x:hidden;outline:none!important;scrollbar-width:none;-webkit-tap-highlight-color:transparent;}
.directory .gc-native-overflow::-webkit-scrollbar {display:none;}
.directory .directory-header {height:56px;box-sizing:border-box;padding-inline:12px;background:#fdfdfa;color:#20352f;}
.directory .directory-header button {min-width:44px;min-height:44px;justify-content:center;}
.directory .section-title button {color:#275b4d;font-size:13px;}
.directory .hint {color:#586a61;font-size:12px;}
.directory .chips button,.directory .tile {background:#e3eee7;color:#275b4d;}
.directory .done {display:flex;justify-content:center;align-items:center;min-height:48px;margin:8px 16px 12px;background:#275b4d;color:white;}
.directory .pin-note {margin-top:16px;}
`)
{
  const file=join(fourthDir,'chat-directory.vue')
  let source=readFileSync(file,'utf8')
  source=source.replace(/#247dfa/gi,'#275b4d').replaceAll('#8194af','#586a61').replaceAll('#243955','#20352f')
  writeFileSync(file,source)
}
fourthPatch('moments.vue',[
  ['<PhoneStatus v-if="onlyMine" />','<PhoneStatus />'],
  ['<PhoneStatus v-if="onlyMine" bottom />','<PhoneStatus bottom />'],
  ['<view class="moments-content">','<view class="moments-content gc-native-overflow">'],
  ['<text>{{ label }}</text>','<text>{{ label === \'朋友圈\' ? \'发现\' : label }}</text>'],
],`
.moments-page {--toolbar:#fdfdfa;--nav:#fdfdfa;overflow:hidden;background:#f4f4ee;color:#20352f;}
.moments-page .gc-native-overflow {overflow-y:auto;overflow-x:hidden;min-height:0;outline:none!important;scrollbar-width:none;-webkit-tap-highlight-color:transparent;}
.moments-page .gc-native-overflow::-webkit-scrollbar {display:none;}
.moments-page .cover-action {min-height:44px;min-width:44px;}
.moments-page .cover-caption {top:54px;letter-spacing:1px;}
.moments-page .cover-identity {max-width:calc(100% - 24px);overflow:hidden;}
.moments-page .cover-identity > :is(text,uni-text) {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.moments-page .empty-state,.moments-page .feed-end {color:#586a61;}
.moments-page .bottom-nav {background:#fdfdfa;flex-shrink:0;border-top:1px solid #dce2da;}
.moments-page .bottom-nav button {height:56px;font-size:12px;color:#586a61;}
.moments-page .bottom-nav button.current {color:#275b4d;}
.moments-page .compose-footer button,.moments-page .comment-box button,.moments-page .empty-state button {background:#275b4d;color:white;min-height:44px;}
`)
{
  const file=join(fourthDir,'moments.vue')
  let source=readFileSync(file,'utf8')
  source=source.replace(/#2563eb/gi,'#275b4d').replaceAll('#6d9adf','#487b68').replaceAll('#8695aa','#586a61').replaceAll('#526b94','#275b4d')
  writeFileSync(file,source)
}
{
  const file=join(fourthDir,'app-sections.vue')
  let source=readFileSync(file,'utf8')
  const old='![41, 43, 44, 51, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)'
  if(source.split(old).length!==3)throw Error('section safe area anchor mismatch')
  source=source.replaceAll(old,'![51, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)')
  source=source.replace("'扫一扫，添加我为好友'","'二维码示意 · 暂未接入好友解析'")
  source += `
<style scoped>
.section:is(.screen-41,.screen-42,.screen-43,.screen-44) {--toolbar:#fdfdfa;--nav:#fdfdfa;--blue:#275b4d;background:#f4f4ee;color:#20352f;}
.section:is(.screen-41,.screen-42,.screen-43,.screen-44) .top {background:#fdfdfa;color:#20352f;min-height:56px;box-sizing:border-box;}
.section:is(.screen-41,.screen-42,.screen-43,.screen-44) .top button {min-width:44px;min-height:44px;}
.section.screen-41 .scan-frame .scan-corner {border-color:#76b49a;}
.section.screen-41 .scan-frame {border-color:#487b68;}
.section.screen-42 .qr-card {height:auto;min-height:0;padding:24px 12px;gap:12px;}
.section.screen-42 .qr-card .qr-hint {margin-top:12px;color:#586a61;}
.section.screen-42 .qr-body .secondary {background:#e3eee7;color:#275b4d;min-height:48px;margin-top:16px;}
.section:is(.screen-42,.screen-43,.screen-44) .muted {color:#586a61;}
</style>
`
  writeFileSync(file,source)
}

// Round 50: use explicit fallback positioning for the Moments publish control.
{
  const file=join(fourthDir,'moments.vue')
  const source=readFileSync(file,'utf8')
  if(!source.includes('class="cover-action"'))throw Error('Moments publish entry missing')
  writeFileSync(file,source+'\n<style scoped>\n.moments-page .cover-action {position:absolute;top:12px;left:auto!important;right:16px!important;width:44px;height:44px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:white;color:#275b4d;border-radius:12px;}\n</style>\n')
}

// Round 51: native safe areas, call demo states and profile surfaces.
// Read the final current source, retaining every earlier patch.
{
  const file=join(fourthDir,'app-sections.vue')
  let source=readFileSync(file,'utf8')
  const safe='screen !== 45 && screen !== 53 && ![51, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73].includes(screen)'
  if(source.split(safe).length!==3)throw Error('fifth batch safe area anchor mismatch')
  source=source.replaceAll(safe,'screen < 69')
  const edits=[
    ["const blue = '#1975fa'","const blue = '#275b4d'"],
    ["const ink = '#15253e'","const ink = '#20352f'"],
    ["const muted = '#8195ad'","const muted = '#586a61'"],
    ["['消息', 'smile', 8]","['消息', 'chat', 8]"],
    ["['朋友圈', 'camera', 40]","['发现', 'discover', 40]"],
    ['<view class="call-controls">','<view class="call-controls">\n        <text v-if="screen !== 51" class="demo-label">通话界面演示 · 非实际通话</text>'],
  ]
  for(const [before,after] of edits){
    if(source.split(before).length!==2)throw Error('fifth batch anchor mismatch: '+before)
    source=source.replace(before,()=>after)
  }
  source=source.replaceAll('color="#6a9cd7"','color="#487b68"')
  source += `
<style scoped>
.section.screen-45,.section.screen-52,.section.screen-53,.section.screen-54,.section.screen-55 {
  --ink:#20352f;--muted:#586a61;--blue:#275b4d;--pale:#e3eee7;--accent:#275b4d;--paper:#fff;--line:#dce2da;--surface:#f4f4ee;--toolbar:#fdfdfa;--nav:#fdfdfa;
  background:#f4f4ee;color:#20352f;
}
.section.screen-45 .body,.section.screen-53 .body,.section.screen-52 .body,.section.screen-54 .body,.section.screen-55 .body {
  min-height:0;overflow-y:auto;overflow-x:hidden;outline:none!important;-webkit-tap-highlight-color:transparent;scrollbar-width:none;overscroll-behavior-y:contain;
}
.section.screen-45 .body::-webkit-scrollbar,.section.screen-53 .body::-webkit-scrollbar {display:none;}
.section.screen-45 .account-live,.section.screen-52 .account-live {padding:12px 16px;}
.section.screen-45 .filters,.section.screen-52 .filters {display:flex;gap:6px;margin:8px 0;}
.section.screen-45 .filters button,.section.screen-52 .filters button {min-height:44px;min-width:44px;padding:0 10px;color:#586a61;border-radius:9px;font-size:13px;}
.section.screen-45 .filters .active,.section.screen-52 .filters .active {background:#275b4d;color:white;}
.section.screen-45 .call-history-search,.section.screen-52 .call-history-search {min-height:44px;font-size:14px;}
.section.screen-52 .top,.section.screen-54 .top,.section.screen-55 .top {height:56px;min-height:56px;background:#fdfdfa;padding:0 12px;gap:8px;}
.section.screen-52 .top > :is(text,uni-text),.section.screen-54 .top > :is(text,uni-text),.section.screen-55 .top > :is(text,uni-text) {transform:none;font-size:17px;font-weight:600;}
.section.screen-52 .top .icon-button,.section.screen-54 .top .icon-button,.section.screen-55 .top .icon-button {width:44px;height:44px;transform:none;}
.section.screen-53 .profile-body {padding:0 16px 12px;}
.section.screen-53 .profile-header {padding:16px;margin:0 -16px 12px;background:#fff;}
.section.screen-53 .profile-top {gap:12px;}
.section.screen-53 .profile-top .row-text {min-width:0;overflow-wrap:anywhere;}
.section.screen-53 .profile-top .row-text > :first-child {font-size:16px;line-height:23px;}
.section.screen-53 .profile-stats {margin-top:16px;}
.section.screen-53 .profile-body .list-row {min-height:62px;margin-bottom:8px;border-radius:12px;background:#fff;}
.section.screen-53 .badge,.section.screen-53 .icon-tile {background:#e3eee7;color:#275b4d;}
.section.screen-53 .nav,.section.screen-45 .nav {background:#fdfdfa;border-top:1px solid #dce2da;flex-shrink:0;}
.section.screen-53 .nav button,.section.screen-45 .nav button {height:56px;color:#586a61;font-size:12px;}
.section.screen-53 .nav .current,.section.screen-45 .nav .current {color:#275b4d;font-weight:600;}
.section.screen-55 .qr-card {height:auto;min-height:0;padding:24px 12px;gap:12px;}
.section.screen-55 .qr-card .qr-hint {margin-top:12px;}
.section.screen-55 .qr-body .secondary {margin-top:16px;min-height:48px;color:#275b4d;background:#e3eee7;}
.section.call:not(.screen-51) {background:#132c25;--toolbar:#fdfdfa;--nav:#fdfdfa;--muted:#d1e4da;color:#fff;}
.section.call:not(.screen-51) .top {background:#132c25;color:#fff;}
.section.call:not(.screen-51) .voice-frame {background:none;flex:1;min-height:0;height:auto;}
.section.call:not(.screen-51) .voice-ring {background:#31574a;width:144px;height:144px;margin:36px 0 24px;}
.section.call:not(.screen-51) .video-frame {background:#25473b;flex:1;min-height:0;height:auto;margin-top:12px;margin-bottom:16px;}
.section.call:not(.screen-51) .video-avatar {background:#487b68;width:144px;height:144px;margin:32px 0 20px;}
.section.call:not(.screen-51) .self-view {background:#487b68;}
.section.call:not(.screen-51) .call-actions button > :is(view,uni-view) {background:#31574a;}
.section.call:not(.screen-51) .call-actions button .enabled {background:#487b68;}
.section.call:not(.screen-51) .call-actions button,.section.call:not(.screen-51) .muted {color:#d1e4da;}
.section.call:not(.screen-51) .call-controls {flex-shrink:0;margin:12px 0 8px;padding-top:0;}
.section .demo-label {font-size:12px;line-height:18px;color:#d1e4da;margin-bottom:10px;}
.section.screen-51 .call-controls .muted,.section.screen-51 .call-actions button {color:#586a61;}
.section.screen-51 .call-actions button > :is(view,uni-view) {background:#275b4d;}
.section.screen-51 .call-grid {margin-top:12px;gap:8px;}
.section.screen-51 .caller {height:clamp(82px,14vh,126px);}
@media(max-width:359px){.section.screen-53 .nav button,.section.screen-45 .nav button{font-size:11px}.section.screen-53 .profile-body{padding-inline:12px}.section.call:not(.screen-51) .voice-ring,.section.call:not(.screen-51) .video-avatar{margin-top:20px;width:128px;height:128px}}
</style>
`
  writeFileSync(file,source)
}

// Round 54: center actual button labels, not just the button container.
// Preserve row alignment (leading text / trailing icon), real actions and disabled states.
{
  const file=join(fourthDir,'app-sections.vue')
  let source=readFileSync(file,'utf8')
  const replaceOnce=(a,b)=>{if(source.split(a).length!==2)throw Error('section center anchor '+a);source=source.replace(a,()=>b)}
  replaceOnce("{{ profileSaving ? '保存中…' : '保存到服务器' }}","<text class=\"gc-center-label\">{{ profileSaving ? '保存中…' : '保存到服务器' }}</text>")
  replaceOnce("{{ meAccount ? '编辑个人资料' : '登录账号' }}","<text class=\"gc-center-label\">{{ meAccount ? '编辑个人资料' : '登录账号' }}</text>")
  replaceOnce('>保存二维码</button>','><text class="gc-center-label">保存二维码</text></button>')
  const filter=/>{{ label }}<\/button>/g
  if(!filter.test(source))throw Error('filter label anchor missing')
  source=source.replace(filter,'><text class="gc-center-label">{{ label }}</text></button>')
  source += `
<style scoped>
.section button.primary,.section button.secondary,.section button.badge,.section .filters button,.section button.settings-logout,.section .state-actions button {
  display:flex!important;flex-direction:row;align-items:center!important;justify-content:center!important;box-sizing:border-box;
  padding-block:0!important;line-height:20px!important;text-align:center;
}
.section button.primary,.section button.secondary {min-height:48px;}
.section .filters button,.section button.badge,.section button.settings-logout,.section .state-actions button {min-height:44px;}
.section button .gc-center-label {display:block;flex:none;line-height:20px!important;margin:0!important;padding:0!important;transform:none!important;text-align:center;}
.section .list-row,.section .settings-link,.section .choice,.section .edit-input {display:flex;align-items:center!important;box-sizing:border-box;}
.section .list-row,.section .settings-link,.section .choice {padding-block:8px!important;}
.section .list-row .row-text,.section .choice .row-text {display:flex;flex-direction:column;justify-content:center;gap:2px;transform:none!important;margin:0!important;}
.section .row-text > :is(text,uni-text) {margin:0!important;transform:none!important;}
.section .nav button,.section .profile-stats button,.section .call-actions button {display:flex!important;flex-direction:column;align-items:center!important;justify-content:center!important;box-sizing:border-box;padding-block:0!important;}
.section .nav button {gap:4px!important;height:56px;}
.section .nav button > :is(text,uni-text),.section .profile-stats button > :is(text,uni-text),.section .call-actions button > :is(text,uni-text) {margin:0!important;padding:0!important;transform:none!important;line-height:18px!important;text-align:center;}
.section .call-actions button {gap:8px!important;}
.section .call-actions button > :is(view,uni-view),.section .hangup button {display:flex!important;align-items:center!important;justify-content:center!important;padding:0!important;}
</style>
`
  writeFileSync(file,source)
}
{
  const file=join(fourthDir,'chat-groups.vue')
  let source=readFileSync(file,'utf8')
  // Replace the already-generated quick actions and scattered row with a single list.
  const quickStart=source.indexOf('<view class="group-quick">')
  const emptyStart=source.indexOf('<view v-if="!groupRows.length" class="gc-group-empty">',quickStart)
  if(quickStart<0||emptyStart<quickStart)throw Error('group list action region missing')
  const previous=source.slice(quickStart,emptyStart)
  for(const action of ['create','join','approvals','invitations']){
    if(!previous.includes("go('"+action+"')"))throw Error('group list action missing '+action)
  }
  source=source.slice(0,quickStart)+`<view class="gc-group-actions">
          <button class="gc-group-action" @click="go('create')"><DesignIcon name="group" color="#275b4d"/><text class="gc-center-label">创建群聊</text><DesignIcon class="gc-action-arrow" name="chevron" color="#8a998f"/></button>
          <button v-if="socialConfigured" class="gc-group-action" @click="go('join')"><DesignIcon name="search" color="#275b4d"/><text class="gc-center-label">按群 ID 加入</text><DesignIcon class="gc-action-arrow" name="chevron" color="#8a998f"/></button>
          <button v-if="socialConfigured" class="gc-group-action" @click="go('approvals')"><DesignIcon name="shield" color="#275b4d"/><text class="gc-center-label">入群审核</text><text class="gc-action-count">{{ joinIncoming.length }}</text><DesignIcon class="gc-action-arrow" name="chevron" color="#8a998f"/></button>
          <button v-if="socialConfigured" class="gc-group-action" @click="go('invitations')"><DesignIcon name="bell" color="#275b4d"/><text class="gc-center-label">收到的邀请</text><text class="gc-action-count">{{ invitationRows.length }}</text><DesignIcon class="gc-action-arrow" name="chevron" color="#8a998f"/></button>
        </view>
        <view class="gc-group-list-heading"><text>我的群聊</text><text>{{ groupRows.length }} 个群聊</text></view>
        `+source.slice(emptyStart)
  source=source.replace(':color="item.color" :size="42"',':color="item.color" :size="40"')
  // Target the actual post-design templates, not removed legacy labels.
  for(const label of ['创建群聊','提交入群申请','发送真实群邀请','查看群成员']){
    const before='>'+label+'</button>'
    if(source.split(before).length!==2)throw Error('group center anchor '+label)
    source=source.replace(before,'><text class="gc-center-label">'+label+'</text></button>')
  }
  const review=/>((?:同意|拒绝|加入))<\/button>/g
  source=source.replace(review,'><text class="gc-center-label">$1</text></button>')
  source += `
<style scoped>
.group-redesign button.primary,.group-redesign button.review-button,.group-redesign .group-section button {
  display:flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box;
  padding-block:0!important;line-height:20px!important;text-align:center;transform:none!important;
}
.group-redesign button.primary {min-height:48px;}
.group-redesign button.review-button,.group-redesign .group-section button {min-height:44px;}
.group-redesign button.review-button {background:#275b4d;color:white;}
.group-redesign button.review-button.secondary {background:#e3eee7;color:#275b4d;}
.group-redesign .group-body .group-row {display:flex;align-items:center!important;padding-block:8px!important;}
.group-redesign .row-content {display:flex;flex-direction:column;justify-content:center;gap:2px;margin:0!important;transform:none!important;}
.group-redesign .row-content > :is(text,uni-text),.group-redesign .avatar-choice > :is(text,uni-text) {margin:0!important;transform:none!important;}
.group-redesign .avatar-choice {display:flex!important;align-items:center!important;justify-content:center;min-height:44px;padding-block:0!important;}
.group-redesign button .gc-center-label {display:block;flex:none;line-height:20px!important;transform:none!important;padding:0!important;margin:0!important;}
.group-redesign .group-invite + .fixed-actions .primary {padding-top:0!important;padding-bottom:0!important;}
.group-redesign .group-tabs button {display:flex!important;flex-direction:column;align-items:center!important;justify-content:center!important;padding-block:0!important;gap:4px!important;}
.group-redesign .group-tabs button > :is(text,uni-text) {transform:none!important;margin:0!important;line-height:18px!important;}
</style>
`
  writeFileSync(file,source)
}
{
  const file=join(fourthDir,'call-live.vue')
  const source=readFileSync(file,'utf8')
  writeFileSync(file,source+'\n<style scoped>\n.call-live .ctrl {display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0!important;gap:8px;line-height:18px;}\n.call-live .ctrl > :is(text,uni-text),.call-live .call-action > :is(text,uni-text) {display:block;line-height:18px;margin:0;padding:0;transform:none;text-align:center;}\n.call-live .call-action {display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;}\n.call-live .accept,.call-live .end {display:flex;align-items:center;justify-content:center;padding:0;}\n</style>\n')
}

// Round 55: compact messaging-list typography; no decorative grid strip.
{
  const file=join(fourthDir,'chat-groups.vue')
  const source=readFileSync(file,'utf8')
  writeFileSync(file,source+'\n<style scoped>\n'+`
.group-redesign {font-size:14px;line-height:20px;}
.group-redesign .group-header {height:52px;min-height:52px;flex-basis:52px;}
.group-redesign .group-header > :is(text,uni-text) {font-size:16px;line-height:23px;font-weight:600;}
.group-redesign .group-header button :deep(.design-icon),.group-redesign .search-field :deep(.design-icon) {width:20px;height:20px;}
.group-redesign .group-body.group-list {padding:10px 12px 16px;}
.group-redesign .search-field {height:40px;min-height:40px;border-radius:8px;margin:0 0 10px;background:#e8ede7;}
.group-redesign .search-field :is(input,uni-input) {font-size:13px;line-height:20px;}
.group-redesign .gc-group-actions {background:#fff;border-radius:8px;overflow:hidden;}
.group-redesign .gc-group-action {width:100%;height:48px;min-height:48px;box-sizing:border-box;display:flex!important;flex-direction:row;align-items:center!important;justify-content:flex-start;gap:10px;margin:0!important;padding:0 12px!important;border-radius:0;background:#fff;color:#20352f;text-align:left;font-size:14px;font-weight:400;line-height:20px;transform:none!important;}
.group-redesign .gc-group-action + .gc-group-action {border-top:1px solid #edf0eb;}
.group-redesign .gc-group-action .gc-center-label {flex:1;min-width:0;text-align:left;font-size:14px;line-height:20px;font-weight:400;}
.group-redesign .gc-group-action :deep(.design-icon) {width:20px;height:20px;flex:none;}
.group-redesign .gc-group-action .gc-action-count {font-size:12px;color:#586a61;line-height:18px;flex:none;}
.group-redesign .gc-group-action .gc-action-arrow {width:16px;height:16px;}
.group-redesign .gc-group-list-heading {display:flex;align-items:center;justify-content:space-between;gap:8px;padding:14px 2px 8px;color:#586a61;font-size:12px;line-height:18px;}
.group-redesign .gc-group-empty {background:transparent;border-radius:0;padding:24px 12px;margin:0;text-align:center;}
.group-redesign .gc-group-empty .title {font-size:14px;font-weight:400;line-height:20px;color:#586a61;}
.group-redesign .gc-group-empty .hint {font-size:12px;line-height:18px;margin-top:4px;}
.group-redesign .group-row {min-height:56px;padding:8px 10px!important;}
.group-redesign .group-row .title {font-size:15px;line-height:22px;font-weight:500;}
.group-redesign .group-row .hint {font-size:12px;line-height:18px;}
.group-redesign .group-section .title {font-size:14px;line-height:20px;font-weight:500;}
.group-redesign .group-section button,.group-redesign button.primary,.group-redesign button.review-button,.group-redesign button.group-create {font-size:14px;font-weight:500;line-height:20px!important;}
.group-redesign button.group-create {display:flex;align-items:center;justify-content:center;padding-block:0!important;min-height:44px;}
.group-redesign .tile {width:34px;height:34px;}
.group-redesign .tile :deep(.design-icon) {width:20px;height:20px;}
.group-redesign .group-avatar-image {width:40px;height:40px;}
@media(max-width:359px){.group-redesign .group-body.group-list{padding-inline:10px}.group-redesign .gc-group-action{gap:8px;padding-inline:10px!important}}
`+'\n</style>\n')
}
{
  const file=join(fourthDir,'app-sections.vue')
  const source=readFileSync(file,'utf8')
  writeFileSync(file,source+'\n<style scoped>\n'+`
.section.screen-45,.section.screen-52,.section.screen-53,.section.screen-54,.section.screen-55 {font-size:14px;line-height:20px;}
.section.screen-53 .profile-top .row-text > :first-child {font-size:16px;line-height:23px;font-weight:500;}
.section.screen-53 .profile-body .list-row .row-text > :first-child,.section.screen-45 .account-live .row-text > :first-child {font-size:15px;line-height:22px;font-weight:500;}
.section.screen-53 .profile-body .list-row {min-height:56px;margin-bottom:6px;}
.section.screen-53 .profile-stats button {font-size:16px;line-height:22px;}
.section.screen-53 .profile-stats .muted,.section.screen-45 .muted {font-size:12px;line-height:18px;}
.section.screen-53 .icon-tile,.section.screen-45 .icon-tile {width:34px;height:34px;}
.section.screen-53 .icon-tile :deep(.design-icon),.section.screen-45 .icon-tile :deep(.design-icon) {width:20px;height:20px;}
.section.screen-45 .filters button,.section.screen-53 button.badge,.section.screen-54 button.primary,.section.screen-55 button.secondary {font-size:14px;font-weight:500;line-height:20px!important;}
`+'\n</style>\n')
}

// Round 56: profile and call lists use the same compact visual language as group directory.
{
  const file=join(fourthDir,'app-sections.vue')
  let source=readFileSync(file,'utf8')
  const once=(before,after)=>{if(source.split(before).length!==2)throw Error('round 56 anchor '+before);source=source.replace(before,()=>after)}
  once('<view class="section-label"><text>真实通话记录</text></view>','<view class="section-label gc-call-heading"><text>通话记录</text></view>')
  once('<input class="call-history-search" v-model="query" placeholder="搜索账号" />','<view class="gc-call-search"><DesignIcon name="search" color="#586a61"/><input class="call-history-search" v-model="query" placeholder="搜索通话记录" /></view>')
  once('<text v-if="!visibleCalls.length" class="muted">暂无通话记录</text>','<view v-if="!visibleCalls.length" class="gc-call-empty"><DesignIcon name="phone" color="#8a998f"/><text>暂无通话记录</text></view>')
  once('color="#6e9fda" :size="74"','color="#487b68" :size="56"')
  source += `
<style scoped>
.section.screen-53 .profile-body {padding:0 12px 12px;}
.section.screen-53 .profile-header {padding:16px 14px 12px;margin:0 -12px 10px;}
.section.screen-53 .profile-top {align-items:center;gap:12px;}
.section.screen-53 .profile-top image {width:56px;height:56px;}
.section.screen-53 .profile-top .row-text > :first-child {font-size:15px;line-height:22px;overflow-wrap:anywhere;}
.section.screen-53 .profile-top .row-text .muted {font-size:12px;line-height:18px;}
.section.screen-53 button.badge {align-self:flex-start;width:auto!important;min-height:44px;padding-inline:12px!important;font-size:13px;line-height:20px;border-radius:8px;margin-top:4px;}
.section.screen-53 .profile-stats {margin-top:12px;}
.section.screen-53 .profile-stats button {min-height:48px;gap:2px;}
.section.screen-53 .profile-body .list-row {margin:0!important;min-height:54px;padding:8px 12px!important;border-radius:0!important;border-bottom:1px solid #edf0eb;gap:10px;}
.section.screen-53 .profile-body .list-row .row-text > :first-child {font-size:15px;line-height:21px;font-weight:400;}
.section.screen-53 .profile-body .list-row .muted {font-size:12px;line-height:17px;}
.section.screen-53 .profile-body .icon-tile {width:30px;height:30px;border-radius:7px;background:#e8eee8;}
.section.screen-53 .profile-body .row-arrow {width:16px;height:16px;}
.section.screen-45 .account-live {gap:8px;padding:12px;box-sizing:border-box;}
.section.screen-45 .account-live .gc-call-heading {margin:0!important;min-height:32px;align-items:center;display:flex;}
.section.screen-45 .gc-call-heading > :is(text,uni-text) {font-size:16px;line-height:23px;font-weight:600;}
.section.screen-45 .filters {gap:0;margin:0!important;background:#fff;border-radius:8px;padding:0 3px;}
.section.screen-45 .filters button {flex:1;min-width:0;min-height:44px;margin:0!important;border-radius:0;background:transparent;color:#586a61;font-size:13px;font-weight:400;}
.section.screen-45 .filters .active {background:#e3eee7;color:#275b4d;font-weight:500;border-radius:7px;}
.section.screen-45 .gc-call-search {display:flex;align-items:center;gap:8px;padding:0 10px;background:#e8ede7;border-radius:8px;min-height:44px;}
.section.screen-45 .gc-call-search :deep(.design-icon) {width:20px;height:20px;}
.section.screen-45 .gc-call-search .call-history-search {flex:1;min-width:0;background:transparent;min-height:44px;padding:0;font-size:13px;line-height:20px;}
.section.screen-45 .gc-call-empty {display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:112px;color:#586a61;font-size:13px;}
.section.screen-45 .gc-call-empty :deep(.design-icon) {width:24px;height:24px;}
.section.screen-45 .account-live .call-history-item {min-height:56px;margin:0!important;border-radius:0;border-bottom:1px solid #edf0eb;}
.section:is(.screen-45,.screen-53) .nav {padding:0;flex:0 0 56px;}
.section:is(.screen-45,.screen-53) .nav button {font-size:11px;gap:3px!important;}
.section:is(.screen-45,.screen-53) .nav button > * {transform:none!important;}
.section:is(.screen-45,.screen-53) .nav :deep(.design-icon) {width:22px;height:22px;}
</style>
`
  writeFileSync(file,source)
}


 // Round 57: notification center only; preserve existing navigation and demo data.
 {
   const file=join(fourthDir,'app-sections.vue')
   let source=readFileSync(file,'utf8')
   const avatar='<ChatAvatar v-if="typeof row[2] === \'number\'" :label="row[0][0]" :color="colors[row[2]]" :size="43" />'
   if(source.split(avatar).length!==2)throw Error('screen 65 notification avatar anchor mismatch')
   source=source.replace(avatar,()=>'<view v-if="screen === 65" class="icon-tile gc-notice-icon"><DesignIcon :name="row[0] === \'新的好友申请\' ? \'user\' : row[0] === \'群组邀请\' ? \'group\' : row[0] === \'安全提醒\' ? \'shield\' : \'bell\'" color="#275b4d" /></view>\n        <ChatAvatar v-else-if="typeof row[2] === \'number\'" :label="row[0][0]" :color="colors[row[2]]" :size="43" />')
   source += `
<style scoped>
.section.screen-65 {--ink:#20352f;--muted:#586a61;--blue:#275b4d;--accent:#275b4d;--pale:#e3eee7;--toolbar:#fdfdfa;--line:#dce2da;--nav:#fdfdfa;background:#f4f4ee;color:#20352f;font-size:14px;}
.section.screen-65 .top {background:#fdfdfa;color:#20352f;border-bottom:1px solid #dce2da;font-size:17px;font-weight:600;}
.section.screen-65 .top > :is(text,uni-text) {font-weight:600;line-height:25px;}
.section.screen-65 .top .icon-button {min-width:44px;min-height:44px;}
.section.screen-65 .list-body {padding:12px 16px 16px!important;box-sizing:border-box;}
.section.screen-65 .section-label {display:flex;align-items:center;margin:0 0 8px!important;gap:8px;}
.section.screen-65 .section-label > view {min-width:0;flex:1;}
.section.screen-65 .section-label > view > :first-child {font-size:15px;line-height:22px;font-weight:500;}
.section.screen-65 .section-label .muted {font-size:12px;line-height:18px;font-weight:400;}
.section.screen-65 .section-label .link {color:#275b4d!important;font-size:13px;font-weight:500;min-width:44px;min-height:44px;padding:0 8px!important;display:flex;align-items:center;justify-content:center;border-radius:8px;background:#e3eee7;}
.section.screen-65 .list-row {width:100%;min-height:64px;margin:0 0 8px!important;padding:10px 12px!important;gap:12px;border:0!important;border-radius:12px!important;background:#fff;box-sizing:border-box;}
.section.screen-65 .gc-notice-icon {width:40px;height:40px;flex:0 0 40px;background:#e3eee7;border-radius:8px;display:flex;align-items:center;justify-content:center;}
.section.screen-65 .gc-notice-icon :deep(.design-icon) {width:22px;height:22px;}
.section.screen-65 .list-row .row-text {flex:1;min-width:0;gap:2px;}
.section.screen-65 .list-row .row-text > :first-child {font-size:15px;line-height:22px;font-weight:500;color:#20352f;white-space:normal;overflow-wrap:anywhere;}
.section.screen-65 .list-row .row-text .muted {font-size:12px;line-height:18px;font-weight:400;color:#586a61;white-space:normal;overflow-wrap:anywhere;}
.section.screen-65 .row-arrow {width:16px;height:16px;flex:none;}
.section.screen-65 .list-search {margin:0 0 8px!important;min-height:44px;}
@media(max-width:359px){.section.screen-65 .list-body{padding-inline:12px!important}.section.screen-65 .list-row{gap:10px;padding-inline:10px!important}}
</style>
`
   writeFileSync(file,source)
 }


// Round 58: scoped account/settings polish; no server preference or revoke behavior changes.
{
  const file=join(fourthDir,'app-sections.vue')
  let source=readFileSync(file,'utf8')
  const once=(a,b)=>{if(source.split(a).length!==2)throw Error('round 58 anchor '+a);source=source.replace(a,()=>b)}
  once('<view v-for="device in accountDevices" :key="device.device_id" class="list-row account-device">\n          <view class="icon-tile"><DesignIcon name="phone" :color="blue" /></view>', '<view v-for="device in accountDevices" :key="device.device_id" class="list-row account-device">\n          <view class="icon-tile"><DesignIcon name="shield" :color="blue" /></view>')
  once('ID · {{ device.device_id.slice(-8) }} · 到期 {{ new Date(device.expires_at_ms).toLocaleString() }}</text>', 'ID · {{ device.device_id.slice(-8) }}</text><text class="muted gc-device-expiry">到期 {{ new Date(device.expires_at_ms).toISOString().slice(0,16).replace("T"," ") }} UTC</text>')
  once('<text class="account-pref-value">{{ serverPrefs?.[row.key] ? \'开启\' : \'关闭\' }}</text>', '<view class="gc-pref-status"><text class="account-pref-value">{{ serverPrefs?.[row.key] ? \'开启\' : \'关闭\' }}</text><view class="gc-pref-switch" :class="{ active: serverPrefs?.[row.key] === true }" aria-hidden="true"><view /></view></view>')
  once('明亮清晰的蓝白风格','明亮清晰的浅色风格')
  once('class="choice theme-choice" @click=', 'class="choice theme-choice" :class="{ \'gc-theme-selected\': appearance === i }" :aria-pressed="appearance === i" @click=')
  once(':aria-pressed="accent === color" @click="updatePreference(\'accent\', color)" />', ':aria-pressed="accent === color" :class="{ \'gc-accent-selected\': accent === color }" @click="updatePreference(\'accent\', color)"><text v-if="accent === color" class="gc-accent-check">✓</text></button>')
  source += `
<style scoped>
.section:is(.screen-56,.screen-57,.screen-59,.screen-60,.screen-61){--ink:#20352f;--muted:#586a61;--blue:#275b4d;--pale:#e3eee7;--accent:#275b4d;--line:#dce2da;--toolbar:#fdfdfa;background:#f4f4ee;color:#20352f;font-size:14px;}
.section:is(.screen-56,.screen-57,.screen-59,.screen-60,.screen-61) .body{padding:12px 16px 16px!important;box-sizing:border-box;}
.section:is(.screen-56,.screen-57,.screen-59,.screen-60,.screen-61) .section-label{margin:0 0 4px!important;min-height:24px;align-items:center;}
.section:is(.screen-56,.screen-57,.screen-59,.screen-60,.screen-61) .section-label > :first-child{font-size:15px;font-weight:500;line-height:22px;}
.section:is(.screen-56,.screen-57,.screen-59,.screen-60,.screen-61) .muted{font-size:12px;line-height:18px;color:#586a61;font-weight:400;}
.section.screen-56 .account-live,.section.screen-57 .account-live,.section.screen-59 .account-live,.section.screen-60 .account-live{gap:8px!important;}
.section.screen-56 .account-live .edit-fields{margin:0!important;display:grid;gap:8px;}
.section.screen-56 .account-live .edit-fields label{display:grid;grid-template-columns:84px minmax(0,1fr);align-items:center;gap:8px;padding:0!important;font-size:13px;font-weight:400;color:#20352f;}
.section.screen-56 .account-live .edit-input{min-width:0;width:100%;min-height:44px;height:44px;border-radius:8px;box-sizing:border-box;}
.section.screen-56 .account-live .primary,.section.screen-56 .account-live .secondary,.section.screen-57 .account-live .secondary{min-height:44px;color:#275b4d;background:#e3eee7;font-size:14px;font-weight:500;border-radius:8px;}
.section.screen-56 .account-live .primary{background:#275b4d;color:#fff;}
.section.screen-57 .account-device{min-height:64px;margin:0!important;padding:10px!important;gap:8px;border-radius:10px;}
.section.screen-57 .account-device .row-text{min-width:0;flex:1;}
.section.screen-57 .account-device .row-text > :first-child{font-size:15px;line-height:22px;font-weight:500;}
.section.screen-57 .account-device .icon-tile{width:34px;height:34px;border-radius:8px;background:#e3eee7;}
.section.screen-57 .account-device .icon-tile :deep(.design-icon){width:20px;height:20px;}
.section.screen-57 .account-device .secondary{flex:none;width:auto;padding:0 10px!important;}
.section.screen-57 .gc-device-expiry{overflow-wrap:anywhere;}
.section:is(.screen-59,.screen-60) .account-live .account-pref{min-height:60px;margin:0!important;padding:10px 12px!important;gap:8px;border-radius:10px;}
.section:is(.screen-59,.screen-60) .account-pref .row-text > :first-child{font-size:15px;line-height:22px;font-weight:500;color:#20352f;}
.section:is(.screen-59,.screen-60) .gc-pref-status{display:flex;align-items:center;gap:6px;flex:none;}
.section:is(.screen-59,.screen-60) .account-pref-value{font-size:12px;line-height:18px;font-weight:400;color:#586a61;}
.section:is(.screen-59,.screen-60) .gc-pref-switch{width:36px;height:22px;border-radius:12px;box-sizing:border-box;padding:3px;background:#b9c5bd;display:flex;align-items:center;}
.section:is(.screen-59,.screen-60) .gc-pref-switch.active{background:#275b4d;justify-content:flex-end;}
.section:is(.screen-59,.screen-60) .gc-pref-switch > view{width:16px;height:16px;background:#fff;border-radius:50%;flex:none;}
.section.screen-61 .theme-choice{min-height:76px;margin-bottom:8px!important;gap:12px;padding:10px 12px!important;border-radius:10px;background:#fff;}
.section.screen-61 .theme-choice.gc-theme-selected{background:#e3eee7;box-shadow:inset 0 0 0 1px #275b4d;}
.section.screen-61 .theme-choice .row-text > :first-child{font-size:15px;line-height:22px;font-weight:500;}
.section.screen-61 .theme-mini{width:44px;height:54px;padding:8px;background:#e3eee7;}
.section.screen-61 .theme-mini-dark{background:#20352f;}
.section.screen-61 .theme-mini view{background:#b8cabc;}
.section.screen-61 .theme-mini view:first-child{background:#275b4d;}
.section.screen-61 .radio{border-color:#275b4d;color:#275b4d;}
.section.screen-61 .radio.selected{background:#275b4d;color:#fff;}
.section.screen-61 .accent-label{margin:18px 0 8px;font-size:15px;font-weight:500;}
.section.screen-61 .swatches{min-height:70px;margin:0 0 12px!important;border-radius:10px;}
.section.screen-61 .swatches button{display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;flex:none;}
.section.screen-61 .swatches button.gc-accent-selected{outline:2px solid #275b4d;outline-offset:3px;}
.section.screen-61 .gc-accent-check{color:white;text-shadow:0 1px 2px #20352f;font-size:18px;font-weight:600;}
@media(max-width:359px){.section:is(.screen-56,.screen-57,.screen-59,.screen-60,.screen-61) .body{padding-inline:12px!important}.section.screen-56 .account-live .edit-fields label{grid-template-columns:76px minmax(0,1fr)}.section:is(.screen-59,.screen-60) .gc-pref-status{gap:3px}}
</style>
`
  writeFileSync(file,source)
}
