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
  socialConfigured, currentAccount, socialErrorText, loadPrivateHistory, saveFavorite,
  loadGroupHistory, sendPrivateMessage, sendGroupMessage, loadGroups,
  uploadChatAttachment, downloadChatAttachment, type ChatAttachment,
  type ChatMessage, mutateChatMessage, searchChatHistory, loadHistoryAt, loadForwardSource, loadConversationPins, setConversationPin,
} from '../services/social-client'
import {
  choosePhoto, chooseDocument, pickedBrowserAttachment, writePrivateTempFile, releaseTemporaryMedia,
  type PickedAttachment,
} from '../services/media-device'
import {
  startVoiceCapture, finishVoiceCapture, cancelVoiceCapture,
} from '../services/voice-recorder'
import { startIncomingCallWatcher } from '../services/incoming-calls'
import { liveCall } from '../services/webrtc-call'

const blue = '#275b4d'
const ink = '#20352f'
const avatar = '#e79b9d'
const illustration = '/static/single/lake.jpg'
const demoAvatar = '/static/single/avatar.jpg'
const showcase = ref(false)
const quote = ref('')
const selectedText = ref('')
const selectedMessageId = ref<number | null>(null)
const wave = [4, 23, 30, 23, 4, 25, 16, 20, 21, 25, 21, 23, 16, 19, 28, 15, 23, 23, 26, 21, 18, 19, 24, 22, 19, 19, 25, 19, 19, 19, 22, 15, 19, 20, 22, 21, 15, 21, 21]
const liveWave = [6, 14, 9, 20, 15, 26, 12, 18, 8, 23, 13, 7, 19, 10, 16, 6]
const demoSent = ref<{ body: string; quote: string; time: string }[]>([])
function selectMessage(body: string, id?: number) {
  selectedMessageId.value = id ?? null
  selectedText.value = body
  messageMenu.value = true
}
const draft = ref('')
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
const mutationBusy = ref(false)
let historyGeneration = 0
const sending = ref(false)
const localMedia = ref<Record<string, string>>({})
const failedMedia = ref<{ selected: PickedAttachment; attachmentId: string; clientId: string } | null>(null)
const mediaLoads = new Set<string>()
let mediaAudio: ReturnType<typeof uni.createInnerAudioContext> | null = null
const activeAudio = ref('')
function toastError(error: unknown) {
  uni.showToast({ title: socialErrorText(error), icon: 'none' })
}
async function mediaSource(info: ChatAttachment): Promise<string> {
  const owner=currentAccount(), generation=historyGeneration
  if(!owner || !liveMessages.value.some(row=>!row.recalled_at_ms && row.attachment?.id===info.id)) throw new Error('消息已不可用')
  const cached = localMedia.value[info.id]
  if (cached) return cached
  const bytes = await downloadChatAttachment(info.id)
  const saved = await writePrivateTempFile(info.filename, bytes)
  if(owner!==currentAccount() || generation!==historyGeneration || !liveMessages.value.some(row=>!row.recalled_at_ms && row.attachment?.id===info.id)) { releaseTemporaryMedia(saved); throw new Error('消息已不可用') }
  localMedia.value = { ...localMedia.value, [info.id]: saved }
  return saved
}
async function warmImageThumbnails(list: ChatMessage[]) {
  const recent = list.filter(msg => msg.attachment?.kind === 'image').slice(-12)
  for (const msg of recent) {
    const info = msg.attachment!
    if (localMedia.value[info.id] || mediaLoads.has(info.id)) continue
    mediaLoads.add(info.id)
    // Don't turn optional thumbnails into a chat-history failure.
    void mediaSource(info).catch(() => {}).finally(() => mediaLoads.delete(info.id))
  }
}
async function openLiveAttachment(info: ChatAttachment) {
  try {
    const file = await mediaSource(info)
    if (info.kind === 'image') {
      uni.previewImage({ current: file, urls: [file] })
      return
    }
    if (info.kind === 'voice') {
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
    // #ifdef H5
    const anchor = document.createElement('a')
    anchor.href = file
    anchor.download = info.filename
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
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
async function chooseMedia(kind: 'album' | 'camera' | 'file') {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先连接服务端并登录', icon: 'none' })
    return
  }
  if (sending.value) return
  try {
    const selected = kind === 'file'
      ? await chooseDocument()
      : await choosePhoto(kind)
    if (selected) await sendMedia(selected)
  } catch (error) { toastError(error) }
}
async function onBrowserFile(kind: 'album' | 'camera' | 'file', file: File) {
  if (!socialConfigured || !currentAccount()) {
    uni.showToast({ title: '请先登录真实账号', icon: 'none' })
    return
  }
  if (sending.value) return
  try {
    await sendMedia(await pickedBrowserAttachment(kind, file))
  } catch (error) { toastError(error) }
}
let poller: ReturnType<typeof setInterval> | undefined
let routeReady = false
let redirectingGroup = false
let pendingMessageId = ''
let pendingMessageText = ''
let pendingReplyId: number | undefined
let pendingContext = ''
const replyTarget = ref<ChatMessage | null>(null)
let historyAccount = ''
let replyAccount = ''
let replyConversation = ''
function replyContext() { return group.value ? 'group:'+group.value.id : 'dm:'+contact.value }
function clearReply() { replyTarget.value = null; replyAccount = ''; replyConversation = '' }
function replyLabel(message?: ChatMessage | null) {
  if (!message) return '原消息不在当前记录中'
  if (message.recalled_at_ms) return '原消息已撤回'
  return message.sender_id+'：'+(message.body || message.attachment?.filename || '媒体消息').slice(0,160)
}
function referencedLabel(id: number) {
  return replyLabel(liveMessages.value.find(row=>row.server_msg_id===id))
}
function chooseReply(item: ChatMessage) {
  if (item.recalled_at_ms || mutationBusy.value || sending.value || !currentAccount() || historyAccount!==currentAccount()) return
  replyTarget.value=item
  replyAccount=currentAccount()
  replyConversation=replyContext()
  panel.value=null
}
function selectedRealMessage(): ChatMessage | undefined {
  return liveMessages.value.find(row=>row.server_msg_id===selectedMessageId.value)
}
function mayRecall(item?: ChatMessage) {
  return !!item && !item.recalled_at_ms && item.sender_id===currentAccount()
}
function replaceHistory(messages: ChatMessage[]) {
  const visibleAttachments=new Set(messages.filter(row=>!row.recalled_at_ms).map(row=>row.attachment?.id).filter(Boolean))
  for(const [id,url] of Object.entries(localMedia.value)) {
    if(!visibleAttachments.has(id)) {
      if(activeAudio.value===id){mediaAudio?.stop();activeAudio.value=''}
      releaseTemporaryMedia(url)
      const remaining={...localMedia.value};delete remaining[id];localMedia.value=remaining
    }
  }
  liveMessages.value=messages
  if(replyTarget.value){
    const current=messages.find(row=>row.server_msg_id===replyTarget.value?.server_msg_id)
    if(!current || current.recalled_at_ms) clearReply()
    else replyTarget.value=current
  }
  if(messageMenu.value){
    const current=selectedRealMessage()
    if(!current || current.recalled_at_ms){messageMenu.value=false; selectedMessageId.value=null; selectedText.value=''}
  }
}
async function applyMessageMutation(action:'recall'|'delete', item:ChatMessage) {
  if(mutationBusy.value || sending.value || !currentAccount() || historyAccount!==currentAccount()) return
  const owner=currentAccount(), context=replyContext()
  const source={kind:group.value?'group' as const:'dm' as const,id:group.value?.id||contact.value}
  if(action==='recall' && !mayRecall(item)) return
  mutationBusy.value=true
  try{
    const confirmed=await new Promise<boolean>(resolve=>uni.showModal({
      title:action==='recall'?'撤回消息':'删除消息',
      content:action==='recall'?'撤回后会话中的成员将看到撤回提示。':'仅删除当前账号中的此条消息，不影响其他成员。',
      confirmText:action==='recall'?'撤回':'删除',
      success:res=>resolve(res.confirm),fail:()=>resolve(false)
    }))
    if(!confirmed || owner!==currentAccount() || context!==replyContext() || historyAccount!==owner) return
    await mutateChatMessage(source,item.server_msg_id,action)
    if(owner!==currentAccount() || context!==replyContext()) return
    historyGeneration++
    replaceHistory(action==='delete'
      ? liveMessages.value.filter(row=>row.server_msg_id!==item.server_msg_id)
      : liveMessages.value.map(row=>row.server_msg_id===item.server_msg_id?{...row,body:'',attachment:null,reply_to_id:null,recalled_at_ms:Date.now()}:row))
    uni.showToast({title:action==='recall'?'已撤回':'已删除',icon:'success'})
  }catch(error){if(owner===currentAccount() && context===replyContext())toastError(error)}
  finally{mutationBusy.value=false;void refreshRealMessages()}
}
const pinReady=ref(false)
const pinBusy=ref(false)
const pinnedAt=ref<number|null>(null)
let pinEpoch=0
function resetPin(){pinEpoch++;pinReady.value=false;pinBusy.value=false;pinnedAt.value=null}
async function refreshPin(){
  resetPin()
  const owner=currentAccount(),context=replyContext(),source=historySource(),epoch=pinEpoch
  if(!socialConfigured||!owner)return
  try{
    const pins=await loadConversationPins()
    if(epoch!==pinEpoch||currentAccount()!==owner||context!==replyContext())return
    pinnedAt.value=pins.find(p=>p.kind===source.kind&&p.target===source.id)?.pinned_at_ms||null
    pinReady.value=true
  }catch(error){if(epoch===pinEpoch&&currentAccount()===owner)toastError(error)}
}
async function togglePin(){
  if(!pinReady.value||pinBusy.value||!currentAccount())return
  const owner=currentAccount(),context=replyContext(),source=historySource(),epoch=pinEpoch
  pinBusy.value=true
  try{
    const result=await setConversationPin(source,!pinnedAt.value)
    if(epoch!==pinEpoch||currentAccount()!==owner||context!==replyContext())return
    pinnedAt.value=result.pinned_at_ms
    uni.showToast({title:pinnedAt.value?'已置顶':'已取消置顶',icon:'none'})
  }catch(error){if(epoch===pinEpoch&&currentAccount()===owner&&context===replyContext())toastError(error)}
  finally{if(epoch===pinEpoch)pinBusy.value=false}
}
const historySearchOpen=ref(false)
const historySearchQuery=ref('')
const historySearchRows=ref<ChatMessage[]>([])
const historySearchNext=ref<number|null>(null)
const historySearchBusy=ref(false)
const historySearchError=ref('')
const historySearchDone=ref(false)
const historyAnchor=ref<number|null>(null)
let searchEpoch=0
let searchOwner=''
let searchContext=''
let searchKeyword=''
function historySource(){return {kind:group.value?'group' as const:'dm' as const,id:group.value?.id||contact.value}}
function searchCurrent(epoch:number){return epoch===searchEpoch&&searchOwner===currentAccount()&&searchContext===replyContext()}
function closeHistorySearch(){
  searchEpoch++;historySearchOpen.value=false;historySearchBusy.value=false
  historySearchRows.value=[];historySearchNext.value=null;historySearchQuery.value=''
  historySearchError.value='';historySearchDone.value=false
}
function openHistorySearch(){
  if(!currentAccount()||historyAccount!==currentAccount())return
  closeHistorySearch()
  searchOwner=currentAccount();searchContext=replyContext();historySearchOpen.value=true
}
function updateHistorySearchInput(event: unknown){
  const e=event as { detail?: { value?: unknown }; target?: { value?: unknown } } | null
  const value=e?.detail?.value??e?.target?.value
  if(typeof value==='string') historySearchQuery.value=value
}
function confirmHistorySearch(event: unknown){
  updateHistorySearchInput(event)
  void runHistorySearch(false)
}
async function runHistorySearch(more=false){
  if(historySearchBusy.value||!historySearchOpen.value)return
  const keyword=historySearchQuery.value.trim()
  if(!keyword){historySearchError.value='请输入搜索关键词';return}
  if(more&&(keyword!==searchKeyword||historySearchNext.value===null))return
  if(!more){historySearchRows.value=[];historySearchNext.value=null;searchKeyword=keyword;historySearchDone.value=false}
  const epoch=++searchEpoch
  historySearchBusy.value=true;historySearchError.value=''
  try{
    const page=await searchChatHistory(historySource(),keyword,more?historySearchNext.value??undefined:undefined)
    if(!searchCurrent(epoch)||!historySearchOpen.value)return
    const seen=new Set(historySearchRows.value.map(m=>m.server_msg_id))
    historySearchRows.value=[...historySearchRows.value,...page.messages.filter(m=>!m.recalled_at_ms&&!seen.has(m.server_msg_id))]
    historySearchNext.value=page.next_before
    historySearchDone.value=true
  }catch(error){if(searchCurrent(epoch))historySearchError.value=socialErrorText(error)}
  finally{if(searchCurrent(epoch))historySearchBusy.value=false}
}
async function locateHistoryResult(row:ChatMessage){
  if(historySearchBusy.value)return
  const epoch=++searchEpoch,source=historySource(),generation=historyGeneration
  historySearchBusy.value=true;historySearchError.value=''
  try{
    const page=await loadHistoryAt(source,row.server_msg_id)
    const actual=await loadForwardSource(source,row.server_msg_id)
    if(!searchCurrent(epoch)||generation!==historyGeneration)return
    if(actual.recalled_at_ms||!page.messages.some(m=>m.server_msg_id===row.server_msg_id&&!m.recalled_at_ms))throw new Error('消息已不可用')
    historyGeneration++
    historyAnchor.value=row.server_msg_id
    replaceHistory(page.messages.map(m=>m.server_msg_id===actual.server_msg_id?actual:m).sort((a,b)=>a.server_msg_id-b.server_msg_id))
    closeHistorySearch()
    scrollTarget.value=''
    await nextTick()
    scrollTarget.value='live-'+row.server_msg_id
    void warmImageThumbnails(liveMessages.value)
  }catch(error){if(searchCurrent(epoch))historySearchError.value=socialErrorText(error)}
  finally{if(searchCurrent(epoch))historySearchBusy.value=false}
}
function returnLatestHistory(){
  historyAnchor.value=null;historyGeneration++;replaceHistory([]);void refreshRealMessages()
}
async function refreshRealMessages() {
  if (!routeReady || redirectingGroup) return
  const account = currentAccount()
  loggedIn.value = !!account
  if (historyAccount !== account) {
    historyAccount=account
    closeHistorySearch();historyAnchor.value=null
    historyGeneration++
    replaceHistory([])
    clearReply()
    pendingMessageId=''
    pendingMessageText=''
    pendingReplyId=undefined
    pendingContext=''
    selectedMessageId.value=null; selectedText.value=''; messageMenu.value=false
  }
  if (!socialConfigured || !loggedIn.value || loading.value || mutationBusy.value) return
  const generation=historyGeneration, context=replyContext()
  loading.value = true
  try {
    const isGroup = !!group.value
    const page = historyAnchor.value!==null ? await loadHistoryAt(historySource(),historyAnchor.value) : isGroup ? await loadGroupHistory(group.value!.id) : await loadPrivateHistory(contact.value)
    if (account !== currentAccount() || historyAccount !== account || generation!==historyGeneration || context!==replyContext() || mutationBusy.value) return
    replaceHistory(page.messages.slice().sort((a, b) => a.server_msg_id - b.server_msg_id))
    await warmImageThumbnails(liveMessages.value)
    if (isGroup && group.value?.name === '群聊') {
      const row = (await loadGroups()).find(item => item.id === group.value?.id)
      if (row && group.value) group.value = { ...group.value, name: row.name }
    }
  } catch (error) { uni.showToast({ title: socialErrorText(error), icon: 'none' }) }
  finally { loading.value = false }
}
function stopPolling() { if (poller) clearInterval(poller); poller = undefined }
onShow(() => {
  if (!routeReady || redirectingGroup) return
  void refreshRealMessages()
  void refreshPin()
  stopPolling()
  if (socialConfigured) poller = setInterval(() => { void refreshRealMessages() }, 5000)
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
})
onHide(() => {
  resetPin()
  closeHistorySearch();historyAnchor.value=null;historyGeneration++;replaceHistory([])
  stopPolling()
  mediaAudio?.stop()
  activeAudio.value = ''
  playing.value = false
  audioProgress.value = 0
  if (recording.value) { cancelVoiceCapture(); recording.value = false }
})
onUnload(() => {
  closeHistorySearch();historyAnchor.value=null
  historyGeneration++
  stopPolling()
  mediaAudio?.destroy()
  mediaAudio = null
  cancelVoiceCapture()
  for (const url of Object.values(localMedia.value)) releaseTemporaryMedia(url)
  localMedia.value = {}
})
function shortTime(ms: number): string {
  const d = new Date(ms)
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
}
onLoad(options => {
  if (options?.group) {
    redirectingGroup = true
    if (socialConfigured && !/^[a-f0-9]{32}$/.test(options.group)) {
      uni.showToast({ title: '群组无效，请从我的群组重新进入', icon: 'none' })
      uni.redirectTo({ url: '/pages/chat-groups?mode=list' })
      return
    }
    uni.redirectTo({ url: '/pages/chat-single-baseline?group=' + encodeURIComponent(options.group) })
    return
  }
  showcase.value = options?.preview === '1' && !socialConfigured && !options?.group
  if (showcase.value) contact.value = '林知遥'
  if (options?.contact) contact.value = options.contact
  routeReady = true
  // Microphone permissions must be initiated by an explicit user gesture.
  if (options?.state === 'voice') {
    uni.showToast({ title: '点击麦克风开始录音', icon: 'none' })
  }
  messageMenu.value = !socialConfigured && options?.state === 'actions'
  const value = options?.panel
  if (value === 'recent' || value === 'favorites' || value === 'gif' || value === 'store' || value === 'attachments') panel.value = value
})
function togglePanel(value: ComposerPanel) {
  panel.value = panel.value === value ? null : value
}
const playing = ref(false)
const audioProgress = ref(0)
const actions = ['语音通话', '视频通话', '聊天设置']

async function openThreadAction(index: number) {
  if (index === 2) return group.value ? showActions() : openTool('settings')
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
      const account=currentAccount()
      if (replyTarget.value && (replyAccount!==account || replyConversation!==replyContext())) {
        clearReply()
        return uni.showToast({title:'引用会话已变化，请重新选择消息',icon:'none'})
      }
      const replyId=replyTarget.value?.server_msg_id
      const context=account+'|'+replyContext()
      if (!pendingMessageId || pendingMessageText !== value || pendingReplyId !== replyId || pendingContext !== context) {
        pendingMessageId = 'gc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
        pendingMessageText = value
        pendingReplyId=replyId
        pendingContext=context
      }
      if (group.value) await sendGroupMessage(group.value.id, value, pendingMessageId, undefined, replyId)
      else await sendPrivateMessage(contact.value, value, pendingMessageId, undefined, replyId)
      if (currentAccount()!==account || replyContext()!==context.slice(account.length+1)) return
      pendingMessageId = ''
      pendingMessageText = ''
      pendingReplyId=undefined
      pendingContext=''
      clearReply()
      draft.value = ''
      panel.value = null
      await refreshRealMessages()
    } catch (error) { uni.showToast({ title: socialErrorText(error), icon: 'none' }) }
    finally { sending.value = false }
    return
  }
  demoSent.value.push({ body: value, quote: quote.value, time: shortTime(Date.now()) })
  quote.value = ''
  draft.value = ''
  panel.value = null
  await nextTick()
  scrollTarget.value = 'sent-' + demoSent.value.length
}

function demo(title: string) {
  uni.showModal({ title, content: '此功能仅供 UI 演示。', showCancel: false })
}

function openTool(mode: string) {
  uni.navigateTo({ url: '/pages/chat-tools?mode=' + mode })
}

function openSampleDocument() {
  // #ifdef H5
  window.open('/static/single/lake-trail.pdf', '_blank', 'noopener,noreferrer')
  // #endif
  // #ifndef H5
  uni.openDocument({ filePath: '/static/single/lake-trail.pdf', showMenu: true })
  // #endif
}

function previewPhoto() { uni.previewImage({ current: illustration, urls: [illustration] }) }
function playSample() {
  if (playing.value && mediaAudio) {
    mediaAudio.stop()
    playing.value = false
    audioProgress.value = 0
    return
  }
  mediaAudio?.destroy()
  const audio = uni.createInnerAudioContext()
  mediaAudio = audio
  audio.src = '/static/single/voice.mp3'
  const reset = () => { playing.value = false; audioProgress.value = 0 }
  audio.onTimeUpdate(() => {
    if (audio.duration > 0) audioProgress.value = audio.currentTime / audio.duration
  })
  audio.onEnded(reset)
  audio.onError(reset)
  playing.value = true
  audio.play()
}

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

async function handleAction(action: string) {
  messageMenu.value = false
  if (socialConfigured) {
    const item=selectedRealMessage()
    if(!item || !currentAccount() || historyAccount!==currentAccount() || mutationBusy.value) return
    if(action==='撤回' || action==='删除') { await applyMessageMutation(action==='撤回'?'recall':'delete',item);return }
    if(item.recalled_at_ms) return
  }
  if (action === '引用回复' && socialConfigured) {
    const item=liveMessages.value.find(row=>row.server_msg_id===selectedMessageId.value)
    if (item && historyAccount===currentAccount()) chooseReply(item)
    else uni.showToast({title:'请重新选择真实消息',icon:'none'})
    return
  }
  if (action==='转发' && socialConfigured) {
    const item=liveMessages.value.find(row=>row.server_msg_id===selectedMessageId.value)
    if(!item || !currentAccount() || historyAccount!==currentAccount()) return uni.showToast({title:'请重新选择真实消息',icon:'none'})
    uni.navigateTo({url:'/pages/chat-tools?mode=forward&source_kind='+(group.value?'group':'dm')+'&source_id='+encodeURIComponent(group.value?.id||contact.value)+'&message_id='+item.server_msg_id})
    return
  }
  if (socialConfigured && !['收藏','复制'].includes(action)) return
  if (action === '收藏' && socialConfigured) {
    if (!selectedMessageId.value) return uni.showToast({title:'请先选择真实消息',icon:'none'})
    try {
      await saveFavorite({kind:group.value?'group':'dm',reference_id:String(selectedMessageId.value),...(group.value?{group_id:group.value.id}:{})})
      uni.showToast({title:'已收藏到服务器',icon:'success'})
    } catch(error) { toastError(error) }
    return
  }
  if (action === '转发') openTool('forward')
  else if (action === '表情回应') panel.value = 'recent'
  else if (action === '复制' && selectedText.value && (!socialConfigured || (historyAccount===currentAccount() && liveMessages.value.some(row=>row.server_msg_id===selectedMessageId.value)))) uni.setClipboardData({ data: selectedText.value })
  else if (action === '引用回复' && !socialConfigured) {
    quote.value = selectedText.value
    panel.value = null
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
      <image v-if="showcase" class="thread-avatar" :src="demoAvatar" mode="aspectFill" />
      <image v-else-if="group?.avatar" class="thread-avatar" :src="group.avatar" mode="aspectFill" />
      <ChatAvatar v-else :label="group?.id === 'product' ? '研' : group?.name[0] || contact.slice(-1)" :color="group ? '#3796f6' : avatar" :size="38" />
      <view class="identity">
        <text class="name">{{ group ? group.name + (socialConfigured ? '' : ' (' + group.count + ')') : contact }}</text>
        <text class="presence"><text v-if="!socialConfigured && !group" class="online-dot" />{{ group ? (socialConfigured ? '真实群聊' : group.count + ' 位成员 · 置顶') : (socialConfigured ? '私聊' : '在线') }}</text>
      </view>
      <button v-for="(item, i) in (['phone', 'video', 'more'] as const)" :key="item"
        :aria-label="actions[i]" @click="openThreadAction(i)">
        <DesignIcon :name="item" :color="ink" />
      </button>
    </view>

    <view v-if="socialConfigured && loggedIn" class="gc-history-toolbar">
      <button id="gc-history-search-open" @click="openHistorySearch">查找聊天记录</button>
      <button id="gc-conversation-pin" :disabled="!pinReady || pinBusy" @click="togglePin">{{ pinReady ? (pinnedAt ? '取消置顶' : '置顶聊天') : '置顶状态加载中' }}</button>
      <button v-if="historyAnchor!==null" id="gc-history-latest" @click="returnLatestHistory">返回最新消息</button>
    </view>
    <view v-if="historySearchOpen" class="gc-history-overlay">
      <view class="gc-history-panel">
        <view class="gc-history-heading"><text>查找聊天记录</text><button @click="closeHistorySearch">关闭</button></view>
        <view class="gc-history-input"><input id="gc-history-keyword" :value="historySearchQuery" @input="updateHistorySearchInput" :disabled="historySearchBusy" confirm-type="search" placeholder="输入关键词" @confirm="confirmHistorySearch"/><button id="gc-history-submit" :disabled="historySearchBusy" @click="runHistorySearch(false)">搜索</button></view>
        <text v-if="historySearchError" id="gc-history-error">{{ historySearchError }}</text>
        <scroll-view scroll-y class="gc-history-results">
          <button v-for="row in historySearchRows" :key="row.server_msg_id" :id="'gc-history-result-'+row.server_msg_id" class="gc-history-result" :disabled="historySearchBusy" @click="locateHistoryResult(row)">
            <view class="gc-history-meta"><text>{{ row.sender_id }}</text><text>{{ new Date(row.created_at_ms).toLocaleString() }}</text></view><text>{{ row.body }}</text>
          </button>
          <text v-if="historySearchDone && !historySearchRows.length && !historySearchBusy">没有匹配的聊天记录</text>
          <button v-if="historySearchNext!==null" id="gc-history-more" :disabled="historySearchBusy" @click="runHistorySearch(true)">加载更多</button>
          <text v-if="historySearchBusy">加载中…</text>
        </scroll-view>
      </view>
    </view>
    <scroll-view class="messages" scroll-y :show-scrollbar="false" :scroll-into-view="scrollTarget" :aria-label="socialConfigured ? '真实聊天记录' : '模拟聊天记录'">
      <template v-if="socialConfigured">
        <view v-if="!loggedIn" class="date">
          <button @click="openAuthLogin()">请先登录真实账号</button>
        </view>
        <view v-for="item in liveMessages" :id="'live-'+item.server_msg_id" :key="item.server_msg_id"
          class="message-row" @longpress="selectMessage(item.body, item.server_msg_id)" @contextmenu.prevent="selectMessage(item.body, item.server_msg_id)" :class="item.sender_id === currentAccount() ? 'outgoing sent' : 'incoming sent'">
          <ChatAvatar v-if="item.sender_id !== currentAccount()" :label="item.sender_id[0]" color="#589cdd" :size="32" />
          <view class="bubble" :class="item.sender_id === currentAccount() ? 'reply' : 'first'">
            <text v-if="group && item.sender_id !== currentAccount()" class="presence">{{ item.sender_id }}</text>
            <text v-if="item.recalled_at_ms" class="recall-notice" :id="'recalled-'+item.server_msg_id">{{ item.sender_id === currentAccount() ? '你撤回了一条消息' : '对方撤回了一条消息' }}</text>
            <button v-else-if="item.attachment?.kind === 'image'" class="real-media-photo"
              :aria-label="'查看图片 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
              <image v-if="localMedia[item.attachment.id]" :src="localMedia[item.attachment.id]" mode="aspectFill"/>
              <text v-else>加载图片 · {{ item.attachment.filename }}</text>
            </button>
            <button v-else-if="item.attachment?.kind === 'voice'" class="real-media-voice"
              :aria-label="'播放语音 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
              <text class="play-symbol">{{ activeAudio === item.attachment.id ? 'Ⅱ' : '▶' }}</text>
              <view class="wave" aria-hidden="true"><text v-for="(height, index) in liveWave" :key="index" :style="{ height: height + 'px' }" /></view>
              <text class="sr-only">{{ activeAudio === item.attachment.id ? '停止播放' : '播放语音消息' }}</text>
            </button>
            <button v-else-if="item.attachment?.kind === 'file'" class="real-media-file"
              :aria-label="'下载文件 '+item.attachment.filename" @click="openLiveAttachment(item.attachment)">
              <text class="file-tag">文件</text>
              <view class="file-meta"><text>{{ item.attachment.filename }}</text>
                <text class="file-size">{{ (item.attachment.size_bytes / 1024).toFixed(1) }} KB · 点击下载</text>
              </view>
            </button>
            <view v-if="!item.recalled_at_ms && item.reply_to_id" class="real-reply-reference"><text class="reply-reference-title">引用回复</text><text class="reply-reference-body">{{ referencedLabel(item.reply_to_id) }}</text></view>
            <text v-if="!item.recalled_at_ms && item.body">{{ item.body }}</text>
            <text class="message-time">{{ shortTime(item.created_at_ms) }}</text>
          </view>
        </view>
        <view v-if="loggedIn && !liveMessages.length && !loading" class="date"><text>暂无消息，发送第一条消息吧</text></view>
      </template>
      <template v-else>
      <view class="date"><text>今天</text></view>
      <view class="message-row incoming">
        <image v-if="showcase" class="message-avatar" :src="demoAvatar" mode="aspectFill" />
        <ChatAvatar v-else :label="contact.slice(-1)" :color="avatar" :size="32" />
        <view class="bubble first" @longpress="selectMessage('周六的路线我整理好了。第一站去湖边，早一点光线最好。')" @contextmenu.prevent="selectMessage('周六的路线我整理好了。第一站去湖边，早一点光线最好。')">
          <text>周六的路线我整理好了。第一站去湖边，早一点光线最好。</text><text class="message-time">09:38</text>
        </view>
      </view>
      <view class="message-row incoming continued">
        <button class="photo" aria-label="查看湖景照片" @click="previewPhoto"
          @longpress="selectMessage('上次在湖边拍的')" @contextmenu.prevent="selectMessage('上次在湖边拍的')">
          <image :src="illustration" mode="aspectFill" />
          <view class="photo-caption"><text>上次在湖边拍的</text><text class="message-time">09:38</text></view>
        </button>
      </view>
      <view class="message-row outgoing">
        <view class="bubble reply" @longpress="selectMessage('太美了！那我们七点出发？')" @contextmenu.prevent="selectMessage('太美了！那我们七点出发？')">
          <view class="quote photo-quote">
            <view><text>{{ contact }}</text><text>上次在湖边拍的</text></view>
            <image :src="illustration" mode="aspectFill" aria-hidden="true" />
          </view>
          <text>太美了！那我们七点出发？</text><text class="message-time">09:39 <text class="checks">✓✓</text></text>
        </view>
      </view>
      <view class="message-row incoming">
        <image v-if="showcase" class="message-avatar" :src="demoAvatar" mode="aspectFill" />
        <ChatAvatar v-else :label="contact.slice(-1)" :color="avatar" :size="32" />
        <button class="bubble file" aria-label="查看湖畔徒步路线 PDF" @click="openSampleDocument">
          <view class="file-tag"><DesignIcon name="file" color="#875041" /></view>
          <view class="file-meta"><text>湖畔徒步路线.pdf</text><text class="file-size">PDF · 1 页</text></view>
          <DesignIcon class="file-open" name="chevron" :color="blue" />
        </button>
      </view>
      <view class="message-row incoming continued">
        <button class="bubble voice" :aria-pressed="playing" aria-label="播放演示语音消息" @click="playSample">
          <text class="play-symbol">{{ playing ? 'Ⅱ' : '▶' }}</text>
          <view class="voice-body">
            <view class="wave" aria-hidden="true">
              <text v-for="(height, index) in wave" :key="index"
                :class="{ played: index / wave.length < audioProgress }" :style="{ height: height + 'px' }" />
            </view>
            <text class="file-size">{{ playing ? '0:0' + Math.min(8, Math.floor(audioProgress * 8)) : '0:08' }}</text>
          </view>
          <text class="message-time">09:40</text>
        </button>
      </view>
      <view v-for="(message, i) in demoSent" :id="'sent-' + (i + 1)" :key="i" class="message-row outgoing sent">
        <view class="bubble reply" @longpress="selectMessage(message.body)" @contextmenu.prevent="selectMessage(message.body)">
          <view v-if="message.quote" class="quote"><text>引用回复</text><text>{{ message.quote }}</text></view>
          <text>{{ message.body }}</text><text class="message-time">{{ message.time }}</text>
        </view>
      </view>
      </template>
    </scroll-view>

    <view v-if="quote && !recording" class="draft-quote">
      <view class="quote"><text>引用回复</text><text>{{ quote }}</text></view>
      <button aria-label="取消引用" @click="quote = ''">×</button>
    </view>
    <view v-if="socialConfigured && replyTarget && !recording" class="real-reply-draft"><view class="reply-draft-content"><text class="reply-reference-title">回复消息（文字）</text><text class="reply-reference-body">{{ replyLabel(replyTarget) }}</text></view><button aria-label="取消真实引用" :disabled="sending" @click="clearReply">×</button></view>
    <view v-if="recording" class="recording">
      <text>正在真实录音 · 点击发送 / 取消</text>
      <view class="record-meter"><text v-for="i in 12" :key="i" /></view>
      <button aria-label="完成录音并发送语音" :disabled="sending" @click="finishRecording"><DesignIcon name="mic" color="white" /></button>
      <button class="cancel-record" aria-label="取消录音" @click="cancelRecording">取消</button>
    </view>
    <view v-else class="composer" :class="{ expanded: panel }">
      <button class="add-button" aria-label="附件" :aria-expanded="panel === 'attachments'" @click="togglePanel('attachments')">
        <!-- #ifdef APP-PLUS -->
        <text aria-hidden="true" style="font-size:24px;line-height:28px;">+</text>
        <!-- #endif -->
        <!-- #ifndef APP-PLUS -->
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        <!-- #endif -->
      </button>
      <view class="input-shell">
        <input v-model="draft" aria-label="输入消息" placeholder="输入消息" placeholder-style="color: #606f66"
          confirm-type="send" @confirm="send" @focus="panel = null">
        <button aria-label="表情" :aria-expanded="!!panel && panel !== 'attachments'" @click="togglePanel('recent')"><DesignIcon name="smile" :color="blue" /></button>
      </view>
      <button v-if="draft.trim()" class="primary" aria-label="发送" :disabled="sending" @click="send">
        <!-- #ifdef APP-PLUS -->
        <text aria-hidden="true" style="font-size:26px;line-height:30px;color:white;">↑</text>
        <!-- #endif -->
        <!-- #ifndef APP-PLUS -->
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
        <!-- #endif -->
      </button>
      <button v-else class="primary" aria-label="录制语音" :disabled="sending" @click="startRecording"><DesignIcon name="mic" color="white" /></button>
    </view>
    <view v-if="failedMedia && socialConfigured" class="retry-media">
      <text>附件已上传，但消息未确认发送</text>
      <button :disabled="sending" @click="retryFailedMedia">重试发送</button>
    </view>
    <ChatComposerPanel v-if="panel" :panel="panel" @change="panel = $event"
      @select="draft += $event" @attachment="chooseMedia" @browser-file="onBrowserFile" />
    <view v-if="messageMenu" class="message-actions" @click.self="messageMenu = false">
      <view class="message-actions-inner">
        <view class="selected-message">{{ selectedText || '消息操作' }}</view>
        <view class="action-grid">
          <button v-for="item in (socialConfigured ? (selectedRealMessage() && !selectedRealMessage()?.recalled_at_ms ? (selectedText ? ['收藏','复制','转发'] : ['收藏','转发']) : []) : messageActions)" :key="item" @click="handleAction(item)"><DesignIcon :name="(['smile','bookmark','grid','more'] as const)[messageActions.indexOf(item)]" :color="blue" />{{ item }}</button>
        </view>
        <view v-if="!socialConfigured || selectedMessageId" class="message-options"><button v-if="!socialConfigured || (selectedRealMessage() && !selectedRealMessage()?.recalled_at_ms)" :disabled="sending || mutationBusy" @click="handleAction('引用回复')">引用回复</button><button v-if="!socialConfigured || mayRecall(selectedRealMessage())" :disabled="mutationBusy || sending" id="gc-message-recall" @click="handleAction('撤回')">撤回</button><button v-if="!socialConfigured || selectedRealMessage()" :disabled="mutationBusy || sending" id="gc-message-delete" @click="handleAction('删除')">删除</button></view>
      </view>
    </view>
    <PhoneStatus bottom />
  </view>
</template>


<style scoped lang="scss">
.gc-history-toolbar{display:flex;flex-shrink:0;padding:4px 12px;gap:8px;background:#fff}
.gc-history-toolbar button,.gc-history-heading button,.gc-history-input button{font-size:13px;color:#2563eb;background:#eef4ff;margin:0;padding:4px 10px;line-height:24px}
.gc-history-overlay{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;padding:14px}
.gc-history-panel{background:white;width:100%;height:72vh;border-radius:12px;padding:14px;display:flex;flex-direction:column;box-sizing:border-box;gap:10px}
.gc-history-heading,.gc-history-input,.gc-history-meta{display:flex;align-items:center;justify-content:space-between;gap:8px}
.gc-history-input input{flex:1;min-width:0;background:#f2f4f7;border-radius:6px;padding:8px}
.gc-history-results{flex:1;min-height:0}
.gc-history-result{display:block;width:100%;text-align:left;white-space:normal;font-size:14px;line-height:1.5;background:white;border-bottom:1px solid #e5e7eb;padding:10px;margin:0}
.gc-history-meta{font-size:11px;color:#64748b;margin-bottom:4px}

.recall-notice { color:#657269;font-size:12px;line-height:1.5; }
.real-reply-reference { display:flex;flex-direction:column;gap:3px;padding:6px 8px;margin-bottom:6px;border-left:3px solid #7b9388;background:#00000008;border-radius:5px;max-width:100%; }
.reply-reference-title { font-size:11px;opacity:.75; }
.reply-reference-body { font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.real-reply-draft { flex-shrink:0;display:flex;align-items:center;gap:8px;padding:8px 12px;background:#f0f4f2;color:#243955;border-top:1px solid #dbe3df; }
.reply-draft-content { flex:1;min-width:0;display:flex;flex-direction:column;gap:4px; }
.real-reply-draft button { width:36px;height:36px;line-height:36px;padding:0;font-size:20px; }

.thread {
  --toolbar: #fdfdfa;
  --nav: #fdfdfa;
  --canvas: #f4f4ee;
  --paper: #fff;
  --ink: #20352f;
  --muted: #586a61;
  --line: #dce2da;
  --accent: #275b4d;
  --accent-text: #d2e8dd;
  --gutter: 16px;
  --target: 44px;
  --bubble-radius: 16px;
  display: flex;
  position: relative;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  max-width: 480px;
  padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);
  box-sizing: border-box;
  margin: auto;
  overflow: hidden;
  background: var(--canvas);
  color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif;
}
button {
  box-sizing: border-box;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 0;
  background: transparent;
  border: 0;
  color: inherit;
  line-height: normal;
  cursor: pointer;
  transition: background-color 140ms ease, opacity 140ms ease;
  &::after { border: 0; }
  &:focus-visible { outline: 2px solid #578374; outline-offset: -3px; }
  &:active { opacity: .75; }
  &[disabled] { opacity: .45; }
}
.thread-header {
  background: var(--toolbar);
  border-bottom: 1px solid var(--line);
  display: flex;
  align-items: center;
  flex: 0 0 64px;
  padding: 0 9px 0 7px;
  button { width: var(--target); height: var(--target); border-radius: 12px; }
  .design-icon { width: 23px; height: 23px; }
  .back { margin-right: 2px; }
  .back .design-icon { transform: scaleX(-1); }
}
.thread-avatar { width: 42px; height: 42px; flex: none; border-radius: 50%; }
.identity { display: flex; flex: 1; flex-direction: column; min-width: 0; padding: 0 8px 0 10px; }
.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 17px; font-weight: 680; line-height: 25px; }
.presence { font-size: 11px; line-height: 17px; color: var(--muted); }
.online-dot { width: 6px; height: 6px; display: inline-block; margin: 0 5px 1px 0; border-radius: 50%; background: #518764; }
.messages { flex: 1 1 0; min-height: 0; height: 0; }
.date {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin: 18px 0 14px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 580;
  &::before, &::after { content: ''; height: 1px; width: 22px; background: var(--line); }
  button { min-height: 32px; font-size: 13px; }
}
.message-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0 var(--gutter);
  margin: 0 0 12px;
}
.message-row.continued { padding-left: calc(var(--gutter) + 40px); margin-top: -6px; }
.message-avatar { width: 32px; height: 32px; border-radius: 50%; flex: none; }
.outgoing { justify-content: flex-end; }
.bubble, .photo {
  border: 1px solid var(--line);
  border-radius: var(--bubble-radius);
  background: var(--paper);
  max-width: min(100% - 40px, 278px);
  font-size: 14px;
  line-height: 22px;
  text-align: left;
  overflow-wrap: anywhere;
  box-sizing: border-box;
}
.first { padding: 9px 12px 6px; border-top-left-radius: 5px; }
.reply {
  padding: 8px 12px 6px;
  color: white;
  background: var(--accent);
  border-color: var(--accent);
  border-top-right-radius: 5px;
  min-width: min(240px, 100%);
  .message-time { color: var(--accent-text); }
}
.quote {
  display: flex;
  flex-direction: column;
  gap: 1px;
  border-left: 2px solid #91bdaa;
  border-radius: 3px;
  background: #ffffff15;
  padding: 4px 8px;
  margin-bottom: 5px;
  color: var(--accent-text);
  font-size: 11px;
  line-height: 17px;
  text:first-child { font-weight: 680; }
  text:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
.photo-quote {
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  view { display: grid; min-width: 0; }
  image { width: 34px; height: 34px; border-radius: 5px; flex: none; margin-left: 8px; }
}
.message-time {
  display: block;
  font: 500 10px/15px system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  text-align: right;
  white-space: nowrap;
}
.checks { margin-left: 3px; letter-spacing: -3px; padding-right: 3px; }
.photo {
  display: block;
  width: 264px;
  max-width: 100%;
  padding: 4px;
  overflow: hidden;
  image { display: block; width: 100%; height: 166px; border-radius: 11px; }
}
.photo-caption { display: flex; align-items: baseline; justify-content: space-between; padding: 5px 7px 3px; font-size: 12px; }
.file, .real-media-file {
  display: flex;
  justify-content: flex-start;
  gap: 9px;
  min-height: 66px;
  padding: 8px 10px;
  width: 264px;
}
.file-tag {
  background: #f5e9e2;
  color: #875041;
  border-radius: 9px;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  flex: none;
  font-size: 10px;
  .design-icon { width: 22px; height: 22px; }
}
.file-meta { display: grid; flex: 1; gap: 2px; min-width: 0; line-height: 19px; font-weight: 570; }
.file-size { color: var(--muted); font: 500 11px/15px system-ui, sans-serif; }
.file-open { width: 16px; height: 16px; }
.voice, .real-media-voice {
  justify-content: flex-start;
  width: 264px;
  gap: 9px;
  padding: 8px 10px;
  max-width: 100%;
  .message-time { align-self: flex-end; margin-left: auto; }
}
.play-symbol {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: #e3eee7;
  color: var(--accent);
  font: 600 13px/1 system-ui, sans-serif;
}
.voice-body { display: grid; min-width: 0; flex: 1; gap: 1px; }
.wave { display: flex; height: 32px; align-items: center; gap: 2px; color: #6b9383; }
.wave text { width: 2px; min-width: 1px; border-radius: 2px; background: currentColor; }
.wave text.played { background: #275b4d; }
.real-media-photo { width: 100%; display: block; overflow: hidden; text-align: left; }
.real-media-photo image { width: 100%; height: 150px; display: block; border-radius: 8px; }
.file, .real-media-file, .real-media-voice { max-width: 100%; }
.file { flex-shrink: 1; min-width: 0; }
.real-media-file, .real-media-voice { color: var(--ink); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.composer, .recording {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 13px 8px;
  background: var(--toolbar);
  border-top: 1px solid var(--line);
  button { height: var(--target); width: var(--target); border-radius: 13px; }
  .design-icon { width: 22px; height: 22px; }
  svg { width: 21px; height: 21px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
  .primary { background: var(--accent); color: white; }
  .add-button { color: var(--accent); background: #eaf0e9; }
}
.input-shell {
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 13px;
  background: #f6f7f2;
  padding-left: 12px;
  &:focus-within { border-color: #769588; }
  input { background: transparent; flex: 1; min-width: 0; font-size: 14px; color: var(--ink); }
}
.draft-quote {
  display: flex;
  padding: 6px 13px 0;
  align-items: center;
  background: var(--toolbar);
  .quote { min-width: 0; flex: 1; color: var(--accent); background: #eaf0e9; }
  button { width: var(--target); height: var(--target); font-size: 23px; }
}
.recording { font-size: 13px; justify-content: space-between; button:first-of-type { background: var(--accent); } }
.record-meter {
  display: flex;
  align-items: center;
  gap: 3px;
  text { width: 2px; height: 10px; background: var(--accent); border-radius: 2px; }
  text:nth-child(3n) { height: 20px; }
  text:nth-child(2n) { height: 14px; }
}
.retry-media {
  background: var(--toolbar);
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 13px;
  font-size: 12px;
  button { min-height: var(--target); color: var(--accent); }
}
.message-actions {
  position: absolute;
  z-index: 20;
  inset: 0;
  display: flex;
  align-items: flex-end;
  background: #15271e55;
}
.message-actions-inner {
  width: 100%;
  padding: 16px 16px max(20px, env(safe-area-inset-bottom));
  border-radius: 20px 20px 0 0;
  box-sizing: border-box;
  background: var(--toolbar);
}
.selected-message { margin-bottom: 9px; padding: 12px; border-radius: 10px; background: #eef2eb; overflow-wrap: anywhere; }
.action-grid, .message-options { display: flex; }
.action-grid button, .message-options button { flex: 1; min-height: var(--target); font-size: 12px; gap: 3px; }
.action-grid .design-icon { width: 19px; height: 19px; }
.message-options { border-top: 1px solid var(--line); }
.thread :deep(.panel) {
  flex-shrink: 0;
  background: #f6f7f2;
  border-top: 1px solid var(--line);
  overscroll-behavior: contain;
}
.thread :deep(.panel-attachments) { padding: 12px var(--gutter); }
.thread :deep(.panel-tabs button) { color: var(--muted); }
.thread :deep(.panel-tabs .active) { background: #e3eee7; color: var(--accent); }
.thread :deep(.attachment-grid) {
  gap: 6px 8px;

  button {
    min-height: 68px;
    gap: 4px;
    border: 0;
    background: transparent;
    color: var(--muted);
    font-size: 11px;
    font-weight: 500;

    > view:first-child,
    > uni-view:first-child {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      background: var(--paper) !important;
    }

    .design-icon {
      width: 20px;
      height: 20px;
      color: var(--accent) !important;
    }

    &:active > view:first-child,
    &:active > uni-view:first-child {
      background: var(--line) !important;
    }
  }
}
.thread :deep(.panel-heading button), .thread :deep(.pages text) { color: var(--accent); }
.thread :deep(.emoji-grid button) { min-height: var(--target); border-radius: 9px; }
.thread :deep(.emoji-grid button:focus-visible),
.thread :deep(.panel-tabs button:focus-visible),
.thread :deep(.attachment-grid button:focus-within) { outline: 2px solid #578374; outline-offset: -2px; }
@media (max-width: 359px) {
  .thread :deep(.recent) { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
.thread :deep(.panel .hint) { color: var(--muted); }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }
</style>
