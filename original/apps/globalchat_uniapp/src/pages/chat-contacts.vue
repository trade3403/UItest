<script setup lang="ts">
import { screenUrl } from '../screen-data'
import { computed, ref } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import type { IconName } from '../theme/icons'
import { socialConfigured, currentAccount, loadFriends, loadFriendRequests, reviewFriendRequest, sendFriendRequest, socialErrorText, loadFriendProfile, saveFriendRemark, deleteFriend, loadBlockedContacts, blockContact, unblockContact, downloadChatAttachment, type AccountProfile, type FriendRequest, type SocialFriend } from '../services/social-client'
import { writePrivateTempFile, releaseTemporaryMedia } from '../services/media-device'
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
const colors = ['#275b4d','#487b68','#668a79','#376b59']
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
const blockedReady = ref(false)
const blockLoading = ref(false)
const blockError = ref('')
let blockGeneration = 0
async function refreshBlocks() {
  const generation = ++blockGeneration
  const account = currentAccount()
  blockedReady.value = false
  blockError.value = ''
  blocked.value = []
  blockLoading.value = false
  if (!socialConfigured || !account) return
  blockLoading.value = true
  try {
    const result = await loadBlockedContacts()
    if (generation !== blockGeneration || currentAccount() !== account) return
    blocked.value = result.map(item => item.username)
    blockedReady.value = true
  } catch (error) {
    if (generation === blockGeneration && currentAccount() === account) blockError.value = socialErrorText(error)
  } finally {
    if (generation === blockGeneration) blockLoading.value = false
  }
}
const blue = '#275b4d'
const authenticated = ref(!!currentAccount())
const onlineFriends = ref<SocialFriend[]>([])
const incoming = ref<FriendRequest[]>([])
const outgoing = ref<FriendRequest[]>([])
const loading = ref(false)
const friendMutationBusy = ref(false)
const selectedFriend = computed(() => onlineFriends.value.find(friend => friend.username === contact.value))
function contactDisplayName(name: string) {
  return onlineFriends.value.find(friend => friend.username === name)?.remark || name
}
const peerProfile = ref<AccountProfile | null>(null)
const peerProfileLoading = ref(false)
const peerProfileError = ref('')
const peerAvatar = ref('')
let peerProfileGeneration = 0
function clearPeerProfile() {
  peerProfileGeneration++
  if (peerAvatar.value) releaseTemporaryMedia(peerAvatar.value)
  peerAvatar.value = ''
  peerProfile.value = null
  peerProfileError.value = ''
  peerProfileLoading.value = false
}
async function refreshPeerProfile() {
  clearPeerProfile()
  const viewer = currentAccount(), username = contact.value
  if (mode.value !== 'profile' || !socialConfigured || !viewer) return
  const generation = peerProfileGeneration
  const active = () => generation === peerProfileGeneration &&
    currentAccount() === viewer && contact.value === username && mode.value === 'profile'
  peerProfileLoading.value = true
  try {
    const result = await loadFriendProfile(username)
    if (!active()) return
    if (result.username !== username) throw new Error('unexpected profile account')
    peerProfile.value = result
    if (result.avatar) {
      try {
        const bytes = await downloadChatAttachment(result.avatar.id)
        if (!active()) return
        const url = await writePrivateTempFile(result.avatar.filename, bytes)
        if (!active()) { releaseTemporaryMedia(url); return }
        peerAvatar.value = url
      } catch { /* Profile fields remain usable if the avatar cannot be loaded. */ }
    }
  } catch (error) {
    if (active()) peerProfileError.value = socialErrorText(error)
  } finally {
    if (generation === peerProfileGeneration) peerProfileLoading.value = false
  }
}
onHide(clearPeerProfile)
onUnload(clearPeerProfile)
async function refreshLive() {
  const account = currentAccount()
  authenticated.value = !!account
  if (!socialConfigured || !authenticated.value) {
    onlineFriends.value = []; incoming.value = []; outgoing.value = []
    return
  }
  loading.value = true
  try {
    const [friendList, requests] = await Promise.all([loadFriends(), loadFriendRequests()])
    if (currentAccount() !== account) return
    onlineFriends.value = friendList
    if (mode.value === 'settings' || mode.value === 'profile') {
      remark.value = friendList.find(friend => friend.username === contact.value)?.remark || ''
    }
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
const settingsKey = () => 'globalchat.demo.contact.' + (currentAccount() || 'preview') + '.' + contact.value
const shownRows = computed<Row[]>(() => {
  let source: Row[] = mode.value === 'blocked'
    ? blocked.value.map(name => rows.blocked?.find(row => row[0] === name) ?? [name,'已屏蔽 · 今天'])
    : rows[mode.value] ?? []
  if (socialConfigured) {
    if (mode.value === 'list') source = [
      ['新的朋友', incoming.value.length + ' 条待处理申请', 'requests'],
      ['群聊', '我的真实群组', 'groups'],
      ['标签', '联系人标签', 'tags'],
      ...onlineFriends.value.map(friend => [friend.username, (friend.remark ? friend.remark + ' · ' : '') + 'GlobalChat ID：' + friend.username, 'profile'] as Row),
    ]
    if (mode.value === 'settings') {
      source = selectedFriend.value ? [
        ...(rows.settings ?? []).filter(row => row[2] !== 'block'),
        ...(blockedReady.value ? [[blocked.value.includes(contact.value) ? '解除黑名单' : '加入黑名单',blocked.value.includes(contact.value) ? '恢复双方直接通信权限' : '限制双方新私聊消息及呼叫','block','verified'] as Row] : []),
        ['删除好友','解除双方好友关系','delete','user'],
      ] : []
    }
    if (mode.value === 'blocked') source = blockedReady.value ? blocked.value.map(name => [name,'已加入黑名单 · 点击解除','unblock','verified'] as Row) : []
    if (mode.value === 'requests') source = [
      ...incoming.value.map(item => [item.username, item.message || '请求添加好友', 'profile'] as Row),
      ...outgoing.value.map(item => [item.username, '申请已发送 · 等待回复', 'profile'] as Row),
    ]
  }
  const matches = source.filter(row => row.slice(0,2).join(' ').toLowerCase().includes(query.value.trim().toLowerCase()))
  return filtered.value ? matches.slice().reverse() : matches
})
onLoad(options => {
  if (options?.mode && Object.prototype.hasOwnProperty.call(titles,options.mode)) mode.value = options.mode as Mode
  if (options?.contact) contact.value = options.contact
})
onShow(() => {
  void refreshLive()
  void refreshPeerProfile()
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
  const saved = uni.getStorageSync(settingsKey()) || {}
  remark.value = socialConfigured ? '' : saved.remark || ''
  label.value = saved.label || ''
  muted.value = !!saved.muted
  starred.value = !!saved.starred
  if (socialConfigured) {
    void refreshBlocks()
  } else {
    const stored = uni.getStorageSync('globalchat.demo.blocked')
    blocked.value = Array.isArray(stored) ? stored : ['Alice Chen','测试账号 2026']
  }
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
  if (socialConfigured && blocked.value.includes(contact.value)) return toast('请先解除黑名单')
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
  uni.setStorageSync(settingsKey(), {remark:socialConfigured ? '' : remark.value,label:label.value,muted:muted.value,starred:starred.value})
}
function changeBlock(name: string, block: boolean) {
  const account = currentAccount()
  if (friendMutationBusy.value || blockLoading.value) return
  if (socialConfigured && (!account || !blockedReady.value)) return toast('请先读取真实黑名单')
  uni.showModal({
    title: block ? '加入黑名单' : '解除黑名单',
    content: block ? '加入后双方不能发送新的私聊消息、发起呼叫或好友申请，历史记录保留。' : '解除后恢复本方限制；若对方仍屏蔽你，通信仍受限。',
    confirmText: block ? '加入' : '解除',
    success: async ({confirm}) => {
      if (!confirm || friendMutationBusy.value || currentAccount() !== account) return
      if (socialConfigured) {
        friendMutationBusy.value = true
        try {
          if (block) await blockContact(name)
          else await unblockContact(name)
          if (currentAccount() !== account) return
          await refreshBlocks()
          if (currentAccount() !== account) return
          if (!blockedReady.value) return toast('操作已提交，请重试读取名单')
          if (blocked.value.includes(name) !== block) return toast('名单状态已变化，请重试')
          toast(block ? '已加入黑名单' : '已解除黑名单')
          if (block && mode.value !== 'blocked') go('blocked')
        } catch (error) { toast(socialErrorText(error)) }
        finally { friendMutationBusy.value = false }
        return
      }
      blocked.value = block ? [...new Set([...blocked.value,name])] : blocked.value.filter(item => item !== name)
      uni.setStorageSync('globalchat.demo.blocked',blocked.value)
      if (block) go('blocked')
    },
  })
}
function edit(title: string, field: 'remark'|'tag') {
  if (friendMutationBusy.value) return
  const account = currentAccount(), peer = contact.value
  if (socialConfigured && field === 'remark' && (!account || !selectedFriend.value)) return toast('请先添加好友')
  uni.showModal({title, editable:true, content:field === 'remark' ? remark.value : label.value, placeholderText:'请输入', success:async ({confirm,content})=>{
    if (!confirm || currentAccount() !== account || contact.value !== peer || friendMutationBusy.value) return
    const value = content?.trim() || ''
    if (field === 'remark' && socialConfigured) {
      friendMutationBusy.value = true
      try {
        const result = await saveFriendRemark(peer,value)
        if (currentAccount() !== account || contact.value !== peer) return
        remark.value = result.remark
        onlineFriends.value = onlineFriends.value.map(friend => friend.username === peer ? {...friend,remark:result.remark} : friend)
        toast('备注已保存')
      } catch (error) { toast(socialErrorText(error)) }
      finally { friendMutationBusy.value = false }
      return
    }
    if (field === 'remark') remark.value = value
    else label.value = value
    persist()
  }})
}
function confirmDeleteFriend() {
  const account = currentAccount(), peer = contact.value
  if (!socialConfigured || !account || !selectedFriend.value || friendMutationBusy.value) return
  uni.showModal({title:'删除好友', content:'将解除双方好友关系，历史消息不会由此删除。确定删除？', confirmText:'删除', confirmColor:'#b42318', success:async ({confirm})=>{
    if (!confirm || currentAccount() !== account || contact.value !== peer || friendMutationBusy.value) return
    friendMutationBusy.value = true
    try {
      await deleteFriend(peer)
      if (currentAccount() !== account || contact.value !== peer) return
      onlineFriends.value = onlineFriends.value.filter(friend => friend.username !== peer)
      clearPeerProfile()
      uni.removeStorageSync(settingsKey())
      toast('已删除好友')
      uni.reLaunch({url:'/pages/chat-contacts?mode=list'})
    } catch (error) { toast(socialErrorText(error)) }
    finally { friendMutationBusy.value = false }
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
  if (action === 'delete') return confirmDeleteFriend()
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
  <view class="groups contacts">
    <PhoneStatus />
    <view class="group-header">
      <button aria-label="返回" @click="back"><DesignIcon class="back" name="chevron" color="#243955" /></button>
      <text>{{ titles[mode] }}</text>
      <button v-if="['list','requests','add','blocked'].includes(mode)" class="search-action" aria-label="搜索通讯录" @click="searching = !searching"><DesignIcon name="search" color="#243955" /></button>
      <button class="more" aria-label="通讯录操作" @click="more"><DesignIcon name="more" color="#243955" /></button>
    </view>
    <scroll-view class="group-body" :class="'contacts-' + mode" scroll-y>
      <view v-if="socialConfigured && (mode === 'blocked' || mode === 'settings') && (blockLoading || blockError)" class="group-section"><text class="hint">{{ blockLoading ? '正在读取黑名单…' : blockError }}</text><button v-if="blockError && !blockLoading" @click="refreshBlocks">重试</button></view>
      <template v-if="mode === 'profile'">
        <view class="contact-card forest-profile-card">
          <image v-if="peerAvatar" class="peer-avatar" :src="peerAvatar" mode="aspectFill" />
          <ChatAvatar v-else :label="(peerProfile?.display_name || contact).slice(0,1)" color="#275b4d" :size="56" />
          <view class="contact-identity"><text class="peer-display-name">{{ selectedFriend?.remark || peerProfile?.display_name || contact }}</text><text class="hint">GlobalChat ID：{{ socialConfigured ? contact : contact === '张婷' ? 'ting_zhang' : contact }}</text><text v-if="!socialConfigured" class="contact-chip">同事 · 设计组</text></view>
          <button aria-label="好友设置" @click="go('settings')"><DesignIcon name="more" color="#243955" /></button>
        </view>
        <text class="profile-title title">个人资料</text>
        
        <template v-if="socialConfigured">
          <view v-if="!authenticated" class="group-row"><text class="hint">请先登录真实账号</text></view>
          <view v-else-if="peerProfileLoading && !peerProfile" class="group-row"><text class="hint">正在读取好友资料…</text></view>
          <view v-else-if="peerProfileError" class="group-row"><text class="hint">{{ peerProfileError }}</text><button @click="refreshPeerProfile">重试</button></view>
          <template v-else-if="peerProfile">
            <view class="group-row"><view class="tile"><DesignIcon name="user" :color="blue" /></view><view class="row-content"><text class="title">地区</text><text class="hint peer-region">{{ peerProfile.region || '未填写' }}</text></view></view>
            <view class="group-row"><view class="tile"><DesignIcon name="user" :color="blue" /></view><view class="row-content"><text class="title">个人签名</text><text class="hint peer-bio">{{ peerProfile.bio || '未填写' }}</text></view></view>
          </template>
        </template>
        <template v-else>
        <button v-for="[key,value] in [['地区','中国 · 上海'],['个人签名','把复杂的问题变简单'],['共同群聊','产品研发群、项目协作群']]" :key="key" class="group-row" @click="key === '共同群聊' ? navigate('/pages/chat-groups?mode=list') : toast(value)"><view class="tile"><DesignIcon name="user" :color="blue" /></view><view class="row-content"><text class="title">{{ key }}</text><text class="hint">{{ value }}</text></view><DesignIcon name="chevron" color="#8a9bb2" /></button>
        </template>
        <view v-if="!socialConfigured || (authenticated && peerProfile)" class="profile-actions forest-profile-actions"><button class="primary" @click="navigate('/pages/chat-single?contact='+encodeURIComponent(contact))">{{ blocked.includes(contact) ? '聊天记录' : '发消息' }}</button><button class="primary soft" :disabled="blocked.includes(contact)" @click="startAvCall">{{ blocked.includes(contact) ? '已限制通话' : '音视频通话' }}</button></view>
      </template>
      <template v-else-if="mode === 'application'">
        <view class="group-section"><view><text class="title">详细资料</text><text class="hint">{{ socialConfigured ? '申请将发往真实服务端' : '请先配置真实 Rust 服务端' }}</text></view></view>
        <view class="fields"><label><text>申请留言</text><input v-model="message" placeholder="你好，我是 GlobalChat 用户" maxlength="80" /></label><label><text>好友备注</text><input v-model="remark" placeholder="可选" maxlength="30" /></label><label><text>分组</text><input v-model="label" placeholder="默认分组" maxlength="30" /></label></view>
        <button class="primary save" :disabled="loading || !authenticated && socialConfigured" @click="saveApplication">发送好友申请</button>
      </template>
      <template v-else>
        <view v-if="socialConfigured && !authenticated" class="group-section">
          <text class="hint">未登录真实账号，请先在账号页面登录后使用好友功能。</text>
          <button @click="navigate('/pages/account-access?screen=3')">前往登录</button>
        </view>
        <view v-if="mode === 'list' || searching" class="search-field"><DesignIcon name="search" color="#8a9bb2" /><input v-model="query" :focus="searching" placeholder="搜索姓名、备注或 GlobalChat ID" placeholder-style="color:#8a9bb2" /></view>
        <view class="group-section"><view><text class="title">{{ mode === 'list' ? '常用联系人' : mode === 'settings' ? '偏好与安全控制' : '最近' }}</text><text class="hint">{{ mode === 'list' ? '按最近互动排序' : mode === 'settings' ? '开关与参数均为设计预览' : (socialConfigured ? (mode === 'blocked' ? '服务端黑名单 · 点击解除' : '真实账号数据') : '本地模拟列表') }}</text></view><button v-if="mode === 'requests' || mode === 'add' || mode === 'blocked'" @click="filtered = !filtered">{{ filtered ? '恢复排序' : '筛选' }}</button></view>
        <template v-if="mode === 'requests' && authenticated">
          <view v-for="request in incoming" :key="request.id" class="group-row request-card">
            <ChatAvatar :label="request.username[0]" color="#275b4d" :size="42" />
            <view class="row-content"><text class="title">{{ request.username }}</text><text class="hint">{{ request.message || '请求添加好友' }}</text></view>
            <view class="request-actions"><button class="friend-review secondary" :disabled="loading" @click="answerRequest(request,'reject')">拒绝</button><button class="friend-review" :disabled="loading" @click="answerRequest(request,'accept')">同意</button></view>
          </view>
          <view v-for="request in outgoing" :key="request.id" class="group-row">
            <ChatAvatar :label="request.username[0]" color="#65b09b" :size="42" />
            <view class="row-content"><text class="title">{{ request.username }}</text><text class="hint">已发送申请，等待对方回复</text></view>
          </view>
        </template>
        <button v-if="mode !== 'requests' || !authenticated" v-for="(item,i) in shownRows" :key="item[0]" class="group-row" @click="activate(item)">
          <view v-if="item[3]" class="tile"><DesignIcon :name="item[3]" :color="blue" /></view>
          <ChatAvatar v-else :label="item[0][0]" :color="colors[i % colors.length]" :size="42" />
          <view class="row-content"><text class="title">{{ item[0] }}</text><text class="hint">{{ note(item) }}</text></view><DesignIcon name="chevron" color="#8a9bb2" />
        </button>
        <text v-if="!shownRows.length && !(mode === 'requests' && authenticated) || mode === 'requests' && authenticated && !incoming.length && !outgoing.length" class="hint">暂无匹配结果</text>
      </template>
    </scroll-view>
    <view v-if="mode === 'list'" class="group-tabs"><button v-for="(item,i) in (['smile','user','grid','phone','user'] as const)" :key="i" :class="{ current:i===1 }" @click="i !== 1 && uniTab(i)"><DesignIcon :name="item" :color="i===1 ? blue : '#8a9bb2'" /><text>{{ ['消息','通讯录','发现','通话','我'][i] }}</text></button></view>
    <PhoneStatus bottom />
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
.contacts-profile { background: #f4f4ee; }
.contact-card { display: flex; align-items: flex-start; gap: 12px; padding: 16px 12px; background:white; border-radius:12px; align-items:center; }
.contact-card button { margin-left: auto; }
.peer-avatar { width:56px; height:56px; border-radius:50%; flex:none; }
.peer-display-name,.peer-region,.peer-bio { overflow-wrap:anywhere; }
.contact-identity { flex: 1; min-width: 0; padding-top: 3px; font-size: 18px; font-weight: 600; }
.contact-identity .hint { font-weight: 400; overflow-wrap: anywhere; }
.contact-chip { display: inline-block; margin-top: 17px; border-radius: 22px; padding: 5px 18px; background: #e3eee7; color: #275b4d; font-size: 11px; }
.profile-title { margin: 20px 0 10px; }
.contacts-profile .group-row { margin-bottom: 16px; }
.profile-actions { display: grid; gap: 10px; margin: 20px 0 0; }
.contacts-application .fields { padding-top: 8px; }
.contacts-application .group-section > view { transform: translate(1px,-1px); }
.contacts-application .group-section .hint { color: #95a4ba; }
</style>

<style scoped>
.friend-review { padding: 6px 10px; border-radius: 9px; color: white; background: #2563eb; font-size: 12px; flex: none; }
.friend-review.secondary { background: #e9eef7; color: #41516a; }
.friend-review[disabled] { opacity: .5; }
</style>
