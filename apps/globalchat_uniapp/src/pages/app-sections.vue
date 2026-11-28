<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import { rows, screenUrl, sections, stateInfo, type Row } from '../screen-data'
import {
  socialConfigured, currentAccount, socialErrorText, loadMyProfile, saveMyProfile, logoutAccount,
  uploadChatAttachment, attachmentMediaUrl, listCallHistory,
  type AccountProfile, type CallRecord,
} from '../services/social-client'
import { liveCall } from '../services/webrtc-call'
import {
  pickedBrowserAttachment, readPickedBytes,
  releaseTemporaryMedia, type PickedAttachment,
} from '../services/media-device'

const screen = ref(40)
const caller = ref('张婷')
onLoad(options => {
  const requested = Number(options?.screen)
  if (sections[requested]) screen.value = requested
  if (requested === 40) uni.redirectTo({ url: '/pages/moments' })
  if (typeof options?.contact === 'string' && options.contact.trim()) caller.value = options.contact.trim()
})
const blue = '#1975fa'
const ink = '#15253e'
const muted = '#8195ad'
const colors = ['#589cdf', '#67b3a1', '#f1aa99', '#959fd0', '#ffc477', '#378df3']
const people = ['张婷', '王浩', 'Emily', '李明', '王磊', '你']
const tabs = [['消息', 'smile', 8], ['通讯录', 'user', 33], ['朋友圈', 'camera', 40], ['通话', 'phone', 45], ['我', 'user', 53]] as const
const settings = [59, 60, 61, 62, 63, 64]
const moreItems: Partial<Record<number, number[]>> = { 40: [42, 65], 45: [46, 48, 49, 52], 53: [54, 65], 58: settings, 60: [39, 72, 73], 65: [67, 68] }
const linkedRoutes: Record<number, string> = {
  8: '/pages/chat-home', 40: '/pages/moments', 31: '/pages/chat-groups?mode=invite',
  32: '/pages/chat-groups?mode=manage', 33: '/pages/chat-contacts?mode=list',
  34: '/pages/chat-contacts?mode=requests', 35: '/pages/chat-contacts?mode=add',
  39: '/pages/chat-contacts?mode=blocked',
}
const actions = [['静音', 'mic', 73], ['摄像头', 'video', 72], ['免提', 'phone', 0]] as const
const callCopy = ['正在等待接听…', '邀请你进行语音通话', '通话中 12:36', '正在连接视频…', '高清视频 · 12:36']
const modeLabels = ['跟随系统', '浅色模式', '深色模式']
const modeDescriptions = ['根据设备外观自动切换', '明亮清晰的蓝白风格', '适用于低光的深色背景']
const accentColors = [blue, '#29a2b7', '#7357f6', '#ff9c43', '#1dbf88']
const languages = [['简体中文', '跟随当前系统默认语言'], ['English', 'English user interface'], ['繁體中文', '計劃支援']]
const storage = [['图片与视频', '725 MB', blue], ['语音与文件', '364 MB', '#4eb3bd'], ['其他缓存', '191 MB', '#ffb765']]
const profile = reactive({ name: '', bio: '', region: '', avatar: '' })
const realProfile = ref<AccountProfile | null>(null)
const meAccount = ref('')
const profileLoading = ref(false)
const profileSaving = ref(false)
const pendingAvatar = ref<PickedAttachment | null>(null)
const clearAvatar = ref(false)
let serverAvatarId = ''

function releaseProfileAvatar() {
  serverAvatarId = ''
  profile.avatar = ''
}
function resetAccountProfile() {
  realProfile.value = null
  clearAvatar.value = false
  profile.name = ''
  profile.bio = ''
  profile.region = ''
  releaseProfileAvatar()
  discardPendingAvatar()
}
async function refreshProfile() {
  if (screen.value !== 53 && screen.value !== 54 && screen.value !== 55) return
  const account = socialConfigured ? currentAccount() : ''
  if (meAccount.value !== account) {
    resetAccountProfile()
  }
  meAccount.value = account
  if (!account || profileLoading.value) return
  profileLoading.value = true
  try {
    const result = await loadMyProfile()
    if (currentAccount() !== account) return
    realProfile.value = result
    if (screen.value !== 54 || !pendingAvatar.value) {
      profile.name = result.display_name
      profile.bio = result.bio
      profile.region = result.region
    }
    if (result.avatar) {
      serverAvatarId = result.avatar.id
      if (!pendingAvatar.value) profile.avatar = attachmentMediaUrl(result.avatar)
    } else if (!pendingAvatar.value) {
      releaseProfileAvatar()
    }
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
  } finally { profileLoading.value = false }
}
onShow(() => {
  void refreshProfile()
  void refreshCallHistory()
  if (screen.value === 54) void nextTick(installAvatarPicker)
})
onMounted(() => { if (screen.value === 54) void nextTick(installAvatarPicker) })
onUnload(() => { releaseProfileAvatar(); discardPendingAvatar() })
const savedAppearance = uni.getStorageSync('globalchat.demo.appearance')
const appearance = ref(typeof savedAppearance === 'number' ? savedAppearance : 1)
const accent = ref(uni.getStorageSync('globalchat.demo.accent') || blue)
const language = ref(uni.getStorageSync('globalchat.demo.language') || 0)
const preferences = reactive<Record<string, boolean>>(uni.getStorageSync('globalchat.demo.preferences') || {})
const callControls = reactive<Record<string, boolean>>({})
const query = ref('')
const searchOpen = ref(false)
const filter = ref(0)
const reportKind = ref('')
const reportText = ref('')
const attachments = ref<string[]>([])
const cacheCleared = ref(false)
const liveCalls = ref<CallRecord[]>([])
const callsLoading = ref(false)
const call = computed(() => screen.value >= 46 && screen.value <= 51)
const state = computed(() => stateInfo[screen.value])
const title = computed(() => sections[screen.value])

type CallRow = {
  id: string
  peer: string
  detail: string
  color: number
  time: string
  media: 'voice' | 'video'
  state: string
}

function callStateLabel(call: CallRecord, me: string): string {
  const media = call.media === 'video' ? '视频' : '语音'
  if (call.state === 'missed') return '未接来电 · ' + media
  if (call.state === 'rejected') return call.callee === me ? '已拒绝 · ' + media : '对方已拒绝 · ' + media
  if (call.state === 'cancelled') return call.caller === me ? '已取消 · ' + media : '对方已取消 · ' + media
  if (call.state === 'ended') return media + '通话 · 已结束'
  if (call.state === 'accepted') return media + '通话 · 进行中'
  if (call.state === 'ringing') return call.caller === me ? media + '呼叫中' : '来电响铃中'
  return media + '通话 · ' + call.state
}
function formatCallTime(ms: number): string {
  if (!ms) return ''
  const date = new Date(ms)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}
const liveCallRows = computed<CallRow[]>(() => {
  const me = currentAccount()
  if (!me) return []
  return liveCalls.value.map((item, index) => {
    const peer = item.caller === me ? item.callee : item.caller
    return {
      id: item.id,
      peer,
      detail: callStateLabel(item, me),
      color: index % colors.length,
      time: formatCallTime(item.created_at_ms || item.ring_until_ms),
      media: item.media,
      state: item.state,
    }
  })
})
const filteredCallRows = computed(() => {
  const term = query.value.trim().toLowerCase()
  return liveCallRows.value.filter(row => {
    const matches = !term || (row.peer + row.detail).toLowerCase().includes(term)
    if (!matches) return false
    if (!filter.value) return true
    if (filter.value === 1) return row.detail.includes('未接')
    if (filter.value === 2) return row.media === 'voice'
    return row.media === 'video'
  })
})
const list = computed(() => (rows[screen.value] ?? []).filter(item => {
  const matches = item[0].toLowerCase().includes(query.value.trim().toLowerCase())
  if (screen.value !== 45 || !filter.value) return matches
  return matches && item[1].includes(['未接', '语音', '视频'][filter.value - 1])
}))
const security = computed(() => [56, 58, 59, 60].includes(screen.value))
const nav = computed(() => [45, 53, 58].includes(screen.value))
const listSearch = computed(() => [40, 43, 44, 45, 52, 57, 65, 67].includes(screen.value))

async function refreshCallHistory() {
  if (screen.value !== 45) return
  if (!socialConfigured || !currentAccount()) {
    liveCalls.value = []
    return
  }
  callsLoading.value = true
  try {
    liveCalls.value = await listCallHistory()
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
  } finally {
    callsLoading.value = false
  }
}

async function openCallRow(row: CallRow) {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  try {
    await liveCall.prepareMedia(row.media)
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
    return
  }
  uni.navigateTo({
    url: '/pages/call-live?role=out&media=' + row.media
      + '&peer=' + encodeURIComponent(row.peer),
  })
}

function navigate(target: number, replace = false) {
  const url = linkedRoutes[target] ?? (screenUrl(target) + (target === 48 ? '&contact=' + encodeURIComponent(caller.value) : ''))
  if (replace) uni.redirectTo({ url })
  else uni.navigateTo({ url })
}
function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({ url: '/pages/chat-home' })
}
function tabTo(target: number) {
  if (target === screen.value || (screen.value === 58 && target === 53)) return
  if (target === 8) uni.reLaunch({ url: linkedRoutes[8] })
  else navigate(target, true)
}
function more() {
  const targets = [...(moreItems[screen.value] ?? [])]
  if (screen.value !== 65 && !targets.includes(65)) targets.push(65)
  if (screen.value === 53) targets.push(2, 1)
  uni.showActionSheet({ itemList: targets.map(n => sections[n] ?? (n === 1 ? '启动与品牌页' : '登录与注册')), success: ({ tapIndex }) => navigate(targets[tapIndex]) })
}
function rowAction([label, detail, , target]: Row) {
  if (target === 'toggle') {
    preferences[label] = !(preferences[label] ?? true)
    uni.setStorageSync('globalchat.demo.preferences', { ...preferences })
  } else if (target) navigate(target)
  else uni.showModal({ title: label, content: detail, showCancel: false })
}
function cycleFilter() {
  if (screen.value === 45) filter.value = (filter.value + 1) % 4
  else searchOpen.value = !searchOpen.value
}
let draftAvatarUrl = ''
function discardPendingAvatar() {
  if (draftAvatarUrl) releaseTemporaryMedia(draftAvatarUrl)
  draftAvatarUrl = ''
  pendingAvatar.value = null
}
function selectedAvatar(picked: PickedAttachment, preview: string) {
  discardPendingAvatar()
  pendingAvatar.value = picked
  clearAvatar.value = false
  draftAvatarUrl = preview
  profile.avatar = preview
}
async function handleBrowserAvatar(file: File) {
  try {
    const picked = await pickedBrowserAttachment('album', file)
    selectedAvatar(picked, URL.createObjectURL(file))
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
  }
}
function installAvatarPicker() {
  // #ifdef H5
  const tiles = document.querySelectorAll<HTMLElement>('.avatar-edit, .avatar-change')
  for (const tile of Array.from(tiles)) {
    if (tile.querySelector('input[type="file"]')) continue
    tile.style.position = 'relative'
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = 'image/png,image/jpeg,image/gif,image/webp'
    picker.setAttribute('aria-label', '选择个人头像')
    picker.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0.001;cursor:pointer;z-index:5'
    picker.addEventListener('click', e => e.stopPropagation())
    picker.addEventListener('change', () => {
      const file = picker.files?.[0]
      if (file) void handleBrowserAvatar(file)
      picker.value = ''
    })
    tile.appendChild(picker)
  }
  // #endif
}
function pickAvatar() {
  if (!socialConfigured || !meAccount.value) return openProfileLogin()
  // H5: a genuine native input sits over this button. Never use hidden input.click().
  // #ifndef H5
  uni.chooseImage({
    count: 1,
    sourceType: ['album', 'camera'],
    success: result => {
      void (async () => {
        const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : [result.tempFilePaths]
        const path = paths[0]
        if (!path) return
        const entries = Array.isArray(result.tempFiles) ? result.tempFiles : [result.tempFiles]
        const candidate = entries[0] as { name?: string; type?: string; file?: File } | undefined
        const filename = candidate?.name || path.split(/[/?]/).pop() || 'avatar.jpg'
        const extension = filename.split('.').pop()?.toLowerCase()
        const contentType = candidate?.type || (extension === 'png' ? 'image/png'
          : extension === 'gif' ? 'image/gif' : extension === 'webp' ? 'image/webp' : 'image/jpeg')
        try {
          const bytes = await readPickedBytes(path, candidate)
          if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024) {
            return uni.showToast({ title: '头像最大 5 MB', icon: 'none' })
          }
          selectedAvatar({ kind:'image',filename,contentType,bytes }, path)
        } catch (error) { uni.showToast({ title: socialErrorText(error), icon:'none' }) }
      })()
    },
  })
  // #endif
}
function removeAvatar() {
  discardPendingAvatar()
  clearAvatar.value = true
  profile.avatar = ''
}
function openProfileLogin() {
  uni.navigateTo({ url: '/pages/account-access?screen=3' })
}
async function saveProfile() {
  if (!socialConfigured || !meAccount.value) return openProfileLogin()
  if (profileSaving.value) return
  profileSaving.value = true
  try {
    let avatarId: string | undefined
    if (pendingAvatar.value) {
      const photo = pendingAvatar.value
      const saved = await uploadChatAttachment('image', photo.filename, photo.contentType, photo.bytes)
      avatarId = saved.id
    }
    realProfile.value = await saveMyProfile(profile.name, profile.bio, profile.region, avatarId, clearAvatar.value)
    discardPendingAvatar()
    clearAvatar.value = false
    uni.showToast({ title: '资料已保存到服务器', icon: 'success' })
    back()
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
  } finally { profileSaving.value = false }
}
function openMyMoments() {
  if (!meAccount.value) return openProfileLogin()
  uni.navigateTo({ url: '/pages/moments?mine=1' })
}
function openMyGroups() {
  uni.navigateTo({ url: '/pages/chat-groups?mode=list' })
}
function logoutProfile() {
  if (!meAccount.value) return openProfileLogin()
  uni.showModal({
    title: '退出登录',
    content: '退出当前账号后，需要重新登录才能访问好友消息和朋友圈。',
    success: ({ confirm }) => {
      if (!confirm) return
      void (async () => {
        try { await logoutAccount() }
        catch { uni.showToast({ title: '无法联系服务器，已退出本机账号', icon: 'none' }) }
        finally {
          meAccount.value = ''
          resetAccountProfile()
          uni.reLaunch({ url: '/pages/chat-home' })
        }
      })()
    },
  })
}
function saveQr() {
  // #ifdef H5
  const link = document.createElement('a')
  link.href = './static/profile-qr.svg'
  link.download = 'GlobalChat-个人名片.svg'
  link.click()
  // #endif
  // #ifndef H5
  uni.setClipboardData({ data: 'globalchat_2026' })
  // #endif
}
function scanCamera() {
  // #ifdef APP-PLUS
  uni.scanCode({ onlyFromCamera: true, success: ({ result }) => toast(result), fail: () => toast('扫描未完成') })
  // #endif
  // #ifdef H5
  navigate(72)
  // #endif
}
function scanAlbum() {
  uni.chooseImage({ count: 1, sourceType: ['album'], success: () => toast('已选择图片') })
}
function toast(title: string) { uni.showToast({ title, icon: 'none' }) }
function updatePreference(kind: 'appearance' | 'accent' | 'language', value: string | number) {
  uni.setStorageSync('globalchat.demo.' + kind, value)
  if (kind === 'appearance') {
    appearance.value = Number(value)
    const systemDark = uni.getSystemInfoSync().theme === 'dark'
    uni.setStorageSync('globalchat.theme', value === 2 || (value === 0 && systemDark) ? 'dark' : 'light')
  } else if (kind === 'accent') accent.value = String(value)
  else {
    language.value = Number(value)
    if (value !== 2) uni.setStorageSync('globalchat.locale', value === 1 ? 'en-US' : 'zh-CN')
  }
}
const reportKinds = ['聊天与账号', '内容举报', '其他问题']
function selectReportKind() {
  uni.showActionSheet({ itemList: reportKinds, success: ({ tapIndex }) => { reportKind.value = reportKinds[tapIndex] } })
}
function selectAttachments() {
  uni.chooseImage({ count: 6, success: ({ tempFilePaths }) => { attachments.value = Array.isArray(tempFilePaths) ? tempFilePaths : [tempFilePaths] } })
}
function report() {
  if (!reportKind.value || !reportText.value.trim()) {
    toast('请选择问题类型并填写问题描述')
    return
  }
  uni.setStorageSync('globalchat.demo.report', { type: reportKind.value, description: reportText.value, attachments: attachments.value })
  toast('反馈已在本地保存')
}
function stateAction() {
  const target = screen.value
  if (target === 69) navigate(70, true)
  else if (target === 70) uni.getNetworkType({
    success: ({ networkType }) => networkType === 'none' ? navigate(69, true) : tabTo(8),
    fail: () => navigate(69, true),
  })
  else if (target === 71) navigate(35)
  else {
    // #ifdef H5
    const media = typeof navigator !== 'undefined' && navigator.mediaDevices
    if (media) {
      media.getUserMedia({ video: target === 72, audio: target === 73 })
        .then(stream => { stream.getTracks().forEach(track => track.stop()); back() })
        .catch(() => toast('请在浏览器设置中检查权限'))
      return
    }
    // #endif
    if (target === 72) uni.chooseImage({ count: 1, sourceType: ['camera'], success: back })
    else toast('请在系统设置中允许麦克风权限')
  }
}
function callAction(label: string, permission: number) {
  callControls[label] = !callControls[label]
  if (permission === 72 && callControls[label]) navigate(permission)
}
</script>

<template>
  <view class="screen section" :class="['screen-' + screen, { light: state, call, scanner: screen === 41 }]">
    <PhoneStatus />
    <view class="top">
      <button role="button" class="icon-button back" aria-label="返回" @click="back"><DesignIcon name="chevron" :color="call ? '#dce8fa' : ink" /></button>
      <text>{{ call ? 'GlobalChat 通话' : title }}</text><view class="spacer" />
      <button role="button" v-if="listSearch" class="icon-button" aria-label="搜索" @click="searchOpen = !searchOpen"><DesignIcon name="search" :color="ink" /></button>
      <button role="button" v-if="!call" class="icon-button" aria-label="更多" @click="more"><DesignIcon name="more" :color="ink" /></button>
    </view>

    <view v-if="call" class="body call-body">
      <view v-if="screen === 51" class="call-grid">
        <view v-for="(person, i) in people" :key="person" class="caller">
          <ChatAvatar :label="person[0]" :color="colors[i]" :size="58" /><text>{{ person }}</text><view class="online" />
        </view>
      </view>
      <view v-else-if="screen >= 49" class="video-frame">
        <view class="video-avatar">👩🏻</view><text class="caller-name">{{ caller }}</text><text class="muted">{{ callCopy[screen - 46] }}</text>
        <view class="self-view"><text>👨🏻</text><text class="muted">我</text></view>
      </view>
      <view v-else class="voice-frame">
        <view class="voice-ring"><ChatAvatar :label="caller.slice(-1)" color="#d5949c" :size="115" /></view>
        <text class="caller-name">{{ caller }}</text><text class="muted">{{ callCopy[screen - 46] }}</text>
        <view v-if="screen === 48" class="wave" aria-hidden="true"><view v-for="i in 25" :key="i" :style="{ height: (8 + (i * 17) % 36) + 'px' }" /></view>
      </view>
      <view class="call-controls">
        <text v-if="screen === 51" class="muted">产品研发群 · 6 人正在通话</text>
        <view class="call-actions">
          <button role="button" v-for="([label, icon, permission]) in actions" :key="label" :aria-pressed="!!callControls[label]" @click="callAction(label, permission)">
            <view :class="{ enabled: callControls[label] }"><DesignIcon :name="icon" color="#dce8fa" /></view><text>{{ label }}</text>
          </button>
        </view>
        <view class="hangup">
          <button role="button" v-if="screen === 47" class="accept" aria-label="接听" @click="navigate(48, true)"><DesignIcon name="phone" color="#fff" /></button>
          <button role="button" class="end" aria-label="挂断" @click="navigate(45, true)"><DesignIcon name="phone" color="#fff" /></button>
        </view>
      </view>
    </view>

    <view v-else-if="state" class="body state-body">
      <view class="state-copy">
        <view class="state-bubble" :style="{ background: state[3] }"><DesignIcon :name="state[0]" :color="blue" /></view>
        <text class="state-title">{{ title }}</text><text class="muted">{{ state[1] }}</text>
      </view>
      <view class="state-actions"><button role="button" class="primary" @click="stateAction"><text>{{ state[2] }}</text></button><button role="button" class="muted" @click="back">稍后再说</button></view>
    </view>

    <view v-else-if="screen === 41" class="body scanner-body">
      <text>将二维码放入框内，即可自动扫描</text>
      <view class="scan-frame" role="button" aria-label="开启相机扫描" @click="scanCamera"><view v-for="i in 4" :key="i" class="scan-corner" /><view class="scan-line" /></view>
      <button role="button" class="album" @click="scanAlbum"><view><DesignIcon name="image" color="#dae5f6" /></view><text>从相册选择</text></button>
    </view>

    <view v-else-if="screen === 42 || screen === 55" class="body qr-body">
      <view class="qr-card">
        <ChatAvatar label="我" color="#6a9cd7" :size="78" />
        <text class="qr-name">{{ profile.name }}</text><text class="muted">@globalchat_2026</text>
        <image class="qr" src="/static/profile-qr.svg" mode="aspectFit" alt="个人名片二维码示意" />
        <text class="muted qr-hint">扫一扫，添加我为好友</text>
      </view>
      <button role="button" class="secondary" @click="saveQr">保存二维码</button>
    </view>

    <view v-else-if="screen === 54" class="body edit-body">
      <template v-if="socialConfigured && meAccount">
        <button role="button" class="avatar-edit" aria-label="更换头像" @click="pickAvatar">
          <image v-if="profile.avatar" :src="profile.avatar" mode="aspectFill" />
          <ChatAvatar v-else :label="(profile.name || meAccount)[0]" color="#6e9fda" :size="64" />
          <text class="link">点击更换头像</text>
        </button>
        <view class="edit-fields">
          <view><text>头像</text><button role="button" class="edit-input avatar-change" @click="pickAvatar">从相册选择照片</button></view>
          <view v-if="profile.avatar || realProfile?.avatar"><text>移除头像</text>
            <button role="button" class="edit-input" @click="removeAvatar">使用默认头像</button></view>
          <label><text>昵称</text><input aria-label="昵称" class="edit-input" v-model="profile.name" maxlength="32" /></label>
          <label><text>个人签名</text><input aria-label="个人签名" class="edit-input" v-model="profile.bio" maxlength="80" /></label>
          <label><text>地区</text><input aria-label="地区" class="edit-input" v-model="profile.region" maxlength="32" /></label>
        </view>
        <button role="button" class="primary" :disabled="profileSaving" @click="saveProfile">
          {{ profileSaving ? '保存中…' : '保存到服务器' }}
        </button>
        <text class="muted">昵称、签名、地区与头像保存在自研 Rust/SQLite 服务器</text>
      </template>
      <view v-else class="profile-login-note">
        <text>{{ socialConfigured ? '请先登录真实账号，再编辑个人资料' : '当前未连接真实 Rust HTTPS 服务端' }}</text>
        <button v-if="socialConfigured" role="button" class="primary" @click="openProfileLogin">前往登录</button>
      </view>
    </view>

    <view v-else-if="screen === 61" class="body prefs">
      <view class="section-label"><text>显示模式</text><text class="muted">选择适合你的阅读体验</text></view>
      <button role="button" v-for="(mode, i) in modeLabels" :key="mode" class="choice theme-choice" @click="updatePreference('appearance', i)">
        <view class="theme-mini" :class="{ 'theme-mini-dark': i === 2 }"><view /><view /><view /></view>
        <view class="row-text"><text>{{ mode }}</text><text class="muted">{{ modeDescriptions[i] }}</text></view>
        <view class="radio" :class="{ selected: appearance === i }">{{ appearance === i ? '✓' : '' }}</view>
      </button>
      <text class="accent-label">主题色</text>
      <view class="swatches"><button role="button" v-for="color in accentColors" :key="color" :style="{ background: color }" :aria-label="color" :aria-pressed="accent === color" @click="updatePreference('accent', color)" /></view>
      <text class="muted">切换后界面立即生效，无需重新登录</text>
    </view>

    <view v-else-if="screen === 62" class="body prefs">
      <view class="section-label"><text>当前语言</text></view>
      <button role="button" v-for="([label, detail], i) in languages" :key="label" class="choice language" @click="updatePreference('language', i)">
        <view class="row-text"><text>{{ label }}</text><text class="muted">{{ detail }}</text></view>
        <DesignIcon v-if="language === i" name="check" :color="blue" />
      </button>
      <text class="muted prefs-note">语言切换不影响账号、消息记录和设备数据</text>
    </view>

    <view v-else-if="screen === 63" class="body storage-body">
      <view class="storage-card">
        <text class="muted">设备缓存占用</text><text>{{ cacheCleared ? '1.09' : '1.28' }} GB</text><view class="meter"><view :style="{ width: cacheCleared ? '53%' : '64%' }" /></view>
      </view>
      <view v-for="([label, amount, color], i) in storage" :key="label" class="storage-row">
        <view :style="{ background: color }" /><text>{{ label }}</text><text class="muted">{{ i === 2 && cacheCleared ? '0 MB' : amount }}</text>
      </view>
      <button role="button" class="secondary" @click="cacheCleared = true">清理临时缓存</button>
      <text class="muted">不会删除已保存到聊天中的重要消息</text>
    </view>

    <view v-else-if="screen === 66" class="body detail-body">
      <view class="notice-card">
        <text class="badge">官方通知</text><text class="notice-title">GlobalChat 服务升级通知</text><text class="muted">2026 年 11 月 23 日 09:58</text>
        <text class="notice-content">为了提供更稳定的通信体验，我们计划于今晚对部分服务进行例行升级。升级期间可能出现短暂重连提示，已发送消息会在网络恢复后继续同步。</text>
        <view class="notice-tip"><DesignIcon name="shield" :color="blue" /><text>温馨提示：本页仅为 UI 设计演示，不代表实际发布的系统公告。</text></view>
      </view>
      <button role="button" class="primary" @click="back">我已了解</button>
    </view>

    <view v-else-if="screen === 68" class="body report-body">
      <view class="section-label"><text>详细资料</text><text class="muted">数据均为模拟输入</text></view>
      <view class="report-field"><text>问题类型</text><button role="button" @click="selectReportKind">{{ reportKind || '请选择问题类型' }}</button></view>
      <label class="report-field"><text>问题描述</text><input v-model="reportText" placeholder="请详细描述遇到的问题" placeholder-style="color:#8195ad" maxlength="300" /></label>
      <view class="report-field"><text>截图凭证</text><button role="button" @click="selectAttachments">{{ attachments.length ? '已选择 ' + attachments.length + ' 张图片' : '最多上传 6 张图片' }}</button></view>
      <button role="button" class="primary" @click="report">提交反馈</button>
    </view>

    <view v-else class="body list-body" :class="{ 'profile-body': screen === 53 }">
      <view v-if="screen === 53" class="profile-header">
        <view class="profile-top">
          <button role="button" :aria-label="meAccount ? '编辑个人资料' : '登录账号'"
            @click="meAccount ? navigate(54) : openProfileLogin()">
            <image v-if="profile.avatar && meAccount" :src="profile.avatar" mode="aspectFill" />
            <ChatAvatar v-else :label="meAccount ? (profile.name || meAccount).slice(0,1) : '我'" color="#6e9fda" :size="74" />
          </button>
          <view class="row-text">
            <text>{{ meAccount ? (realProfile?.display_name || meAccount) : '尚未登录' }}</text>
            <text class="muted">ID · {{ meAccount || '请登录真实账号' }}</text>
            <text v-if="realProfile?.bio" class="muted">{{ realProfile.bio }}</text>
            <button role="button" class="badge" @click="meAccount ? navigate(54) : openProfileLogin()">
              {{ meAccount ? '编辑个人资料' : '登录账号' }}
            </button>
          </view>
          <button role="button" v-if="meAccount" class="icon-button" aria-label="我的个人名片" @click="navigate(55)">
            <DesignIcon name="qr" :color="blue" />
          </button>
        </view>
        <view v-if="meAccount" class="profile-stats">
          <button role="button" @click="navigate(33)"><text>{{ realProfile?.stats.friends ?? '—' }}</text><text class="muted">好友</text></button>
          <button role="button" @click="openMyGroups"><text>{{ realProfile?.stats.groups ?? '—' }}</text><text class="muted">群聊</text></button>
          <button role="button" @click="openMyMoments"><text>{{ realProfile?.stats.moments ?? '—' }}</text><text class="muted">朋友圈</text></button>
        </view>
        <view v-else class="profile-login-note">
          <text>{{ socialConfigured ? '登录后查看真实好友数、群聊和我的朋友圈' : '尚未配置真实 Rust HTTPS 账号服务端' }}</text>
        </view>
      </view>
      <view v-else-if="screen === 64" class="about-header">
        <view class="brand">•••</view><text>GlobalChat</text><text class="muted">版本 0.1.0 · 设计预览</text>
      </view>
      <view v-if="searchOpen || screen === 45" class="list-search">
        <DesignIcon name="search" :color="muted" /><input v-model="query" :placeholder="screen === 45 ? '搜索通话记录' : '搜索' " placeholder-style="color:#8195ad" />
      </view>
      <view v-if="screen !== 53 && screen !== 64" class="section-label">
        <view><text>{{ security ? '偏好与安全控制' : screen === 45 ? '近期通话' : '最近' }}</text>
          <text v-if="screen !== 45" class="muted">{{ security ? '开关与参数为设计预览' : '本地模拟列表' }}</text>
          <view v-else class="filters"><button role="button" v-for="(label, i) in ['全部', '未接', '语音', '视频']" :key="label" class="muted" :class="{ active: i === filter }" @click="filter = i">{{ label }}</button></view>
        </view>
        <button role="button" v-if="!security && screen !== 45" class="link" @click="cycleFilter">筛选</button>
      </view>
      <button role="button" v-if="screen === 53 && meAccount" class="list-row" aria-label="我的朋友圈" @click="openMyMoments">
        <view class="icon-tile"><DesignIcon name="camera" :color="blue" /></view>
        <view class="row-text"><text>我的朋友圈</text><text class="muted">查看和管理我发布的动态</text></view>
        <DesignIcon class="row-arrow" name="chevron" :color="muted" />
      </button>
      <template v-if="screen === 45 && socialConfigured">
        <view v-if="!currentAccount()" class="empty-note">
          <text class="muted">请先登录真实账号查看通话记录</text>
          <button role="button" class="link" @click="openProfileLogin">立即登录</button>
        </view>
        <view v-else-if="callsLoading" class="empty-note"><text class="muted">正在加载通话记录…</text></view>
        <view v-else-if="!filteredCallRows.length" class="empty-note"><text class="muted">暂无通话记录，可从私聊发起语音/视频</text></view>
        <button
          v-for="row in filteredCallRows"
          :key="row.id"
          role="button"
          class="list-row"
          :aria-label="row.peer + ' ' + row.detail"
          @click="openCallRow(row)"
        >
          <ChatAvatar :label="row.peer[0]" :color="colors[row.color]" :size="43" />
          <view class="row-text"><text>{{ row.peer }}</text><text class="muted">{{ row.detail }}</text></view>
          <text class="muted">{{ row.time }}</text>
        </button>
      </template>
      <button role="button" v-for="row in (screen === 45 && socialConfigured ? [] : list)" :key="row[0]" class="list-row" :aria-pressed="row[3] === 'toggle' ? preferences[row[0]] ?? true : undefined" @click="rowAction(row)">
        <ChatAvatar v-if="typeof row[2] === 'number'" :label="row[0][0]" :color="colors[row[2]]" :size="43" />
        <view v-else class="icon-tile"><DesignIcon :name="row[2]" :color="blue" /></view>
        <view class="row-text"><text>{{ row[0] }}</text><text class="muted">{{ row[1] }}</text></view>
        <text v-if="screen === 45" class="muted">09:42</text>
        <view v-else-if="row[3] === 'toggle'" class="toggle" :class="{ checked: preferences[row[0]] ?? true }"><view /></view>
        <DesignIcon v-else class="row-arrow" name="chevron" :color="muted" />
      </button>
      <button role="button" v-if="screen === 53 && meAccount" class="list-row"
        aria-label="退出当前登录账号" @click="logoutProfile">
        <view class="icon-tile"><DesignIcon name="lock" :color="blue" /></view>
        <view class="row-text"><text>退出登录</text><text class="muted">注销本机登录会话，不会删除服务器数据</text></view>
        <DesignIcon class="row-arrow" name="chevron" :color="muted" />
      </button>
      <text v-if="screen === 64" class="muted copyright">© GlobalChat · UI Concept</text>
    </view>
    <view v-if="nav" class="nav">
      <button role="button" v-for="([label, icon, target]) in tabs" :key="label" :class="{ current: target === screen || (screen === 58 && target === 53) }" @click="tabTo(target)">
        <DesignIcon :name="icon" color="currentColor" /><text>{{ label }}</text>
      </button>
    </view>
    <PhoneStatus bottom />
  </view>
</template>

<style scoped lang="scss">
@import './section-shell.scss';
@import './app-sections.scss';
</style>
