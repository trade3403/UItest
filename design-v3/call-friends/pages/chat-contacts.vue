<script setup lang="ts">
import { screenUrl } from '../screen-data'
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import type { IconName } from '../theme/icons'
import { socialConfigured, currentAccount, loadFriends, loadFriendRequests, reviewFriendRequest, sendFriendRequest, socialErrorText, type FriendRequest, type SocialFriend } from '../services/social-client'
import { startIncomingCallWatcher } from '../services/incoming-calls'
import { liveCall } from '../services/webrtc-call'

const titles = { list:'通讯录主页', requests:'新的朋友', add:'添加好友', profile:'好友名片', application:'好友申请', settings:'好友资料设置', blocked:'黑名单' }
type Mode = keyof typeof titles
type Row = [string, string, string?, IconName?]
const rows: Partial<Record<Mode,Row[]>> = {
  list:[['新的朋友','2 条好友申请','requests'],['群聊','已加入 12 个群','groups'],['标签','同事、朋友、家人','tags'],['张婷','在线 · 产品设计师','profile'],['王浩','昨天 18:42 在线','profile'],['Emily','海外市场团队','profile']],
  requests:[['王磊','通过群聊申请 · 3分钟前','profile'],['Emily','搜索 GlobalChat ID 添加','profile'],['刘可','来自二维码邀请 · 昨天','profile']],
  add:[['搜索 GlobalChat ID','手机号或账号','id','search'],['扫一扫','扫描好友的二维码','scan','qr'],['手机联系人','邀请通讯录好友','phone','user']],
  settings:[['设置备注','张婷','remark','user'],['添加标签','同事、设计组','tag','bookmark'],['消息免打扰','未开启','mute','bell'],['设为星标联系人','重要联系人','star','smile'],['加入黑名单','将无法收到对方消息','block','verified']],
  blocked:[['Alice Chen','已屏蔽 · 3 天前'],['测试账号 2026','已屏蔽 · 11 月 18 日']],
}
const colors = ['#589cdd','#65b09b','#efa893','#8c97c8','#589cdd','#65b09b']
const mode = ref<Mode>('list')
const contact = ref('张婷')
const query = ref('')
const searching = ref(false)
const filtered = ref(false)
const message = ref('')
const remark = ref('')
const label = ref('')
const muted = ref(false)
const starred = ref(false)
const blocked = ref<string[]>([])
const blue = '#247dfa'
const authenticated = ref(!!currentAccount())
const onlineFriends = ref<SocialFriend[]>([])
const incoming = ref<FriendRequest[]>([])
const outgoing = ref<FriendRequest[]>([])
const loading = ref(false)
async function refreshLive() {
  authenticated.value = !!currentAccount()
  if (!socialConfigured || !authenticated.value) return
  loading.value = true
  try {
    const [friendList, requests] = await Promise.all([loadFriends(), loadFriendRequests()])
    onlineFriends.value = friendList
    incoming.value = requests.incoming
    outgoing.value = requests.outgoing
  } catch (error) { toast(socialErrorText(error)) }
  finally { loading.value = false }
}
async function answerRequest(request: FriendRequest, decision: 'accept' | 'reject') {
  if (loading.value) return
  loading.value = true
  try {
    await reviewFriendRequest(request.id, decision)
    toast(decision === 'accept' ? '已添加好友' : '已拒绝申请')
  } catch (error) { toast(socialErrorText(error)) }
  finally { loading.value = false }
  await refreshLive()
}
const settingsKey = () => 'globalchat.demo.contact.' + contact.value
const friendIdInput = ref('')
const designFriendMode = computed(() => ['add', 'profile', 'application', 'requests'].includes(mode.value))
function continueFriendApplication() {
  const id = friendIdInput.value.trim()
  if (id) go('application', id)
}
const shownRows = computed<Row[]>(() => {
  let source: Row[] = mode.value === 'blocked'
    ? blocked.value.map(name => rows.blocked?.find(row => row[0] === name) ?? [name,'已屏蔽 · 今天'])
    : rows[mode.value] ?? []
  if (socialConfigured) {
    if (mode.value === 'list') source = [
      ['新的朋友', incoming.value.length + ' 条待处理申请', 'requests'],
      ['群聊', '我的真实群组', 'groups'],
      ...onlineFriends.value.map(friend => [friend.username, 'GlobalChat ID：' + friend.username, 'profile'] as Row),
    ]
    if (mode.value === 'requests') source = [
      ...incoming.value.map(item => [item.username, item.message || '请求添加好友', 'profile'] as Row),
      ...outgoing.value.map(item => [item.username, '申请已发送 · 等待回复', 'profile'] as Row),
    ]
  }
  const matches = source.filter(row => row.slice(0,2).join(' ').toLowerCase().includes(query.value.trim().toLowerCase()))
  return filtered.value ? matches.slice().reverse() : matches
})
onLoad(options => {
  if (options?.mode && Object.hasOwn(titles,options.mode)) mode.value = options.mode as Mode
  if (options?.contact) contact.value = options.contact
})
onShow(() => {
  void refreshLive()
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
  const saved = uni.getStorageSync(settingsKey()) || {}
  remark.value = saved.remark || ''
  label.value = saved.label || ''
  muted.value = !!saved.muted
  starred.value = !!saved.starred
  const stored = uni.getStorageSync('globalchat.demo.blocked')
  blocked.value = Array.isArray(stored) ? stored : ['Alice Chen','测试账号 2026']
})
function navigate(url: string) { uni.navigateTo({url}) }
function go(target: Mode, name = contact.value) {
  navigate('/pages/chat-contacts?mode='+target+'&contact='+encodeURIComponent(name))
}
function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else if (mode.value !== 'list') uni.redirectTo({url:'/pages/chat-contacts?mode=list'})
  else uni.reLaunch({url:'/pages/chat-home'})
}
function toast(title: string) { uni.showToast({title,icon:'none'}) }
function startAvCall() {
  if (!socialConfigured || !authenticated.value) {
    toast('请先登录真实账号')
    return
  }
  uni.showActionSheet({
    itemList: ['语音通话', '视频通话'],
    success: async ({ tapIndex }) => {
      const media = tapIndex === 0 ? 'voice' : 'video'
      try {
        await liveCall.prepareMedia(media)
      } catch (error) {
        toast(socialErrorText(error))
        return
      }
      navigate('/pages/call-live?role=out&media=' + media + '&peer=' + encodeURIComponent(contact.value))
    },
  })
}
function persist() {
  uni.setStorageSync(settingsKey(), {remark:remark.value,label:label.value,muted:muted.value,starred:starred.value})
}
function changeBlock(name: string, block: boolean) {
  uni.showModal({
    title: block ? '加入黑名单' : '解除屏蔽',
    content: name,
    success: ({confirm}) => {
      if (!confirm) return
      blocked.value = block ? [...new Set([...blocked.value,name])] : blocked.value.filter(item => item !== name)
      uni.setStorageSync('globalchat.demo.blocked',blocked.value)
      if (block) go('blocked')
    },
  })
}
function edit(title: string, field: 'remark'|'tag') {
  uni.showModal({title, editable:true, placeholderText:'请输入', success:({confirm,content})=>{
    if (!confirm) return
    if (field === 'remark') remark.value = content?.trim() || ''
    else label.value = content?.trim() || ''
    persist()
  }})
}
function activate([name,,action]: Row) {
  if (mode.value === 'blocked') return changeBlock(name,false)
  if (action === 'profile') return go('profile',name)
  if (action === 'requests') return go('requests')
  if (action === 'scan') return navigate(screenUrl(41))
  if (action === 'groups') return navigate('/pages/chat-groups?mode=list')
  if (action === 'tags') return go('settings')
  if (action === 'remark' || action === 'tag') return edit(name,action)
  if (action === 'mute') { muted.value = !muted.value; return persist() }
  if (action === 'star') { starred.value = !starred.value; return persist() }
  if (action === 'block') return changeBlock(contact.value,!blocked.value.includes(contact.value))
  if (action === 'id') {
    return uni.showModal({title:name,editable:true,placeholderText:'手机号或账号',success:({confirm,content})=>{
      if (confirm && content?.trim()) go('application',content.trim())
    }})
  }
  go('application')
}
function more() {
  if (mode.value === 'profile') return go('settings')
  uni.showActionSheet({itemList:['添加好友','黑名单'],success:({tapIndex})=>go(tapIndex === 0 ? 'add' : 'blocked')})
}
async function saveApplication() {
  if (socialConfigured) {
    if (!authenticated.value) return toast('请先登录真实账号')
    if (loading.value) return
    loading.value = true
    try {
      await sendFriendRequest(contact.value, message.value.trim() || '你好，我是 GlobalChat 用户')
      toast('申请已发送，等待对方同意')
      uni.redirectTo({ url: '/pages/chat-contacts?mode=requests' })
    } catch (error) { toast(socialErrorText(error)) }
    finally { loading.value = false }
    return
  }
  toast('未配置真实 Rust 服务端，无法发送申请')
}
function note(row: Row) {
  if (mode.value !== 'settings') return row[1]
  if (row[2] === 'remark') return remark.value || contact.value
  if (row[2] === 'tag') return label.value || row[1]
  if (row[2] === 'mute') return muted.value ? '已开启' : row[1]
  if (row[2] === 'star') return starred.value ? '已设为星标' : row[1]
  return row[1]
}
</script>

<template>
  <view class="groups contacts" :data-friend-mode="mode">
    <PhoneStatus v-if="mode !== 'list' && !designFriendMode" />
    <view v-if="mode !== 'list'" class="group-header">
      <button aria-label="返回" @click="back"><DesignIcon class="back" name="chevron" color="#243955" /></button>
      <text>{{ titles[mode] }}</text>
      <button v-if="['list','requests','add','blocked'].includes(mode)" class="search-action" aria-label="搜索通讯录" @click="searching = !searching"><DesignIcon name="search" color="#243955" /></button>
      <button class="more" aria-label="通讯录操作" @click="more"><DesignIcon name="more" color="#243955" /></button>
    </view>
    <scroll-view class="group-body" :class="'contacts-' + mode" scroll-y>
      <template v-if="mode === 'profile'">
        <view class="contact-card">
          <ChatAvatar :label="contact[0]" color="#e99b9d" :size="86" />
          <view class="contact-identity"><text>{{ contact }}</text><text class="hint">GlobalChat ID：{{ authenticated ? contact : contact === '张婷' ? 'ting_zhang' : contact }}</text><text v-if="!authenticated" class="contact-chip">同事 · 设计组</text></view>
          <button aria-label="好友设置" @click="go('settings')"><DesignIcon name="more" color="#243955" /></button>
        </view>
        <text class="profile-title title">{{ authenticated ? '账号信息' : '个人资料' }}</text>
        <text v-if="authenticated" class="hint">此账号来自真实 Rust 服务端。其他个人信息暂未提供。</text>
        <button v-if="!authenticated" v-for="[key,value] in [['地区','中国 · 上海'],['个人签名','把复杂的问题变简单'],['共同群聊','产品研发群、项目协作群']]" :key="key" class="group-row" @click="key === '共同群聊' ? navigate('/pages/chat-groups?mode=list') : toast(value)"><view class="tile"><DesignIcon name="user" :color="blue" /></view><view class="row-content"><text class="title">{{ key }}</text><text class="hint">{{ value }}</text></view><DesignIcon name="chevron" color="#8a9bb2" /></button>
        <view class="profile-actions"><button class="primary" @click="navigate('/pages/chat-single?contact='+encodeURIComponent(contact))">发消息</button><button class="primary soft" @click="startAvCall">音视频通话</button><button class="primary soft" @click="go('application', contact)">添加好友</button></view>
      </template>
      <template v-else-if="mode === 'application'">
        <view class="friend-applicant">
          <ChatAvatar :label="contact.slice(0,1)" color="#275b4d" :size="44" />
          <view><text class="title">{{ contact }}</text><text class="hint">申请对象</text></view>
        </view>
        <view class="group-section"><view><text class="title">详细资料</text><text class="hint">{{ socialConfigured ? '申请将发往真实服务端' : '请先配置真实 Rust 服务端' }}</text></view></view>
        <view class="fields"><label><text>申请消息</text><textarea v-model="message" placeholder="你好，我是 GlobalChat 用户" maxlength="80" /><text class="message-count">{{ message.length }}/80</text></label><label><text>好友备注</text><input v-model="remark" placeholder="可选" maxlength="30" /></label><label><text>分组</text><input v-model="label" placeholder="默认分组" maxlength="30" /></label></view>
        <button class="primary save" :disabled="loading || !authenticated && socialConfigured" @click="saveApplication">发送好友申请</button>
      </template>
      <template v-else>
        <view v-if="socialConfigured && !authenticated" class="group-section">
          <text class="hint">未登录真实账号，请先在账号页面登录后使用好友功能。</text>
          <button @click="navigate('/pages/account-access?screen=3')">前往登录</button>
        </view>
        <view v-if="mode === 'list' || searching" class="search-field"><DesignIcon name="search" color="#8a9bb2" /><input v-model="query" :focus="searching" placeholder="搜索姓名、备注或 GlobalChat ID" placeholder-style="color:#8a9bb2" /></view>
        <view v-if="mode === 'list'" class="directory-shortcuts">
          <button v-for="item in shownRows.filter(row => ['requests', 'groups', 'tags'].includes(row[2] || ''))" :key="item[0]" @click="activate(item)">
            <DesignIcon :name="item[2] === 'groups' ? 'users' : item[2] === 'requests' ? 'user' : 'grid'" color="#275b4d" />
            <text>{{ item[0] }}</text>
          </button>
        </view>
        <text v-if="mode === 'list'" class="directory-label">联系人</text>
        <view v-else class="group-section"><view><text class="title">{{ mode === 'settings' ? '偏好与安全控制' : '最近' }}</text><text class="hint">{{ mode === 'settings' ? '开关与参数均为设计预览' : '本地模拟列表' }}</text></view><button v-if="mode === 'requests' || mode === 'add' || mode === 'blocked'" @click="filtered = !filtered">{{ filtered ? '恢复排序' : '筛选' }}</button></view>
        <view v-if="mode === 'add'" class="friend-id-form">
          <label><DesignIcon name="search" color="#53655c" /><input aria-label="输入对方账号 ID" v-model="friendIdInput" maxlength="32" placeholder="输入对方账号 ID" confirm-type="next" @confirm="continueFriendApplication" /></label>
          <button :disabled="!friendIdInput.trim()" @click="continueFriendApplication">继续</button>
        </view>
        <template v-if="mode === 'requests' && authenticated">
          <view v-for="request in incoming" :key="request.id" class="group-row">
            <ChatAvatar :label="request.username[0]" color="#589cdd" :size="42" />
            <view class="row-content"><text class="title">{{ request.username }}</text><text class="hint">{{ request.message || '请求添加好友' }}</text></view>
            <button class="friend-review" :disabled="loading" @click="answerRequest(request,'accept')">同意</button>
            <button class="friend-review secondary" :disabled="loading" @click="answerRequest(request,'reject')">拒绝</button>
          </view>
          <view v-for="request in outgoing" :key="request.id" class="group-row">
            <ChatAvatar :label="request.username[0]" color="#65b09b" :size="42" />
            <view class="row-content"><text class="title">{{ request.username }}</text><text class="hint">已发送申请，等待对方回复</text></view>
          </view>
        </template>
        <button v-if="mode !== 'requests' || !authenticated" v-for="(item,i) in (mode === 'list' ? shownRows.filter(row => !['requests', 'groups', 'tags'].includes(row[2] || '')).slice().sort((a,b) => a[0].localeCompare(b[0], 'zh-Hans-CN-u-co-pinyin')) : shownRows)" :key="item[0]" class="group-row" @click="activate(item)">
          <view v-if="item[3]" class="tile"><DesignIcon :name="item[3]" :color="blue" /></view>
          <ChatAvatar v-else :label="item[0][0]" :color="colors[i % colors.length]" :size="42" />
          <view class="row-content"><text class="title">{{ item[0] }}</text><text class="hint">{{ note(item) }}</text></view><DesignIcon name="chevron" color="#8a9bb2" />
        </button>
        <text v-if="!shownRows.length && !(mode === 'requests' && authenticated) || mode === 'requests' && authenticated && !incoming.length && !outgoing.length" class="hint">暂无匹配结果</text>
      </template>
    </scroll-view>
    <view v-if="mode === 'list'" class="group-tabs"><button v-for="(item,i) in (['smile','user','grid','phone','user'] as const)" :key="i" :class="{ current:i===1 }" @click="i !== 1 && uniTab(i)"><DesignIcon :name="item" :color="i===1 ? blue : '#8a9bb2'" /><text>{{ ['消息','通讯录','朋友圈','通话','我'][i] }}</text></button></view>
    <PhoneStatus v-if="mode !== 'list' && !designFriendMode" bottom />
  </view>
</template>

<script lang="ts">
export default { methods: { uniTab(index: number) { uni.reLaunch({url:'/pages/chat-home?tab='+index}) } } }
</script>

<style scoped lang="scss" src="./chat-groups.scss"></style>
<style scoped lang="scss">
.contacts-list .search-field { margin-bottom: 16px; }
.contacts-list .group-section { margin-bottom: 12px; }
.contacts-list .group-row { min-height: 65px; }
.contacts-requests .group-section, .contacts-add .group-section, .contacts-blocked .group-section { margin-top: 12px; }
.contacts-profile { background: linear-gradient(white 242px, #f5f8ff 242px); }
.contact-card { display: flex; align-items: flex-start; gap: 22px; padding: 15px 12px 0; }
.contact-card button { margin-left: auto; }
.contact-identity { flex: 1; min-width: 0; padding-top: 3px; font-size: 23px; font-weight: 700; }
.contact-identity .hint { font-weight: 400; overflow-wrap: anywhere; }
.contact-chip { display: inline-block; margin-top: 17px; border-radius: 22px; padding: 5px 18px; background: #e6f1ff; color: #247dfa; font-size: 11px; }
.profile-title { margin: 50px 9px 18px; }
.contacts-profile .group-row { margin-bottom: 16px; }
.profile-actions { display: grid; gap: 10px; margin: 74px 7px 0; }
.contacts-application .fields { padding-top: 8px; }
.contacts-application .group-section > view { transform: translate(1px,-1px); }
.contacts-application .group-section .hint { color: #95a4ba; }
</style>

<style scoped>
.friend-review { padding: 6px 10px; border-radius: 9px; color: white; background: #2563eb; font-size: 12px; flex: none; }
.friend-review.secondary { background: #e9eef7; color: #41516a; }
.friend-review[disabled] { opacity: .5; }
</style>

<style scoped>
.contacts:has(.directory-shortcuts), .moments-page, .section:is(.screen-45,.screen-53) {
  --canvas:#f4f4ee; --paper:#fff; --ink:#20352f; --accent:#275b4d; --tint:#e3eee7;
  --gutter:18px;
  width:100%; max-width:480px; margin-inline:auto; background:var(--canvas); color:var(--ink);
  font:14px/22px -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif;
}
.directory-shortcuts { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:12px 0 16px; }
.directory-shortcuts button { display:flex; justify-content:center; align-items:center; gap:8px; min-height:52px; background:var(--tint); color:var(--accent); font-size:13px; border-radius:10px; }
.directory-label { display:block; margin:0 0 8px; font-weight:600; }
.contacts-list .search-field { margin:0; min-height:44px; }
.contacts-list .group-row, .section:is(.screen-45,.screen-53) .list-row { width:100%; min-height:62px; text-align:left; background:var(--paper); }
.contacts-list .group-row .title, .section:is(.screen-45,.screen-53) .row-text > :first-child, .moments-page .post-author { font-size:17px; line-height:25px; font-weight:600; }
.section:is(.screen-45,.screen-53) .list-body { padding:16px var(--gutter); }
.section.screen-45 .filters { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 12px; }
.section.screen-45 .filters button { min-height:44px; padding:0 12px; border-radius:9px; }
.section.screen-45 .filters .active { background:var(--accent); color:white; }
.moments-page .cover { position:relative; min-height:190px; background:linear-gradient(transparent 45%,#11231c99),url('/static/single/lake.jpg') center / cover; }
.moments-page .cover-decoration { display:none; }
.moments-page .cover-action { position:absolute; top:12px; right:var(--gutter); z-index:1; width:44px; height:44px; display:grid; place-items:center; background:var(--paper); border-radius:10px; }
@media (max-width:359px) {
  .contacts:has(.directory-shortcuts), .moments-page, .section:is(.screen-45,.screen-53) { --gutter:14px; }
  .directory-shortcuts button { flex-direction:column; gap:2px; padding:4px 0; }
}
</style>

<style scoped>

.contacts:is([data-friend-mode="add"],[data-friend-mode="profile"],[data-friend-mode="application"],[data-friend-mode="requests"]) {
  --friend-canvas:#f4f4ee; --friend-ink:#20352f; --friend-accent:#275b4d; --friend-soft:#e3eee7; --friend-line:#dce2da;
  background:var(--friend-canvas); color:var(--friend-ink); max-width:480px; margin-inline:auto;
  font:14px/22px -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC",system-ui,sans-serif;
}
.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) { padding:12px 16px 24px; }
.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) .group-row {
  min-height:62px; margin:0; border-radius:0; background:#fff; border-bottom:1px solid var(--friend-line);
}
.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) .group-row .title { font-size:16px; line-height:23px; }
.friend-id-form,.friend-applicant { display:flex; align-items:center; gap:12px; padding:12px; background:#fff; border-radius:10px; margin:0 0 12px; }
.friend-id-form label { flex:1; min-width:0; display:grid; gap:4px; }
.friend-id-form :is(input,uni-input) { min-height:44px; padding-inline:8px; background:var(--friend-canvas); font-size:14px; }
.friend-id-form button,.contacts-application .primary,.contacts-profile .primary { min-height:44px; background:var(--friend-accent); color:#fff; }
.friend-id-form button { padding-inline:12px; }
.friend-id-form button[disabled] { opacity:.5; }
.contacts-application .fields { padding-inline:0; }
.contacts-application .primary.save { width:100%; margin:16px 0; padding:0; }
.contacts-requests .friend-review { min-height:44px; color:var(--friend-accent); background:var(--friend-soft); }
.contacts-requests .friend-review.secondary { background:#fff; border:1px solid var(--friend-line); }
@media(max-width:359px) { .contacts-requests .group-row { flex-wrap:wrap; } }
</style>

<style scoped>
.contacts:is([data-friend-mode="add"],[data-friend-mode="profile"],[data-friend-mode="application"],[data-friend-mode="requests"]) {
  --friend-canvas:#f7f8f3; --friend-ink:#142820; --friend-accent:#25634f;
  --friend-soft:#ecf1ea; --friend-line:#dbe3da; --friend-gutter:24px;
}
.contacts:is([data-friend-mode="add"],[data-friend-mode="profile"],[data-friend-mode="application"],[data-friend-mode="requests"]) .group-header {
  min-height:60px; font-size:18px; line-height:26px; background:var(--friend-canvas); border-bottom:1px solid var(--friend-line);
}
.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) { padding:20px var(--friend-gutter) 30px; background:var(--friend-canvas); }
.contacts :is(.contacts-add,.contacts-profile,.contacts-application,.contacts-requests) .group-row { min-height:78px; background:transparent; }
.contacts-profile .contact-card { display:grid; justify-items:center; text-align:center; gap:12px; margin:24px 0 18px; padding:0; background:transparent; }
.contacts-profile .contact-identity { align-items:center; }
.contacts-profile .profile-actions { margin:24px 0 0; }
.contacts-application .friend-applicant { background:transparent; padding:0; min-height:60px; }
.contacts-application textarea { box-sizing:border-box; width:100%; min-height:94px; padding:12px; font-size:16px; line-height:24px; border:1px solid var(--friend-line); border-radius:12px; background:#fff; }
.contacts-application .message-count { display:block; text-align:right; font-size:12px; color:#53655c; }
.friend-id-form { background:var(--friend-soft); border-radius:12px; padding:0 8px 0 14px; min-height:48px; }
.friend-id-form label { grid-template-columns:auto minmax(0,1fr); align-items:center; gap:8px; }
.friend-id-form :is(input,uni-input) { background:transparent; padding-inline:0; font-size:16px; }
.contacts-requests .friend-review { min-width:44px; background:var(--friend-accent); color:#fff; }
.contacts-requests .friend-review.secondary { background:var(--friend-soft); color:var(--friend-ink); border:0; }
.contacts :is(.contacts-profile,.contacts-application) .primary { min-height:48px; border-radius:10px; }
.contacts-profile .primary.soft { background:var(--friend-soft); color:var(--friend-ink); }
@media(max-width:360px) {
  .contacts:is([data-friend-mode="add"],[data-friend-mode="profile"],[data-friend-mode="application"],[data-friend-mode="requests"]) { --friend-gutter:16px; }
}
</style>
