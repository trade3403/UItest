<script setup lang="ts">
import { screenUrl } from '../screen-data'
import { nextTick, ref } from 'vue'
import { onLoad, onShow, onHide, onUnload, onBackPress } from '@dcloudio/uni-app'
import ChatComposerPanel, { type ComposerPanel } from '../components/ChatComposerPanel.vue'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import { findGroup } from '../group-data'
import PhoneStatus from '../components/PhoneStatus.vue'
import {
  socialConfigured, currentAccount, socialErrorText, loadPrivateHistory,
  loadGroupHistory, sendPrivateMessage, sendGroupMessage, loadGroups, loadFriends, saveFavorite,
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
import { retainedGroupCall, ownsRetainedGroupCall, restoreRetainedGroupCall, retainedRecordCommand } from '../services/retained-group-call'

// Keep the original retained page as media owner; this overlay is UI only.
const floatClock=ref(Date.now())
const floatLeft=ref(0),floatTop=ref(100)
const floatWidth=132,floatInset=12
const previewLoads=ref(0),previewErrors=ref(0)
function floatHeight(){return retainedGroupCall.media==='video'?184:54}
function previewFresh(){return !!retainedGroupCall.previewSrc&&floatClock.value-retainedGroupCall.previewAt<2500}
function previewLoaded(){previewLoads.value++}
function previewFailed(){previewErrors.value++}
let floatTimer:ReturnType<typeof setInterval>|undefined
let floatDrag:{x:number;y:number;left:number;top:number;moved:boolean}|null=null
let suppressFloatClickUntil=0
function floatBounds(){
  const w=uni.getSystemInfoSync()
  return {maxX:Math.max(floatInset,w.windowWidth-floatWidth-floatInset),maxY:Math.max(floatInset,w.windowHeight-floatHeight()-floatInset)}
}
function clampFloat(){
  const b=floatBounds()
  floatLeft.value=Math.max(floatInset,Math.min(b.maxX,floatLeft.value))
  floatTop.value=Math.max(floatInset,Math.min(b.maxY,floatTop.value))
}
function showFloat(){
  if(floatTimer)clearInterval(floatTimer)
  floatClock.value=Date.now()
  if(!floatLeft.value)floatLeft.value=floatBounds().maxX
  clampFloat()
  floatTimer=setInterval(()=>{floatClock.value=Date.now();clampFloat()},1000)
}
function hideFloat(){
  if(floatTimer)clearInterval(floatTimer)
  floatTimer=undefined;floatDrag=null
}
function floatTime(){
  const sec=Math.max(0,Math.floor((floatClock.value-retainedGroupCall.startedAt)/1000))
  return [Math.floor(sec/60),sec%60].map(n=>String(n).padStart(2,'0')).join(':')
}
function floatTouchStart(e:any){
  const p=e.touches?.[0]||e.changedTouches?.[0];if(!p)return
  const x=Number(p.clientX??p.pageX),y=Number(p.clientY??p.pageY)
  if(!Number.isFinite(x)||!Number.isFinite(y))return
  floatDrag={x,y,left:floatLeft.value,top:floatTop.value,moved:false}
}
function floatTouchMove(e:any){
  const p=e.touches?.[0]||e.changedTouches?.[0],d=floatDrag;if(!p||!d)return
  const x=Number(p.clientX??p.pageX),y=Number(p.clientY??p.pageY)
  if(!Number.isFinite(x)||!Number.isFinite(y))return
  const dx=x-d.x,dy=y-d.y
  if(!d.moved&&Math.hypot(dx,dy)<7)return
  d.moved=true;floatLeft.value=d.left+dx;floatTop.value=d.top+dy;clampFloat()
}
function floatTouchEnd(){
  const d=floatDrag;floatDrag=null
  if(!d?.moved)return
  const b=floatBounds();floatLeft.value=floatLeft.value<(b.maxX+floatInset)/2?floatInset:b.maxX
  suppressFloatClickUntil=Date.now()+450
}
function floatRestore(){
  if(Date.now()<suppressFloatClickUntil)return
  restoreRetainedGroupCall()
}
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
const recordBusy=ref(false)
let recordMode:'native'|'shared'|null=null
let recordEpoch=0
function cancelActiveRecording(){
  recordEpoch++
  const mode=recordMode;recordMode=null;recording.value=false
  if(mode==='shared')void retainedRecordCommand('record-cancel').catch(()=>{})
  else if(mode==='native')cancelVoiceCapture()
}
const messageMenu = ref(false)
const messageActions = ['表情回应', '收藏', '复制', '转发']
const selectedMessage = ref<ChatMessage | null>(null)
let selectedAccount = ''
let selectedConversation = ''
const favoriteBusy = ref(false)
function conversationKey() { return group.value ? 'group:'+group.value.id : 'dm:'+contact.value }
function closeMessageMenu() {
  messageMenu.value = false
  selectedMessage.value = null
  selectedAccount = ''
  selectedConversation = ''
}
function selectLiveMessage(item: ChatMessage) {
  if (!currentAccount() || !liveMessages.value.some(row => row.server_msg_id === item.server_msg_id)) return
  selectedMessage.value = item
  selectedAccount = currentAccount()
  selectedConversation = conversationKey()
  messageMenu.value = true
}
function availableMessageActions() {
  if (!socialConfigured) return messageActions
  const item=selectedRealMessage()
  return item && !item.recalled_at_ms ? (item.body ? ['收藏','复制','转发'] : ['收藏','转发']) : []
}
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
let invalidGroupRoute = false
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
  return liveMessages.value.find(row=>row.server_msg_id===selectedMessage.value?.server_msg_id)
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
    if(!current || current.recalled_at_ms){closeMessageMenu()}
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
  if (!routeReady || invalidGroupRoute) return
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
    closeMessageMenu()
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
  showFloat()
  if (!routeReady || invalidGroupRoute) return
  void refreshRealMessages()
  void refreshPin()
  stopPolling()
  if (socialConfigured) poller = setInterval(() => { void refreshRealMessages() }, 5000)
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
})
onHide(() => {
  resetPin()
  closeHistorySearch();historyAnchor.value=null;historyGeneration++;replaceHistory([])
  closeMessageMenu()
  hideFloat()
  stopPolling()
  mediaAudio?.stop()
  activeAudio.value = ''
  cancelActiveRecording()
})
onUnload(() => {
  closeHistorySearch();historyAnchor.value=null
  historyGeneration++
  closeMessageMenu()
  hideFloat()
  stopPolling()
  mediaAudio?.destroy()
  mediaAudio = null
  cancelActiveRecording()
  for (const url of Object.values(localMedia.value)) releaseTemporaryMedia(url)
  localMedia.value = {}
})
function shortTime(ms: number): string {
  const d = new Date(ms)
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
}
onLoad(options => {
  if (options?.contact) contact.value = options.contact
  if (options?.group) {
    if (/^[a-f0-9]{32}$/.test(options.group)) {
      group.value = { id: options.group, name: '群聊', note: '真实群聊', count: 0, color: '#589cdd' }
    } else if (socialConfigured) {
      invalidGroupRoute = true
      uni.showToast({ title: '群组无效，请从我的群组重新进入', icon: 'none' })
      uni.redirectTo({ url: '/pages/chat-groups?mode=list' })
      return
    } else {
      group.value = findGroup(options.group)
    }
  }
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
const actions = ['语音通话', '视频通话', '聊天设置']

async function openThreadAction(index: number) {
  if (index === 2) return showActions()
  if (ownsRetainedGroupCall()) { restoreRetainedGroupCall(); return }
  if (group.value) {
    if (!socialConfigured || !currentAccount()) {
      uni.showToast({ title: '请先登录真实账号', icon: 'none' })
      return
    }
    if (invalidGroupRoute || !/^[a-f0-9]{32}$/.test(group.value.id)) {
      uni.showToast({ title: '群组无效，请从我的群组重新进入', icon: 'none' })
      return
    }
    uni.navigateTo({ url: '/pages/group-call-live?group=' + encodeURIComponent(group.value.id)
      + '&media=' + (index === 0 ? 'voice' : 'video') })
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
const switchOpen=ref(false)
const switchBusy=ref(false)
const switchRows=ref<{key:string;title:string;target:string;group:boolean}[]>([])
async function openCallConversations(){
  if(!ownsRetainedGroupCall()||!retainedGroupCall.minimized||switchBusy.value)return
  switchOpen.value=true;switchBusy.value=true
  const account=currentAccount()
  try{
    const [friends,groups]=await Promise.all([loadFriends(),loadGroups()])
    if(account!==currentAccount()||!ownsRetainedGroupCall())return
    switchRows.value=[
      ...friends.map(f=>({key:'u:'+f.username,title:f.username,target:f.username,group:false})),
      ...groups.map(g=>({key:'g:'+g.id,title:g.name,target:g.id,group:true})),
    ]
  }catch(e){toastError(e)}finally{switchBusy.value=false}
}
function switchCallConversation(row:{target:string;group:boolean}){
  if(!ownsRetainedGroupCall()||!retainedGroupCall.minimized||recordBusy.value||sending.value)return
  switchOpen.value=false
  if(row.group?group.value?.id===row.target:!group.value&&contact.value===row.target)return
  cancelActiveRecording()
  // Replace only the chat above the retained call, not the call itself.
  uni.redirectTo({url:'/pages/chat-single?'+(row.group?'group=':'contact=')+encodeURIComponent(row.target),fail:()=>uni.showToast({title:'切换会话失败',icon:'none'})})
}
onBackPress(event=>{
  // Programmatic navigateBack restores the retained media owner; intercept hardware back only.
  if(event.from==='navigateBack')return false
  if(!ownsRetainedGroupCall()||!retainedGroupCall.minimized)return false
  if(switchOpen.value)switchOpen.value=false
  else void openCallConversations()
  return true
})
function back() {
  if(ownsRetainedGroupCall()&&retainedGroupCall.minimized){void openCallConversations();return}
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
  if(recordBusy.value||recording.value||sending.value)return
  recordBusy.value=true
  const epoch=++recordEpoch
  const mode=ownsRetainedGroupCall()?'shared':'native'
  recordMode=mode
  try {
    if(mode==='shared')await retainedRecordCommand('record-start')
    else await startVoiceCapture()
    if(epoch!==recordEpoch){
      if(mode==='shared')await retainedRecordCommand('record-cancel').catch(()=>{})
      else cancelVoiceCapture()
      return
    }
    panel.value = null
    recording.value = true
  } catch (error) { recordMode=null;toastError(error) }
  finally{recordBusy.value=false}
}
async function finishRecording() {
  if (!recording.value||recordBusy.value) return
  recordBusy.value=true
  const mode=recordMode,epoch=recordEpoch
  try {
    let voice:PickedAttachment|null=null
    if(mode==='shared'){
      const result=await retainedRecordCommand('record-finish')
      if(!result||!['audio/wav'].includes(result.mime)||typeof result.src!=='string'||result.src.length>500000||!/^data:audio\/wav;base64,/.test(result.src))throw new Error('通话录音格式无效')
      const bytes=uni.base64ToArrayBuffer(result.src.split(',')[1])
      if(!bytes.byteLength||bytes.byteLength!==result.bytes||bytes.byteLength>350000)throw new Error('通话录音大小无效')
      voice={kind:'voice',filename:'call-voice-'+Date.now()+'.wav',contentType:result.mime,bytes}
    }else if(mode==='native')voice=await finishVoiceCapture()
    if(epoch!==recordEpoch)return
    recordMode=null;recording.value=false
    if (voice) await sendMedia(voice)
  } catch (error) {
    cancelActiveRecording();toastError(error)
  } finally {recordBusy.value=false}
}
function cancelRecording() {
  cancelActiveRecording()
}

async function handleAction(action: string) {
  if (socialConfigured) {
    const item = selectedRealMessage()
    const account = selectedAccount
    const conversation = selectedConversation
    const groupId = group.value?.id
    closeMessageMenu()
    if (!item || !account || account !== currentAccount() || conversation !== conversationKey() ||
        !liveMessages.value.some(row => row.server_msg_id === item.server_msg_id)) {
      return uni.showToast({title:'请重新选择真实消息',icon:'none'})
    }
    if(mutationBusy.value)return
    if(action==='撤回' || action==='删除') {await applyMessageMutation(action==='撤回'?'recall':'delete',item);return}
    if(item.recalled_at_ms)return
    if (action === '引用回复') {
      chooseReply(item)
    } else if (action === '转发') {
      uni.navigateTo({url:'/pages/chat-tools?mode=forward&source_kind='+(groupId?'group':'dm')+'&source_id='+encodeURIComponent(groupId||contact.value)+'&message_id='+item.server_msg_id})
    } else if (action === '复制' && item.body) {
      uni.setClipboardData({data:item.body,fail:()=>uni.showToast({title:'复制失败',icon:'none'})})
    } else if (action === '收藏' && !favoriteBusy.value) {
      favoriteBusy.value = true
      try {
        await saveFavorite({kind:groupId?'group':'dm',reference_id:String(item.server_msg_id),...(groupId?{group_id:groupId}:{})})
        if (currentAccount() === account) uni.showToast({title:'已收藏到服务器',icon:'success'})
      } catch (error) {
        if (currentAccount() === account) toastError(error)
      } finally { favoriteBusy.value = false }
    }
    return
  }
  closeMessageMenu()
  if (action === '转发') openTool('forward')
  else if (action === '表情回应') panel.value = 'recent'
  else if (action === '复制') uni.setClipboardData({data:'好的，下午确认方案。'})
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
      <ChatAvatar v-else :label="group?.id === 'product' ? '研' : group?.name[0] || contact.slice(-1)" :color="group ? '#3796f6' : avatar" :size="38" />
      <view class="identity">
        <text class="name">{{ group ? group.name + (socialConfigured ? '' : ' (' + group.count + ')') : contact }}</text>
        <text class="presence"><text class="online-dot" />{{ group ? (socialConfigured ? '真实群聊' : group.count + ' 位成员 · 置顶') : (socialConfigured ? '真实私聊' : '在线 · 端到端加密') }}</text>
      </view>
      <button v-for="(item, i) in (['phone', 'video', 'more'] as const)" :key="item"
        :aria-label="actions[i]" @click="openThreadAction(i)">
        <DesignIcon :name="item" :color="ink" />
      </button>
    </view>

    <button v-if="ownsRetainedGroupCall() && retainedGroupCall.minimized" id="gc-group-call-restore" class="retained-call-banner" :class="{'voice-float':retainedGroupCall.media==='voice','video-float':retainedGroupCall.media==='video'}" :style="{left:floatLeft+'px',top:floatTop+'px'}" @touchstart="floatTouchStart" @touchmove.stop.prevent="floatTouchMove" @touchend="floatTouchEnd" @touchcancel="floatTouchEnd" @click="floatRestore"><template v-if="retainedGroupCall.media==='video'"><image v-if="previewFresh()" id="gc-group-video-preview" class="float-preview" :src="retainedGroupCall.previewSrc" mode="aspectFill" @load="previewLoaded" @error="previewFailed"/><view v-else class="float-preview float-placeholder">等待视频画面</view><text class="float-caption">视频 · {{ floatTime() }}</text></template><template v-else><text>群语音通话中</text><text id="gc-group-float-time">{{ floatTime() }}</text></template></button>
    <view v-if="switchOpen && ownsRetainedGroupCall()" class="call-switch-list" id="gc-call-conversations"><view class="call-switch-heading"><text>切换聊天 · 通话保持中</text><button id="gc-call-switch-close" @click="switchOpen=false">关闭</button></view><scroll-view scroll-y class="call-switch-scroll"><text v-if="switchBusy">加载会话…</text><button v-for="row in switchRows" :key="row.key" :id="'gc-call-switch-'+row.key.replace(':','-')" @click="switchCallConversation(row)">{{ row.group?'群聊 · ':'好友 · ' }}{{ row.title }}</button><text v-if="!switchBusy && !switchRows.length">暂无好友或群组</text></scroll-view></view>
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
          class="message-row" @longpress="selectLiveMessage(item)" @contextmenu.prevent="selectLiveMessage(item)" :class="item.sender_id === currentAccount() ? 'outgoing sent' : 'incoming sent'">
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
              <DesignIcon name="mic" :color="blue" />
              {{ activeAudio === item.attachment.id ? '停止播放' : '播放语音消息' }}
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

    <view v-if="socialConfigured && replyTarget && !recording" class="real-reply-draft"><view class="reply-draft-content"><text class="reply-reference-title">回复消息（文字）</text><text class="reply-reference-body">{{ replyLabel(replyTarget) }}</text></view><button aria-label="取消真实引用" :disabled="sending" @click="clearReply">×</button></view>
    <view v-if="recording" class="recording">
      <text>正在真实录音 · 点击发送 / 取消</text>
      <view class="record-meter"><text v-for="i in 12" :key="i" /></view>
      <button id="gc-voice-record-send" aria-label="完成录音并发送语音" :disabled="sending||recordBusy" @click="finishRecording"><DesignIcon name="mic" color="white" /></button>
      <button id="gc-voice-record-cancel" class="cancel-record" aria-label="取消录音" @click="cancelRecording">取消</button>
    </view>
    <view v-else class="composer" :class="{ expanded: panel }">
      <button id="gc-voice-record-start" aria-label="开始真实语音录制" :disabled="sending||recordBusy" @click="startRecording"><DesignIcon name="mic" :color="ink" /></button>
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
      @select="draft += $event" @attachment="chooseMedia" @browser-file="onBrowserFile" />
    <view v-if="messageMenu" class="message-actions" @click.self="closeMessageMenu">
      <view class="message-actions-inner">
        <view class="selected-message">{{ socialConfigured ? (selectedMessage?.body || selectedMessage?.attachment?.filename || '消息操作') : '好的，下午确认方案。' }}</view>
        <view class="action-grid">
          <button v-for="item in availableMessageActions()" :key="item" @click="handleAction(item)"><DesignIcon :name="(['smile','bookmark','grid','more'] as const)[messageActions.indexOf(item)]" :color="blue" />{{ item }}</button>
        </view>
        <view v-if="!socialConfigured || selectedMessage" class="message-options"><button v-if="!socialConfigured || (selectedRealMessage() && !selectedRealMessage()?.recalled_at_ms)" :disabled="sending || mutationBusy" @click="handleAction('引用回复')">引用回复</button><button v-if="!socialConfigured || mayRecall(selectedRealMessage())" :disabled="mutationBusy || sending" id="gc-message-recall" @click="handleAction('撤回')">撤回</button><button v-if="!socialConfigured || selectedRealMessage()" :disabled="mutationBusy || sending" id="gc-message-delete" @click="handleAction('删除')">删除</button></view>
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

.retained-call-banner.video-float{position:fixed;z-index:1000;width:132px;height:184px;margin:0;padding:0;display:flex;flex-direction:column;justify-content:center;gap:0;box-shadow:0 4px 16px #0003;touch-action:none;box-sizing:border-box;border-radius:14px;overflow:hidden;background:#17231f}
.float-preview{width:132px;height:154px;flex-shrink:0;pointer-events:none;background:#263a30}.float-placeholder{display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px}.float-caption{height:30px;line-height:30px;color:white;font-size:12px;pointer-events:none}
.retained-call-banner.voice-float{position:fixed;z-index:1000;width:132px;height:54px;margin:0;padding:5px 8px;display:flex;flex-direction:column;justify-content:center;gap:1px;box-shadow:0 4px 16px #0003;touch-action:none;box-sizing:border-box;border-radius:14px}
.retained-call-banner{display:flex;align-items:center;justify-content:space-between;flex-shrink:0;min-height:44px;margin:4px 12px;padding:0 12px;background:#275b4d;color:white;font-size:13px;border-radius:10px;line-height:20px}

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
.message-row { display: flex; align-items: flex-start; gap: 12px; padding: 0 8px 0 12px; }
.incoming .chat-avatar { margin-top: 4px; }
.outgoing { justify-content: flex-end; }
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
.real-media-voice, .real-media-file { display: flex; gap: 8px; align-items: center; max-width: 100%; padding: 8px; font-size: 12px; text-align: left; color: #285a9b; }
.real-media-file .file-meta { min-width: 0; overflow-wrap: anywhere; }
.retry-media { display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; background: #fff4da; color: #8a5a10; font-size: 12px; }
.retry-media button { padding: 5px 10px; border-radius: 7px; background: #2563eb; color: white; }
</style>

<style scoped>
.call-switch-list{position:fixed;inset:70px 12px 70px;z-index:900;background:#fff;border:1px solid #dce2da;border-radius:14px;box-shadow:0 4px 24px #0003;display:flex;flex-direction:column;padding:12px}.call-switch-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:15px;font-weight:600}.call-switch-heading button{margin:0;font-size:13px;min-height:44px}.call-switch-scroll{flex:1;min-height:0}.call-switch-scroll button{display:block;width:100%;text-align:left;min-height:48px;margin:4px 0;font-size:14px;background:#f4f7f5;color:#20352f}
</style>
