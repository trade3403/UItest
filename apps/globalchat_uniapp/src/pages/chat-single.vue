<script setup lang="ts">
import { screenUrl } from '../screen-data'
import { nextTick, ref } from 'vue'
import { onLoad, onShow, onHide, onUnload } from '@dcloudio/uni-app'
import ChatComposerPanel, { type ComposerPanel } from '../components/ChatComposerPanel.vue'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import { findGroup } from '../group-data'
import PhoneStatus from '../components/PhoneStatus.vue'
import {
  socialConfigured, currentAccount, socialErrorText, loadPrivateHistory,
  loadGroupHistory, sendPrivateMessage, sendGroupMessage, loadGroups, loadFriends,
  uploadChatAttachment, attachmentMediaUrl, markPrivateRead, markGroupRead,
  loadMyProfile, loadUserProfile, type ChatAttachment,
  type ChatMessage,
} from '../services/social-client'
import {
  choosePhoto, chooseDocument, chooseVideo, pickedBrowserAttachment,
  fileCardType, fileCardLabel, fileCardColor, type PickedAttachment, type FileCardType,
} from '../services/media-device'
import type { AttachmentPick } from '../components/ChatComposerPanel.vue'
import {
  startVoiceCapture, finishVoiceCapture, cancelVoiceCapture,
} from '../services/voice-recorder'
import { startIncomingCallWatcher } from '../services/incoming-calls'
import { liveCall } from '../services/webrtc-call'

const blue = '#247DFA'
const ink = '#243955'
const avatar = '#e79b9d'
const illustration = '/static/chat/mountain.png'
const draft = ref('')
const messages = ref<string[]>([])
const scrollTarget = ref('')
const panel = ref<ComposerPanel | null>(null)
const contact = ref('张婷')
const group = ref<ReturnType<typeof findGroup>>()
const recording = ref(false)
const messageMenu = ref(false)
const messageActions = ['表情回应', '收藏', '复制', '转发']
const loggedIn = ref(!!currentAccount())
const liveMessages = ref<ChatMessage[]>([])
const loading = ref(false)
const sending = ref(false)
const failedMedia = ref<{ selected: PickedAttachment; attachmentId: string; clientId: string } | null>(null)
let mediaAudio: ReturnType<typeof uni.createInnerAudioContext> | null = null
const activeAudio = ref('')
const myAvatarUrl = ref('')
const peerAvatarUrl = ref('')
let lastMarkedRead = 0
function toastError(error: unknown) {
  uni.showToast({ title: socialErrorText(error), icon: 'none' })
}
function mediaSource(info: ChatAttachment): string {
  return attachmentMediaUrl(info)
}
function avatarSrc(username: string): string {
  if (username === currentAccount()) return myAvatarUrl.value
  if (username === contact.value) return peerAvatarUrl.value
  return ''
}
async function refreshAvatars() {
  if (!socialConfigured || !currentAccount()) return
  try {
    const mine = await loadMyProfile()
    myAvatarUrl.value = mine.avatar ? attachmentMediaUrl(mine.avatar) : ''
  } catch { /* letter fallback */ }
  if (!group.value && contact.value) {
    try {
      const peer = await loadUserProfile(contact.value)
      peerAvatarUrl.value = peer.avatar ? attachmentMediaUrl(peer.avatar) : ''
    } catch { peerAvatarUrl.value = '' }
  }
}
async function acknowledgeRead(list: ChatMessage[]) {
  const me = currentAccount()
  if (!socialConfigured || !me || !list.length) return
  try {
    if (group.value) {
      const latest = list.reduce((max, row) => Math.max(max, row.server_msg_id), 0)
      if (latest > lastMarkedRead) {
        await markGroupRead(group.value.id, latest)
        lastMarkedRead = latest
      }
      return
    }
    const latest = list
      .filter(row => row.sender_id === contact.value)
      .reduce((max, row) => Math.max(max, row.server_msg_id), 0)
    if (latest > lastMarkedRead) {
      await markPrivateRead(contact.value, latest)
      lastMarkedRead = latest
    }
  } catch { /* keep chat usable if read receipt fails */ }
}
function attachmentViewKind(info: ChatAttachment): 'image' | 'voice' | 'video' | 'file' {
  if (info.kind === 'image' || info.kind === 'voice' || info.kind === 'video') return info.kind
  const card = fileCardType(info.filename, info.content_type)
  return card === 'video' ? 'video' : 'file'
}
function attachmentCard(info: ChatAttachment): { type: FileCardType; label: string; color: string } {
  const type = fileCardType(info.filename, info.content_type)
  return { type, label: fileCardLabel(type), color: fileCardColor(type) }
}
function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  return (bytes / 1024).toFixed(1) + ' KB'
}
function downloadViaAnchor(url: string, filename: string) {
  // #ifdef H5
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.target = '_blank'
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // #endif
}
async function openLiveAttachment(info: ChatAttachment) {
  try {
    const file = mediaSource(info)
    const view = attachmentViewKind(info)
    if (view === 'image') {
      uni.previewImage({ current: file, urls: [file] })
      return
    }
    if (view === 'voice') {
      if (activeAudio.value === info.id && mediaAudio) {
        mediaAudio.stop()
        activeAudio.value = ''
        return
      }
      mediaAudio?.destroy()
      const audio = uni.createInnerAudioContext()
      mediaAudio = audio
      audio.src = file
      activeAudio.value = info.id
      audio.onEnded(() => { activeAudio.value = '' })
      audio.onError(() => { activeAudio.value = ''; toastError(new Error('audio playback error')) })
      audio.play()
      return
    }
    if (view === 'video') {
      // 气泡内已有 video 控件；再点则全屏/新标签打开
      // #ifdef H5
      window.open(file, '_blank', 'noopener,noreferrer')
      // #endif
      // #ifndef H5
      uni.previewMedia?.({ sources: [{ url: file, type: 'video' }] })
      // #endif
      return
    }
    const card = attachmentCard(info)
    // #ifdef H5
    if (card.type === 'pdf') {
      window.open(file, '_blank', 'noopener,noreferrer')
      return
    }
    if (card.type === 'word' || card.type === 'excel' || card.type === 'ppt') {
      uni.showActionSheet({
        itemList: ['在线预览', '下载文件'],
        success: ({ tapIndex }) => {
          if (tapIndex === 0) {
            const preview = 'https://view.officeapps.live.com/op/view.aspx?src=' + encodeURIComponent(file)
            window.open(preview, '_blank', 'noopener,noreferrer')
            return
          }
          downloadViaAnchor(file, info.filename)
        },
      })
      return
    }
    uni.showActionSheet({
      itemList: ['打开文件', '下载文件'],
      success: ({ tapIndex }) => {
        if (tapIndex === 0) window.open(file, '_blank', 'noopener,noreferrer')
        else downloadViaAnchor(file, info.filename)
      },
    })
    // #endif
    // #ifndef H5
    uni.openDocument({
      filePath: file, showMenu: true,
      fail: () => uni.showToast({ title: '该文件类型暂不支持打开', icon: 'none' }),
    })
    // #endif
  } catch (error) { toastError(error) }
}
async function sendMedia(selected: PickedAttachment) {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  if (sending.value) return
  sending.value = true
  try {
    const id = 'gc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    const uploaded = await uploadChatAttachment(selected.kind, selected.filename, selected.contentType, selected.bytes)
    failedMedia.value = { selected, clientId: id, attachmentId: uploaded.id }
    await postMedia(id, uploaded.id)
    failedMedia.value = null
    panel.value = null
    await refreshRealMessages()
  } catch (error) { toastError(error) }
  finally { sending.value = false }
}
async function postMedia(clientId: string, attachmentId: string) {
  if (group.value) await sendGroupMessage(group.value.id, '', clientId, attachmentId)
  else await sendPrivateMessage(contact.value, '', clientId, attachmentId)
}
async function retryFailedMedia() {
  if (!failedMedia.value || sending.value) return
  const retry = failedMedia.value
  sending.value = true
  try {
    await postMedia(retry.clientId, retry.attachmentId)
    failedMedia.value = null
    panel.value = null
    await refreshRealMessages()
  } catch (error) { toastError(error) }
  finally { sending.value = false }
}
async function chooseMedia(kind: AttachmentPick) {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先连接服务端并登录', icon: 'none' })
    return
  }
  if (sending.value) return
  try {
    if (kind === 'video') {
      const selected = await chooseVideo()
      if (selected) await sendMedia(selected)
      return
    }
    if (kind === 'file') {
      const selected = await chooseDocument()
      if (selected) await sendMedia(selected)
      return
    }
    const selected = await choosePhoto(kind === 'camera' ? 'camera' : 'album')
    if (selected) await sendMedia(selected)
  } catch (error) { toastError(error) }
}
async function onBrowserFile(kind: AttachmentPick, file: File) {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  if (sending.value) return
  try {
    await sendMedia(await pickedBrowserAttachment(kind, file))
  } catch (error) { toastError(error) }
}

const FAVORITES_KEY = 'globalchat.chat.favorites'
function loadFavoriteTexts(): string[] {
  const saved = uni.getStorageSync(FAVORITES_KEY)
  return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string' && !!item.trim()) : []
}
function saveFavoriteText(text: string) {
  const next = [text.trim(), ...loadFavoriteTexts().filter(item => item !== text.trim())].slice(0, 30)
  uni.setStorageSync(FAVORITES_KEY, next)
}
async function sendPlain(body: string) {
  if (!body.trim() || sending.value) return
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  sending.value = true
  try {
    const id = 'gc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    if (group.value) await sendGroupMessage(group.value.id, body.trim(), id)
    else await sendPrivateMessage(contact.value, body.trim(), id)
    panel.value = null
    await refreshRealMessages()
  } catch (error) { toastError(error) }
  finally { sending.value = false }
}
async function shareContactCard() {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  try {
    const friends = await loadFriends()
    if (!friends.length) {
      uni.showToast({ title: '暂无好友可分享，请先添加好友', icon: 'none' })
      return
    }
    uni.showActionSheet({
      itemList: friends.map(item => item.username),
      success: async ({ tapIndex }) => {
        const peer = friends[tapIndex]?.username
        if (!peer) return
        await sendPlain(`[名片] ${peer}\nGlobalChat ID：${peer}`)
      },
    })
  } catch (error) { toastError(error) }
}
function shareFavorite() {
  const items = loadFavoriteTexts()
  if (!items.length) {
    uni.showToast({ title: '暂无收藏，可在消息菜单里点「收藏」', icon: 'none' })
    panel.value = 'favorites'
    return
  }
  uni.showActionSheet({
    itemList: items.map(item => item.length > 24 ? item.slice(0, 24) + '…' : item),
    success: async ({ tapIndex }) => {
      const body = items[tapIndex]
      if (body) await sendPlain(body)
    },
  })
}
/** 消息里只存坐标；打开时像微信一样弹出地图选择，无需申请 Key。 */
function locationMessage(lat: number, lng: number): string {
  return `[位置] ${lat.toFixed(6)}, ${lng.toFixed(6)}`
}
function isLocationBody(body: string): boolean {
  return body.startsWith('[位置]')
}
function parseLocationCoords(body: string): { lat: number; lng: number } | null {
  const match = body.match(/\[位置\]\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/)
  if (!match) return null
  const lat = Number(match[1])
  const lng = Number(match[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { lat, lng }
}
function mapOpenLinks(lat: number, lng: number) {
  const name = encodeURIComponent('位置')
  return [
    {
      label: '高德地图',
      url: `https://uri.amap.com/marker?position=${lng},${lat}&name=${name}&coordinate=gaode&callnative=1`,
    },
    {
      label: '百度地图',
      url: `https://api.map.baidu.com/marker?location=${lat},${lng}&title=${name}&content=${name}&output=html&src=webapp.globalchat`,
    },
    {
      label: '腾讯地图',
      url: `https://apis.map.qq.com/uri/v1/marker?marker=coord:${lat},${lng};title:${name};addr:${name}`,
    },
    {
      label: '苹果地图',
      url: `https://maps.apple.com/?ll=${lat},${lng}&q=${name}`,
    },
  ] as const
}
function openExternalUrl(url: string) {
  // #ifdef H5
  window.open(url, '_blank', 'noopener,noreferrer')
  // #endif
  // #ifndef H5
  uni.setClipboardData({
    data: url,
    success: () => uni.showToast({ title: '已复制地图链接，请在浏览器打开', icon: 'none' }),
  })
  // #endif
}
function openLocationMessage(body: string) {
  const coords = parseLocationCoords(body)
  if (!coords) {
    uni.showToast({ title: '位置信息无效', icon: 'none' })
    return
  }
  const maps = mapOpenLinks(coords.lat, coords.lng)
  const copyLabel = '复制坐标'
  uni.showActionSheet({
    itemList: [...maps.map(item => item.label), copyLabel],
    success: ({ tapIndex }) => {
      if (tapIndex === maps.length) {
        uni.setClipboardData({
          data: `${coords.lat}, ${coords.lng}`,
          success: () => uni.showToast({ title: '坐标已复制', icon: 'none' }),
        })
        return
      }
      const chosen = maps[tapIndex]
      if (chosen) openExternalUrl(chosen.url)
    },
  })
}
function shareLocation() {
  // #ifdef H5
  if (!navigator.geolocation) {
    uni.showToast({ title: '当前浏览器不支持定位', icon: 'none' })
    return
  }
  uni.showLoading({ title: '定位中…', mask: true })
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      uni.hideLoading()
      const { latitude, longitude } = pos.coords
      await sendPlain(locationMessage(latitude, longitude))
    },
    () => {
      uni.hideLoading()
      uni.showToast({ title: '定位失败，请允许位置权限', icon: 'none' })
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  )
  // #endif
  // #ifndef H5
  uni.getLocation({
    type: 'gcj02',
    success: async ({ latitude, longitude }) => {
      await sendPlain(locationMessage(latitude, longitude))
    },
    fail: () => uni.showToast({ title: '定位失败，请允许位置权限', icon: 'none' }),
  })
  // #endif
}
let poller: ReturnType<typeof setInterval> | undefined
let pendingMessageId = ''
let pendingMessageText = ''
async function refreshRealMessages() {
  loggedIn.value = !!currentAccount()
  if (!socialConfigured || !loggedIn.value || loading.value) return
  loading.value = true
  try {
    const isGroup = !!group.value
    const page = isGroup ? await loadGroupHistory(group.value!.id) : await loadPrivateHistory(contact.value)
    liveMessages.value = page.messages.slice().sort((a, b) => a.server_msg_id - b.server_msg_id)
    if (isGroup && group.value?.name === '群聊') {
      const row = (await loadGroups()).find(item => item.id === group.value?.id)
      if (row && group.value) group.value = { ...group.value, name: row.name }
    }
    await acknowledgeRead(liveMessages.value)
  } catch (error) { uni.showToast({ title: socialErrorText(error), icon: 'none' }) }
  finally { loading.value = false }
}
function stopPolling() { if (poller) clearInterval(poller); poller = undefined }
onShow(() => {
  void refreshAvatars()
  void refreshRealMessages()
  stopPolling()
  if (socialConfigured) poller = setInterval(() => { void refreshRealMessages() }, 5000)
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
})
onHide(() => {
  stopPolling()
  mediaAudio?.stop()
  activeAudio.value = ''
  if (recording.value) { cancelVoiceCapture(); recording.value = false }
})
onUnload(() => {
  stopPolling()
  mediaAudio?.destroy()
  mediaAudio = null
  cancelVoiceCapture()
})
function shortTime(ms: number): string {
  const d = new Date(ms)
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
}
onLoad(options => {
  if (options?.contact) contact.value = options.contact
  if (options?.group) {
    group.value = findGroup(options.group)
    if (/^[a-f0-9]{32}$/.test(options.group)) {
      group.value = { id: options.group, name: '群聊', note: '真实群聊', count: 0, color: '#589cdd' }
    }
  }
  // Microphone permissions must be initiated by an explicit user gesture.
  if (options?.state === 'voice') {
    uni.showToast({ title: '点击麦克风开始录音', icon: 'none' })
  }
  messageMenu.value = options?.state === 'actions'
  const value = options?.panel
  if (value === 'recent' || value === 'favorites' || value === 'gif' || value === 'store' || value === 'attachments') panel.value = value
})
function togglePanel(value: ComposerPanel) {
  panel.value = panel.value === value ? null : value
}
const playing = ref(false)
const actions = ['语音通话', '视频通话', '聊天设置']

async function openThreadAction(index: number) {
  if (index === 2) return showActions()
  if (group.value) {
    uni.navigateTo({ url: screenUrl(51) + '&contact=' + encodeURIComponent(contact.value) })
    return
  }
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  const media = index === 0 ? 'voice' : 'video'
  try {
    await liveCall.prepareMedia(media)
  } catch (error) {
    uni.showToast({ title: socialErrorText(error), icon: 'none' })
    return
  }
  uni.navigateTo({
    url: '/pages/call-live?role=out&media=' + media
      + '&peer=' + encodeURIComponent(contact.value),
  })
}

function openAuthLogin() { uni.navigateTo({ url: '/pages/account-access?screen=3' }) }
function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({ url: '/pages/chat-home' })
}

async function send() {
  const value = draft.value.trim()
  if (!value || sending.value) return
  if (socialConfigured) {
    if (!currentAccount()) return uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    sending.value = true
    try {
      if (!pendingMessageId || pendingMessageText !== value) {
        pendingMessageId = 'gc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
        pendingMessageText = value
      }
      if (group.value) await sendGroupMessage(group.value.id, value, pendingMessageId)
      else await sendPrivateMessage(contact.value, value, pendingMessageId)
      pendingMessageId = ''
      pendingMessageText = ''
      draft.value = ''
      panel.value = null
      await refreshRealMessages()
    } catch (error) { uni.showToast({ title: socialErrorText(error), icon: 'none' }) }
    finally { sending.value = false }
    return
  }
  messages.value.push(value)
  draft.value = ''
  panel.value = null
  await nextTick()
  scrollTarget.value = 'sent-' + messages.value.length
}

function demo(title: string) {
  uni.showModal({ title, content: '此功能仅供 UI 演示。', showCancel: false })
}

function openTool(mode: string) {
  uni.navigateTo({ url: '/pages/chat-tools?mode=' + mode })
}

function previewPhoto() { openTool('image') }

async function startRecording() {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先连接服务端并登录', icon: 'none' })
    return
  }
  try {
    await startVoiceCapture()
    panel.value = null
    recording.value = true
  } catch (error) { toastError(error) }
}
async function finishRecording() {
  if (!recording.value) return
  recording.value = false
  try {
    const voice = await finishVoiceCapture()
    if (voice) await sendMedia(voice)
  } catch (error) { toastError(error) }
}
function cancelRecording() {
  cancelVoiceCapture()
  recording.value = false
}

function handleAction(action: string) {
  messageMenu.value = false
  if (action === '转发') openTool('forward')
  else if (action === '表情回应') panel.value = 'recent'
  else if (action === '复制') {
    const text = liveMessages.value.at(-1)?.body || '好的，下午确认方案。'
    uni.setClipboardData({ data: text })
  }
  else if (action === '收藏') {
    const text = liveMessages.value.at(-1)?.body || draft.value.trim() || '好的，下午确认方案。'
    if (!text.trim()) {
      uni.showToast({ title: '没有可收藏的内容', icon: 'none' })
      return
    }
    saveFavoriteText(text)
    uni.showToast({ title: '已加入收藏', icon: 'none' })
  }
  else demo(action)
}

function showActions() {
  if (group.value) {
    uni.navigateTo({ url: '/pages/chat-groups?mode=settings&group=' + group.value.id })
    return
  }
  uni.showActionSheet({ itemList: actions, success: ({ tapIndex }) => tapIndex === 2 ? openTool('settings') : demo(actions[tapIndex]) })
}
</script>

<template>
  <view class="thread" :class="{ 'group-thread': group }">
    <PhoneStatus />
    <view class="thread-header">
      <button class="back" aria-label="返回" @click="back"><DesignIcon name="chevron" :color="ink" /></button>
      <image v-if="group?.avatar" class="thread-avatar" :src="group.avatar" mode="aspectFill" />
      <ChatAvatar v-else :label="group?.id === 'product' ? '研' : group?.name[0] || contact.slice(-1)" :color="group ? '#3796f6' : avatar" :size="38" :src="group ? '' : peerAvatarUrl" />
      <view class="identity">
        <text class="name">{{ group ? group.name + (socialConfigured ? '' : ' (' + group.count + ')') : contact }}</text>
        <text class="presence"><text class="online-dot" />{{ group ? (socialConfigured ? '真实群聊' : group.count + ' 位成员 · 置顶') : (socialConfigured ? '真实私聊' : '在线 · 端到端加密') }}</text>
      </view>
      <button v-for="(item, i) in (['phone', 'video', 'more'] as const)" :key="item"
        :aria-label="actions[i]" @click="openThreadAction(i)">
        <DesignIcon :name="item" :color="ink" />
      </button>
    </view>

    <scroll-view class="messages" scroll-y :show-scrollbar="false" :scroll-into-view="scrollTarget" :aria-label="socialConfigured ? '真实聊天记录' : '模拟聊天记录'">
      <template v-if="socialConfigured">
        <view v-if="!loggedIn" class="date">
          <button @click="openAuthLogin()">请先登录真实账号</button>
        </view>
        <view v-for="item in liveMessages" :id="'live-'+item.server_msg_id" :key="item.server_msg_id"
          class="message-row" :class="item.sender_id === currentAccount() ? 'outgoing sent' : 'incoming sent'">
          <ChatAvatar
            v-if="item.sender_id !== currentAccount()"
            :label="item.sender_id[0]" color="#589cdd" :size="32"
            :src="avatarSrc(item.sender_id)"
          />
          <view class="bubble" :class="item.sender_id === currentAccount() ? 'reply' : 'first'">
            <text v-if="group && item.sender_id !== currentAccount()" class="presence">{{ item.sender_id }}</text>
            <button v-if="item.attachment && attachmentViewKind(item.attachment) === 'image'" class="real-media-photo"
              :aria-label="'查看图片 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
              <image :src="mediaSource(item.attachment)" mode="aspectFill"/>
            </button>
            <button v-else-if="item.attachment && attachmentViewKind(item.attachment) === 'voice'" class="real-media-voice"
              :aria-label="'播放语音 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
              <DesignIcon name="mic" :color="blue" />
              {{ activeAudio === item.attachment.id ? '停止播放' : '播放语音消息' }}
            </button>
            <view v-else-if="item.attachment && attachmentViewKind(item.attachment) === 'video'" class="real-media-video">
              <!-- #ifdef H5 -->
              <video :src="mediaSource(item.attachment)" controls playsinline preload="metadata"
                :aria-label="'播放视频 '+item.attachment.filename" />
              <!-- #endif -->
              <!-- #ifndef H5 -->
              <button class="real-media-file" :aria-label="'播放视频 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
                <text class="file-tag" :style="{ background: attachmentCard(item.attachment).color }">视频</text>
                <view class="file-meta"><text>{{ item.attachment.filename }}</text>
                  <text class="file-size">{{ formatSize(item.attachment.size_bytes) }} · 点击播放</text>
                </view>
              </button>
              <!-- #endif -->
            </view>
            <button v-else-if="item.attachment" class="real-media-file"
              :aria-label="'查看文件 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
              <text class="file-tag" :style="{ background: attachmentCard(item.attachment).color }">{{ attachmentCard(item.attachment).label }}</text>
              <view class="file-meta"><text>{{ item.attachment.filename }}</text>
                <text class="file-size">{{ formatSize(item.attachment.size_bytes) }} · 点击查看</text>
              </view>
            </button>
            <button
              v-if="item.body && isLocationBody(item.body)"
              class="location-card"
              :aria-label="'打开地图位置'"
              @click="openLocationMessage(item.body)"
            >
              <DesignIcon name="discover" :color="blue" />
              <view class="location-meta">
                <text class="location-title">位置分享</text>
                <text class="location-coords">{{ item.body.split('\n')[0].replace('[位置]', '').trim() }}</text>
                <text class="location-hint">点击选择地图打开</text>
              </view>
            </button>
            <text v-else-if="item.body">{{ item.body }}</text>
            <text class="message-time">{{ shortTime(item.created_at_ms) }}</text>
          </view>
          <ChatAvatar
            v-if="item.sender_id === currentAccount()"
            :label="(currentAccount() || '我')[0]" :color="blue" :size="32"
            :src="myAvatarUrl"
          />
        </view>
        <view v-if="loggedIn && !liveMessages.length && !loading" class="date"><text>暂无消息，发送第一条消息吧</text></view>
      </template>
      <template v-else>
      <view class="date"><text>今天 10:24</text></view>
      <view class="message-row incoming">
        <ChatAvatar label="张" :color="avatar" :size="32" />
        <view class="bubble first"><text>产品方案已经理好，有空一起看一下？</text><text class="message-time">10:21</text></view>
      </view>
      <view class="message-row outgoing">
        <view class="bubble reply" @longpress="messageMenu = true" @contextmenu.prevent="messageMenu = true"><text>收到，内容很详细。下午我们一起确认。</text><text class="message-time">10:24 · ✓✓</text></view>
      </view>
      <view class="message-row incoming file-row">
        <ChatAvatar label="张" :color="avatar" :size="32" />
        <button class="bubble file" aria-label="预览模拟文件 产品方案_v3.2.pdf" @click="openTool('file')">
          <text class="file-tag">PDF</text>
          <view class="file-meta"><text>产品方案_v3.2.pdf</text><text class="file-size">12.4 MB · 09:45</text></view>
        </button>
      </view>
      <button class="bubble voice" :aria-pressed="playing" aria-label="模拟语音消息" @click="playing = !playing">
        <DesignIcon name="mic" :color="blue" />
        <svg viewBox="0 0 132 20" aria-hidden="true">
          <path d="M3 8v4m7-10v16m7-16v16m7-15v14m7-14v14m7-13v12m7-12v12m7-11v10m7-10v10m7-10v10m7-9v8m7-8v8m7-7v6m7-6v6m7-7v8m7-13v18m7-17v16m7-16v16m7-15v14" fill="none" stroke="currentColor" stroke-width="2"/>
        </svg>
        <text>{{ playing ? '暂停' : '0:23' }}</text>
      </button>
      <view class="message-row outgoing photo-row">
        <button class="photo" aria-label="查看山景图" @click="previewPhoto">
          <image :src="illustration" mode="aspectFill" />
          <text>09:55 ✓✓</text>
        </button>
      </view>
      <view v-for="(message, i) in messages" :id="'sent-' + (i + 1)" :key="i" class="message-row outgoing sent">
        <view class="bubble reply"><text>{{ message }}</text></view>
      </view>
      </template>
    </scroll-view>

    <view v-if="recording" class="recording">
      <text>正在真实录音 · 点击发送 / 取消</text>
      <view class="record-meter"><text v-for="i in 12" :key="i" /></view>
      <button aria-label="完成录音并发送语音" :disabled="sending" @click="finishRecording"><DesignIcon name="mic" color="white" /></button>
      <button class="cancel-record" aria-label="取消录音" @click="cancelRecording">取消</button>
    </view>
    <view v-else class="composer" :class="{ expanded: panel }">
      <button aria-label="开始真实语音录制" :disabled="sending" @click="startRecording"><DesignIcon name="mic" :color="ink" /></button>
      <view class="input-shell">
        <input v-model="draft" aria-label="输入消息" placeholder="输入消息…" placeholder-style="color: #8a9bb2"
          confirm-type="send" @confirm="send" @focus="panel = null">
        <button aria-label="表情" :aria-expanded="!!panel && panel !== 'attachments'" @click="togglePanel('recent')"><DesignIcon name="smile" :color="blue" /></button>
      </view>
      <button v-if="panel || !draft.trim()" aria-label="附件" @click="togglePanel('attachments')"><DesignIcon name="plus" :color="blue" /></button>
      <button v-if="panel" class="panel-send" aria-label="发送" @click="send"><DesignIcon name="chevron" color="white" /></button>
      <button v-else-if="draft.trim()" class="send" :disabled="sending" @click="send">{{ sending ? '发送中' : '发送' }}</button>
    </view>
    <view v-if="failedMedia && socialConfigured" class="retry-media">
      <text>附件已上传，但消息未确认发送</text>
      <button :disabled="sending" @click="retryFailedMedia">重试发送</button>
    </view>
    <ChatComposerPanel v-if="panel" :panel="panel" @change="panel = $event"
      @select="draft += $event" @attachment="chooseMedia" @browser-file="onBrowserFile"
      @card="shareContactCard" @favorites="shareFavorite" @location="shareLocation" />
    <view v-if="messageMenu" class="message-actions" @click.self="messageMenu = false">
      <view class="message-actions-inner">
        <view class="selected-message">好的，下午确认方案。</view>
        <view class="action-grid">
          <button v-for="(item,i) in messageActions" :key="item" @click="handleAction(item)"><DesignIcon :name="(['smile','bookmark','grid','more'] as const)[i]" :color="blue" />{{ item }}</button>
        </view>
        <view class="message-options"><button @click="handleAction('引用回复')">引用回复</button><button @click="handleAction('撤回')">撤回</button><button @click="handleAction('删除')">删除</button></view>
      </view>
    </view>
    <PhoneStatus bottom />
  </view>
</template>

<style scoped lang="scss">
.thread {
  --toolbar: #fff;
  position: relative;
  --nav: #fff;
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  max-width: 480px;
  margin: auto;
  padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);
  box-sizing: border-box;
  overflow: hidden;
  background: #f5f8ff;
  color: #14233c;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif;
}
button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: transparent;
  border: 0;
  padding: 0;
  margin: 0;
  cursor: pointer;
  line-height: normal;
  &::after { border: 0; }
  &:focus-visible { outline: 2px solid #247dfa; outline-offset: -2px; }
  &:active { filter: brightness(.95); }
}
.group-thread .identity { transform: translateY(-2px); }
.thread-avatar { width: 38px; height: 38px; border-radius: 50%; flex: none; }
.thread-header {
  flex: 0 0 60px;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  padding: 11px 8px 0 6px;
  border-bottom: 1px solid #edf1f8;
  background: #fff;
  button { width: 37px; height: 36px; margin-top: -2px; }
  .back { width: 34px; margin: -2px 7px 0 0; }
  .back .design-icon { width: 21px; height: 21px; transform: scaleX(-1); }
}
.identity {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  padding: 0 5px 0 6px;
}
.name { font-weight: 700; font-size: 16px; line-height: 21px; }
.presence { font-size: 10px; line-height: 14px; color: #899bb3; white-space: nowrap; }
.online-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 5px; background: #24bc82; }
.messages { flex: 1 1 0; min-height: 0; height: 0; }
.date {
  display: flex;
  justify-content: center;
  margin: 12px 0 11px;
  text { background: #e8eff9; color: #8193ab; border-radius: 15px; padding: 7px 15px 3px; font-size: 10px; font-weight: 700; line-height: 14px; }
}
.message-row { display: flex; align-items: flex-start; gap: 10px; padding: 0 16px 0 18px; box-sizing: border-box; width: 100%; }
.incoming .chat-avatar-wrap,
.outgoing .chat-avatar-wrap { margin-top: 4px; flex: 0 0 auto; }
.outgoing { justify-content: flex-end; }
.location-card {
  display: flex; gap: 10px; align-items: flex-start; width: 100%;
  padding: 4px 0 6px; text-align: left; color: #1f3b63; background: transparent;
}
.location-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.location-title { font-size: 13px; font-weight: 700; }
.location-coords { font-size: 11px; color: #5f7696; }
.location-hint { font-size: 10px; color: #247dfa; }
.incoming + .outgoing { margin-top: 26px; }
.bubble {
  background: #fff;
  border-radius: 15px;
  box-sizing: border-box;
  color: inherit;
  text-align: left;
  font-size: 13px;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.first { padding: 10px 13px 3px; width: 270px; max-width: calc(100% - 44px); }
.message-time { display: block; margin-top: 2px; color: #899bb3; font-size: 9px; line-height: 14px; text-align: right; }
.reply {
  width: 231px;
  max-width: 80%;
  padding: 10px 13px 5px;
  background: #d9eafe;
  .message-time { color: #247dfa; }
}
.file-row { margin-top: 1px; gap: 10px; }
.file-row .chat-avatar { margin-top: 8px; }
.file {
  position: relative;
  justify-content: flex-start;
  width: 265px;
  max-width: calc(100% - 42px);
  min-height: 72px;
  gap: 9px;
  padding: 10px 13px 18px;
  &::before { content: ''; position: absolute; inset: auto 14px 9px; height: 1px; background: #e8edf5; }
}
.file-tag { display: grid; place-items: center; width: 37px; height: 42px; background: #fff2f1; color: #fb4c52; border-radius: 8px; font-size: 10px; font-weight: 700; flex: none; }
.file-meta { display: flex; flex-direction: column; font-weight: 700; }
.file-size { color: #899bb3; font-size: 10px; font-weight: 400; }
.voice {
  margin: 8px 0 0 85px;
  justify-content: flex-start;
  gap: 9px;
  padding: 0 10px;
  width: 223px;
  max-width: calc(100% - 93px);
  height: 44px;
  color: #899bb3;
  font-size: 10px;
  .design-icon { width: 21px; height: 21px; }
  svg { flex: 1; min-width: 0; width: 132px; height: 20px; color: #668fc8; }
  text { margin-left: 8px; }
}
.photo-row { margin-top: 12px; padding-right: 14px; }
.photo {
  position: relative;
  display: block;
  padding: 8px;
  border-radius: 17px;
  background: #d7e9ff;
  image { display: block; width: 183px; height: 96px; border-radius: 12px; background: #89bceb; }
  text { position: absolute; right: 14px; bottom: 14px; padding: 0 6px; border-radius: 13px; color: #fff; background: #132740; font-size: 9px; line-height: 23px; }
}
.sent { margin: 10px 0; }
.sent .bubble { width: auto; padding-bottom: 10px; }
.composer {
  flex: 0 0 69px;
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 8px 0 11px;
  border-top: 1px solid #e8edf5;
  background: #fff;
  button { width: 28px; height: 40px; }
  button:last-child { width: 38px; }
  .send { width: auto; padding-inline: 7px; font-size: 14px; color: #247dfa; }
}
.input-shell {
  display: flex;
  box-sizing: border-box;
  align-items: center;
  flex: 1;
  max-width: 247px;
  min-width: 0;
  height: 40px;
  border-radius: 23px;
  background: #f2f5fc;
  padding: 0 4px 0 14px;
  input { flex: 1; min-width: 0; font-size: 13px; background: transparent; }
  :deep(.uni-input-input) { background: transparent; }
  .design-icon { width: 22px; height: 22px; }
}
.composer.expanded {
  flex-basis: 54px;
  gap: 7px;
  .input-shell { max-width: none; }
  .panel-send { background: #247dfa; border-radius: 50%; width: 30px; height: 30px; margin-top: 5px; }
}

.recording {
  background:#fff; padding-top:24px; height:229px; box-sizing:border-box; flex:none;
  display:flex; flex-direction:column; align-items:center; font-size:13px; font-weight:700;
  button:not(.cancel-record) { box-sizing:content-box; background:#247dfa; border:17px solid #dcecff; width:82px; height:82px; border-radius:50%; }
  .cancel-record { color:#8295b0; font-size:11px; min-height:28px; }
}
.record-meter { display:flex; gap:23px; justify-content:center; max-width:100%; margin:8px 0 6px; text { width:2px; height:9px; background:#deecfd; } }
.message-actions { position:absolute; inset:0 0 97px; z-index:3; background:#142139; display:flex; align-items:flex-start; justify-content:center; }
.message-actions-inner { width:calc(100% - 36px); padding-top:min(28vh,235px); }
.selected-message { box-sizing:border-box; border-radius:16px; background:#d9eafe; min-height:97px; width:80%; padding:16px; margin-left:auto; font-size:14px; font-weight:700; }
.action-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:7px; margin-top:19px; button { background:#fff; border-radius:12px; min-height:69px; display:flex; flex-direction:column; gap:6px; font-size:11px; font-weight:700; } }
.message-options { background:#fff; border-radius:12px; margin-top:5px; min-height:51px; display:flex; align-items:center; padding:0 14px; gap:10px; button {font-size:12px;color:#fa5260;} button:first-child {margin-right:auto;color:#142139;font-weight:700;} }
</style>

<style scoped>
.real-media-photo { display: block; background: #edf5ff; border-radius: 10px; min-width: 140px; max-width: 210px; min-height: 76px; padding: 3px; color: #416282; font-size: 11px; }
.real-media-photo image { width: 190px; height: 120px; border-radius: 9px; }
.real-media-video { display: block; background: #0f172a; border-radius: 10px; min-width: 168px; max-width: 230px; padding: 3px; overflow: hidden; }
.real-media-video video { width: 220px; max-width: 100%; height: 148px; border-radius: 8px; background: #000; }
.real-media-voice, .real-media-file { display: flex; gap: 10px; align-items: center; max-width: 100%; padding: 8px 4px; font-size: 12px; text-align: left; color: #285a9b; }
.real-media-file .file-tag {
  flex: none; min-width: 40px; height: 40px; border-radius: 8px; background: #8ea0b8; color: #fff;
  display: grid; place-items: center; font-size: 11px; font-weight: 700; padding: 0 6px;
}
.real-media-file .file-meta { min-width: 0; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 2px; }
.real-media-file .file-meta > text:first-child { font-weight: 700; color: #1d3f6b; }
.file-size { color: #8093ad; font-size: 11px; }
.retry-media { display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; background: #fff4da; color: #8a5a10; font-size: 12px; }
.retry-media button { padding: 5px 10px; border-radius: 7px; background: #2563eb; color: white; }
</style>
