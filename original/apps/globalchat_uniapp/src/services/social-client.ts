import { utf8ByteLength } from './utf8-byte-length'
/**
 * Phase 1 real social transport for the original 73-screen uni-app.
 * No fallback to fake success, no public gateway hardcoded, no persisted secrets.
 * Set VITE_GLOBALCHAT_API_ORIGIN to a reviewed HTTPS Rust account API origin.
 */
export interface SocialFriend { username: string; since_ms: number; remark?: string }
export interface FriendRequest {
  id: string; username: string; message: string; state: string; created_at_ms: number
}
export interface GroupSummary {
  id: string; name: string; owner: string; unread_count: number; read_through_id: number
}
export interface GroupJoinRequest {
  id: string; group_id: string; group_name: string; username: string; created_at_ms: number
}
export interface GroupOutgoingRequest {
  id: string; group_id: string; group_name: string; state: string; created_at_ms: number
}
export interface GroupInvitation {
  id: string; group_id: string; group_name: string; owner: string; created_at_ms: number
}
export type AttachmentKind = 'image' | 'file' | 'voice'
export interface ChatAttachment {
  id: string; filename: string; kind: AttachmentKind; content_type: string; size_bytes: number
}
export interface ChatMessage {
  server_msg_id: number; sender_id: string; client_msg_id: string;
  body: string; created_at_ms: number; recipient_id?: string;
  attachment?: ChatAttachment | null
  reply_to_id?: number | null
  recalled_at_ms?: number | null
}
export interface AccountProfile {
  username: string; display_name: string; bio: string; region: string;
  avatar: ChatAttachment | null; updated_at_ms: number;
  stats: { friends: number; groups: number; moments: number }
}
export interface MessagePage { messages: ChatMessage[]; next_before: number | null }
export interface MomentComment {
  id: string; author: string; body: string; created_at_ms: number
}
export interface Moment {
  id: string; author: string; body: string; created_at_ms: number;
  images: ChatAttachment[]; likes_count: number; liked_by_me: boolean;
  comments: MomentComment[]
}
export interface LiveConversation {
  peer: string; last_message: ChatMessage; unread_count: number; read_through_id: number
}
export type Decision = 'accept' | 'reject'

const rawOrigin = (import.meta.env.VITE_GLOBALCHAT_API_ORIGIN || '').trim()
function validOrigin(value: string): string {
  if (!value) return ''
  try {
    const url = new URL(value)
    // Explicit CI-only loopback origin; production builds still require HTTPS.
    const isolatedRunner = import.meta.env.VITE_GLOBALCHAT_ISOLATED_RUNNER === '1'
      && url.origin === 'http://127.0.0.1:8788'
    if ((!isolatedRunner && url.protocol !== 'https:') || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash) return ''
    return url.origin
  } catch { return '' }
}
export const socialApiOrigin = validOrigin(rawOrigin)
export const socialConfigured = !!socialApiOrigin
const ACCOUNT = /^[a-z0-9_]{3,32}$/
const GROUP_ID = /^[a-f0-9]{32}$/
const ID = /^[a-f0-9]{32}$/
const SESSION_KEY = 'globalchat.session.v1'
let accessToken = ''
let currentUsername = ''
let expiresAtMs = 0
let seq = 0

function persistSession(): void {
  if (!accessToken || !currentUsername || expiresAtMs <= Date.now()) {
    try { uni.removeStorageSync(SESSION_KEY) } catch { /* ignore */ }
    return
  }
  try {
    uni.setStorageSync(SESSION_KEY, {
      username: currentUsername,
      access_token: accessToken,
      expires_at_ms: expiresAtMs,
    })
  } catch { /* storage full / private mode */ }
}

function restoreSession(): void {
  try {
    const saved = uni.getStorageSync(SESSION_KEY) as {
      username?: string
      access_token?: string
      expires_at_ms?: number
    } | ''
    if (!saved || typeof saved !== 'object') return
    if (!ACCOUNT.test(saved.username || '')
      || !/^[a-f0-9]{64}$/.test(saved.access_token || '')
      || !Number.isSafeInteger(saved.expires_at_ms)
      || (saved.expires_at_ms as number) <= Date.now()) {
      uni.removeStorageSync(SESSION_KEY)
      return
    }
    currentUsername = saved.username as string
    accessToken = saved.access_token as string
    expiresAtMs = saved.expires_at_ms as number
  } catch { /* ignore corrupt storage */ }
}

restoreSession()

export class SocialApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
    this.name = 'SocialApiError'
  }
}
export function socialErrorText(error: unknown): string {
  if (error instanceof SocialApiError) {
    if (error.status === 0) return '无法连接服务端，请检查网络与 HTTPS 地址'
    if (error.status === 401) return '登录已失效，请重新登录'
    if (error.status === 403 && error.message === 'contact restricted') return '当前联系人通信受限，无法发送消息或发起通话'
    if (error.status === 403) return '无权限进行此操作'
    if (error.status === 404) return '账号、群组或申请不存在'
    if (error.status === 409 && error.message === 'message recalled') return '原消息已撤回'
    if (error.status === 409 && error.message === 'recall window expired') return '消息已超过两分钟，无法撤回'
    if (error.status === 409) return '申请已处理或状态冲突'
    if (error.status === 400) return '输入内容不符合要求'
    return '服务端请求失败（' + error.status + '）'
  }
  if (error instanceof Error && error.message) return error.message
  const name = error && typeof error === 'object' && 'name' in error
    ? String((error as { name: string }).name) : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return '请允许浏览器使用麦克风/摄像头'
  }
  return '服务端响应异常，请稍后重试'
}
export function currentAccount(): string {
  if (Date.now() >= expiresAtMs) clearSession()
  return currentUsername
}
export function clearSession(): void {
  accessToken = ''
  currentUsername = ''
  expiresAtMs = 0
  try { uni.removeStorageSync(SESSION_KEY) } catch { /* ignore */ }
}
function requireSession(): void {
  if (!currentAccount() || !accessToken) throw new SocialApiError(401, 'not logged in')
}
function validateAccount(value: string): void {
  if (!ACCOUNT.test(value)) throw new SocialApiError(400, 'invalid account')
}
function validateGroup(value: string): void {
  if (!GROUP_ID.test(value)) throw new SocialApiError(400, 'invalid group')
}
function validateRequestId(value: string): void {
  if (!ID.test(value)) throw new SocialApiError(400, 'invalid request')
}
function newMessageId(): string {
  seq = (seq + 1) % 1000000
  return 'gc-' + Date.now().toString(36) + '-' + seq.toString(36)
}
async function request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, payload?: unknown, anonymous = false, query?: Readonly<Record<string,string|number>>): Promise<T> {
  if (!socialConfigured) throw new SocialApiError(0, 'gateway not configured')
  if (!anonymous) requireSession()
  if (!path.startsWith('/api/v1/') || path.includes('..') || path.includes('//')
    || path.includes('%') || path.includes('#')) {
    throw new SocialApiError(400, 'invalid path')
  }
  const suffix = query ? '?' + Object.entries(query).map(([key,value])=>encodeURIComponent(key)+'='+encodeURIComponent(String(value))).join('&') : ''
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: socialApiOrigin + path + suffix,
      method,
      data: payload as Record<string, unknown> | undefined,
      header: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        ...(anonymous ? {} : { Authorization: 'Bearer ' + accessToken }),
      },
      timeout: 12000,
      success: ({ statusCode, data }) => {
        if (statusCode === 401) clearSession()
        if (statusCode < 200 || statusCode >= 300) {
          const reason = data !== null && typeof data === 'object' && 'error' in data ? data.error : undefined
          const knownReason =
            (statusCode === 403 && reason === 'contact restricted') ||
            (statusCode === 409 && reason === 'recall window expired') ||
            (statusCode === 403 && reason === 'only sender may recall')
          reject(new SocialApiError(statusCode, knownReason && typeof reason === 'string' ? reason : 'server rejected request'))
          return
        }
        resolve(data as T)
      },
      fail: () => reject(new SocialApiError(0, 'network')),
    })
  })
}
export async function registerAccount(username: string, password: string): Promise<void> {
  validateAccount(username)
  if (utf8ByteLength(password) < 6) throw new SocialApiError(400, 'short password')
  await request<{ username: string }>('POST', '/api/v1/register', { username, password }, true)
}
export async function loginAccount(username: string, password: string): Promise<string> {
  validateAccount(username)
  clearSession()
  const response = await request<{
    username: string; access_token: string; expires_at_ms: number
  }>('POST', '/api/v1/login', { username, password }, true)
  if (response.username !== username
    || !/^[a-f0-9]{64}$/.test(response.access_token)
    || !Number.isSafeInteger(response.expires_at_ms)
    || response.expires_at_ms <= Date.now()) throw new SocialApiError(0, 'invalid session')
  accessToken = response.access_token
  currentUsername = response.username
  expiresAtMs = response.expires_at_ms
  persistSession()
  return username
}
export async function logoutAccount(): Promise<void> {
  try { if (currentAccount()) await request('POST', '/api/v1/logout', {}) }
  finally { clearSession() }
}
export interface BlockedContact { username: string; created_at_ms: number }
export async function loadBlockedContacts(): Promise<BlockedContact[]> {
  return (await request<{ blocks: BlockedContact[] }>('GET', '/api/v1/blocks')).blocks
}
export async function blockContact(username: string): Promise<void> {
  validateAccount(username)
  await request('POST', '/api/v1/blocks/' + username, {})
}
export async function unblockContact(username: string): Promise<void> {
  validateAccount(username)
  await request('DELETE', '/api/v1/blocks/' + username)
}
export async function loadFriends(): Promise<SocialFriend[]> {
  return (await request<{ friends: SocialFriend[] }>('GET', '/api/v1/friends')).friends
}
export async function loadFriendRequests(): Promise<{ incoming: FriendRequest[]; outgoing: FriendRequest[] }> {
  return request('GET', '/api/v1/friend-requests')
}
export async function sendFriendRequest(recipient: string, message: string): Promise<void> {
  validateAccount(recipient)
  await request('POST', '/api/v1/friend-requests', { recipient_id: recipient, message })
}
export async function reviewFriendRequest(id: string, decision: Decision): Promise<void> {
  validateRequestId(id)
  await request('POST', '/api/v1/friend-requests/' + id + '/response', { decision })
}
export async function loadGroups(): Promise<GroupSummary[]> {
  return (await request<{ groups: GroupSummary[] }>('GET', '/api/v1/groups')).groups
}
export async function createLiveGroup(name: string): Promise<GroupSummary> {
  return request('POST', '/api/v1/groups', { name })
}
export async function loadGroupMembers(groupId: string): Promise<{ username: string; role: string }[]> {
  validateGroup(groupId)
  return (await request<{ members: { username: string; role: string }[] }>('GET', '/api/v1/groups/' + groupId + '/members')).members
}
export async function applyToGroup(groupId: string): Promise<void> {
  validateGroup(groupId)
  await request('POST', '/api/v1/group-join-requests', { group_id: groupId })
}
export async function loadJoinRequests(): Promise<{ incoming: GroupJoinRequest[]; outgoing: GroupOutgoingRequest[] }> {
  return request('GET', '/api/v1/group-join-requests')
}
export async function reviewJoinRequest(id: string, decision: Decision): Promise<void> {
  validateRequestId(id)
  await request('POST', '/api/v1/group-join-requests/' + id + '/response', { decision })
}
export async function inviteGroupMember(groupId: string, username: string): Promise<void> {
  validateGroup(groupId)
  validateAccount(username)
  await request('POST', '/api/v1/groups/' + groupId + '/invitations', { username })
}
export async function loadInvitations(): Promise<GroupInvitation[]> {
  return (await request<{ invitations: GroupInvitation[] }>('GET', '/api/v1/group-invitations')).invitations
}
export async function reviewGroupInvitation(id: string, accept: boolean): Promise<void> {
  validateRequestId(id)
  await request('POST', '/api/v1/group-invitations/' + id + '/response', { decision: accept ? 'accept' : 'decline' })
}
export async function loadGroupHistory(groupId: string): Promise<MessagePage> {
  validateGroup(groupId)
  return request('GET', '/api/v1/groups/' + groupId + '/messages?limit=100')
}
export async function sendGroupMessage(
  groupId: string, body: string, clientId = newMessageId(), attachmentId?: string, replyToId?: number,
): Promise<void> {
  validateGroup(groupId)
  if (!body.trim() && !attachmentId) throw new SocialApiError(400, 'empty message')
  if (attachmentId) validateRequestId(attachmentId)
  if (replyToId !== undefined && (!Number.isSafeInteger(replyToId) || replyToId <= 0)) throw new SocialApiError(400, 'invalid reply reference')
  await request('POST', '/api/v1/groups/' + groupId + '/messages', {
    ...(replyToId !== undefined ? { reply_to_id: replyToId } : {}),
    client_msg_id: clientId, body, ...(attachmentId ? { attachment_id: attachmentId } : {}),
  })
}
export async function loadPrivateHistory(username: string): Promise<MessagePage> {
  validateAccount(username)
  return request('GET', '/api/v1/conversations/' + username + '/messages?limit=100')
}
export async function sendPrivateMessage(
  username: string, body: string, clientId = newMessageId(), attachmentId?: string, replyToId?: number,
): Promise<void> {
  validateAccount(username)
  if (!body.trim() && !attachmentId) throw new SocialApiError(400, 'empty message')
  if (attachmentId) validateRequestId(attachmentId)
  if (replyToId !== undefined && (!Number.isSafeInteger(replyToId) || replyToId <= 0)) throw new SocialApiError(400, 'invalid reply reference')
  await request('POST', '/api/v1/messages', {
    ...(replyToId !== undefined ? { reply_to_id: replyToId } : {}),
    recipient_id: username, client_msg_id: clientId, body,
    ...(attachmentId ? { attachment_id: attachmentId } : {}),
  })
}
export async function loadConversations(): Promise<LiveConversation[]> {
  return (await request<{ conversations: LiveConversation[] }>('GET', '/api/v1/conversations?limit=100')).conversations
}


// The Rust attachment endpoint accepts RAW bytes, not multipart/form-data.
// Keep the bearer token in this module and never place it in image src URLs or storage.
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const ALLOWED_VOICE_TYPES = ['audio/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/aac']

export async function uploadChatAttachment(
  kind: AttachmentKind, filename: string, contentType: string, bytes: ArrayBuffer,
): Promise<ChatAttachment> {
  requireSession()
  if (!socialConfigured) throw new SocialApiError(0, 'gateway not configured')
  if (!filename.trim() || filename.length > 255 || /[/\\\x00-\x1f\x7f]/.test(filename)
    || !bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new SocialApiError(400, 'invalid attachment')
  }
  if (kind === 'image' && !ALLOWED_IMAGE_TYPES.includes(contentType)
    || kind === 'voice' && !ALLOWED_VOICE_TYPES.includes(contentType)) {
    throw new SocialApiError(415, 'unsupported media type')
  }
  const url = socialApiOrigin + '/api/v1/attachments?kind=' + kind
    + '&filename=' + encodeURIComponent(filename)
  const token = accessToken
  return new Promise<ChatAttachment>((resolve, reject) => {
    uni.request({
      url, method: 'POST', data: bytes,
      header: { Authorization: 'Bearer ' + token, 'Content-Type': contentType, Accept: 'application/json' },
      timeout: 30000,
      success: ({ statusCode, data }) => {
        if (statusCode === 401) clearSession()
        if (statusCode !== 201) {
          reject(new SocialApiError(statusCode, 'attachment upload rejected'))
          return
        }
        const metadata = data as ChatAttachment
        if (!metadata || !ID.test(metadata.id) || metadata.kind !== kind) {
          reject(new SocialApiError(0, 'invalid attachment response'))
          return
        }
        resolve(metadata)
      },
      fail: () => reject(new SocialApiError(0, 'attachment upload failed')),
    })
  })
}

export async function downloadChatAttachment(id: string): Promise<ArrayBuffer> {
  validateRequestId(id)
  requireSession()
  const token = accessToken
  return new Promise<ArrayBuffer>((resolve, reject) => {
    uni.request({
      url: socialApiOrigin + '/api/v1/attachments/' + id,
      method: 'GET', responseType: 'arraybuffer',
      header: { Authorization: 'Bearer ' + token, Accept: 'application/octet-stream' },
      timeout: 30000,
      success: ({ statusCode, data }) => {
        if (statusCode === 401) clearSession()
        if (statusCode !== 200) {
          reject(new SocialApiError(statusCode, 'attachment unavailable'))
          return
        }
        if (!(data instanceof ArrayBuffer)) {
          reject(new SocialApiError(0, 'invalid attachment data'))
          return
        }
        resolve(data)
      },
      fail: () => reject(new SocialApiError(0, 'attachment download failed')),
    })
  })
}

/** Forward an authorized source as a new message. Never reuse another account's attachment ID. */
export interface ForwardConversation { kind:'dm'|'group'; id:string }
export interface ConversationPin { kind:'dm'|'group'; target:string; pinned_at_ms:number|null }
export async function loadConversationPins():Promise<ConversationPin[]>{
  return (await request<{pins:ConversationPin[]}>('GET','/api/v1/conversation-pins')).pins
}
export async function setConversationPin(source:ForwardConversation,pinned:boolean):Promise<ConversationPin>{
  if(source.kind==='dm')validateAccount(source.id)
  else if(source.kind==='group')validateGroup(source.id)
  else throw new SocialApiError(400,'invalid conversation')
  return request(pinned?'POST':'DELETE','/api/v1/conversation-pins/'+source.kind+'/'+source.id,pinned?{}:undefined)
}
function conversationMessagePath(source:ForwardConversation):string {
  if(source.kind==='group'){validateGroup(source.id);return '/api/v1/groups/'+source.id+'/messages'}
  if(source.kind==='dm'){validateAccount(source.id);return '/api/v1/conversations/'+source.id+'/messages'}
  throw new SocialApiError(400,'invalid conversation')
}
export async function searchChatHistory(source:ForwardConversation,keyword:string,before?:number):Promise<MessagePage>{
  const q=keyword.trim()
  if(!q || q.length>512)throw new SocialApiError(400,'invalid search keyword')
  if(before!==undefined&&(!Number.isSafeInteger(before)||before<=0))throw new SocialApiError(400,'invalid cursor')
  // Validate the fixed route first; serialize query values independently of native GET data handling.
  return request('GET',conversationMessagePath(source)+'/search',undefined,false,{q,limit:20,...(before===undefined?{}:{before})})
}
export async function loadHistoryAt(source:ForwardConversation,mid:number):Promise<MessagePage>{
  if(!Number.isSafeInteger(mid)||mid<=0||mid>=Number.MAX_SAFE_INTEGER)throw new SocialApiError(400,'invalid message reference')
  return request('GET',conversationMessagePath(source)+'?limit=100&before='+(mid+1))
}
export async function mutateChatMessage(source:ForwardConversation, messageId:number, action:'recall'|'delete'):Promise<void> {
  if (!Number.isSafeInteger(messageId) || messageId<=0) throw new SocialApiError(400,'invalid message reference')
  let path:string
  if(source.kind==='group') { validateGroup(source.id); path='/api/v1/groups/'+source.id+'/messages/'+messageId }
  else if(source.kind==='dm') { validateAccount(source.id); path='/api/v1/conversations/'+source.id+'/messages/'+messageId }
  else throw new SocialApiError(400,'invalid conversation')
  const result=action==='recall'
    ? await request<{server_msg_id:number;recalled_at_ms?:number;hidden:boolean}>('POST',path+'/recall',{})
    : await request<{server_msg_id:number;recalled_at_ms?:number;hidden:boolean}>('DELETE',path,{})
  if(result.server_msg_id!==messageId || (action==='recall' ? !result.recalled_at_ms : result.hidden!==true)) {
    throw new SocialApiError(0,'invalid message mutation response')
  }
}
export async function loadForwardSource(source:ForwardConversation, messageId:number):Promise<ChatMessage> {
  if (!Number.isSafeInteger(messageId) || messageId<=0) throw new SocialApiError(400,'invalid message reference')
  if(source.kind==='group') {
    validateGroup(source.id)
    return request('GET','/api/v1/groups/'+source.id+'/messages/'+messageId)
  }
  if(source.kind!=='dm') throw new SocialApiError(400,'invalid source')
  validateAccount(source.id)
  return request('GET','/api/v1/conversations/'+source.id+'/messages/'+messageId)
}
export function createForwardOperation(source:ForwardConversation, messageId:number, target:ForwardConversation) {
  requireSession()
  const account=currentAccount(), token=accessToken, clientId=newMessageId()
  let copiedAttachment:ChatAttachment|undefined
  let copiedSourceId:string|undefined
  let running=false
  let sent=false
  const checkSession=()=>{
    if(currentAccount()!==account || accessToken!==token) throw new SocialApiError(401,'forward session changed')
  }
  return async()=>{
    if(sent) return
    if(running) throw new SocialApiError(409,'forward already in progress')
    running=true
    try {
      checkSession()
      const message=await loadForwardSource(source,messageId)
      checkSession()
      if(message.recalled_at_ms) throw new SocialApiError(409,'message recalled')
      if(message.server_msg_id!==messageId) throw new SocialApiError(400,'invalid message response')
      if(target.kind==='group') {
        validateGroup(target.id)
        if(!(await loadGroups()).some(g=>g.id===target.id)) throw new SocialApiError(403,'group unavailable')
      } else if(target.kind==='dm') {
        validateAccount(target.id)
        if(!(await loadFriends()).some(f=>f.username===target.id)) throw new SocialApiError(403,'friend unavailable')
      } else throw new SocialApiError(400,'invalid destination')
      checkSession()
      if(message.attachment) {
        const attachment=message.attachment
        if(copiedAttachment && copiedSourceId!==attachment.id) throw new SocialApiError(409,'source attachment changed')
        if(!copiedAttachment) {
          const bytes=await downloadChatAttachment(attachment.id)
          checkSession()
          if(bytes.byteLength!==attachment.size_bytes) throw new SocialApiError(400,'attachment size mismatch')
          copiedAttachment=await uploadChatAttachment(attachment.kind,attachment.filename,attachment.content_type,bytes)
          copiedSourceId=attachment.id
          checkSession()
        }
      } else if(copiedAttachment) throw new SocialApiError(409,'source attachment changed')
      checkSession()
      if(target.kind==='group') await sendGroupMessage(target.id,message.body,clientId,copiedAttachment?.id)
      else await sendPrivateMessage(target.id,message.body,clientId,copiedAttachment?.id)
      sent=true
    } finally { running=false }
  }
}

/** Friends-only Moments. No mocked publishing or public images. */
export async function loadMoments(onlyMine = false): Promise<Moment[]> {
  const suffix = onlyMine ? '?mine=1' : ''
  return (await request<{ moments: Moment[] }>('GET', '/api/v1/moments' + suffix)).moments
}
export async function publishMoment(body: string, imageIds: string[]): Promise<string> {
  if (utf8ByteLength(body.trim()) > 2000 ||
      (body.trim() === '' && !imageIds.length) || imageIds.length > 9) {
    throw new SocialApiError(400, 'invalid moment')
  }
  imageIds.forEach(validateRequestId)
  const published = await request<{ id: string }>('POST', '/api/v1/moments',
    { body: body.trim(), image_ids: imageIds })
  validateRequestId(published.id)
  return published.id
}
export async function likeMoment(id: string, liked: boolean): Promise<void> {
  validateRequestId(id)
  await request('POST', '/api/v1/moments/' + id + '/like', { liked })
}
export async function commentMoment(id: string, body: string): Promise<void> {
  validateRequestId(id)
  if (!body.trim() || utf8ByteLength(body.trim()) > 500) {
    throw new SocialApiError(400, 'invalid comment')
  }
  await request('POST', '/api/v1/moments/' + id + '/comments', { body: body.trim() })
}
export async function deleteMoment(id: string): Promise<void> {
  validateRequestId(id)
  await request('DELETE', '/api/v1/moments/' + id)
}

/** Account-backed profile: no local placeholder data or persisted bearer tokens. */
export async function loadMyProfile(): Promise<AccountProfile> {
  return request<AccountProfile>('GET', '/api/v1/profile/me')
}
export async function saveFriendRemark(username: string, remark: string): Promise<{ username: string; remark: string }> {
  validateAccount(username)
  return request('POST', '/api/v1/friends/' + username + '/remark', { remark: remark.trim() })
}
export async function deleteFriend(username: string): Promise<void> {
  validateAccount(username)
  await request('DELETE', '/api/v1/friends/' + username)
}
export async function loadFriendProfile(username: string): Promise<AccountProfile> {
  validateAccount(username)
  return request<AccountProfile>('GET', '/api/v1/profile/' + encodeURIComponent(username))
}
export async function saveMyProfile(
  displayName: string, bio: string, region: string,
  avatarId?: string, clearAvatar = false,
): Promise<AccountProfile> {
  const display_name = displayName.trim()
  const cleanBio = bio.trim()
  const cleanRegion = region.trim()
  const size = (value: string) => utf8ByteLength(value)
  if (!display_name || size(display_name) > 64 ||
      size(cleanBio) > 240 || size(cleanRegion) > 80 ||
      avatarId && clearAvatar) throw new SocialApiError(400, 'invalid profile')
  if (avatarId) validateRequestId(avatarId)
  return request<AccountProfile>('POST','/api/v1/profile/me',{
    display_name, bio:cleanBio, region:cleanRegion,
    ...(avatarId ? { avatar_id: avatarId } : {}),
    ...(clearAvatar ? { clear_avatar: true } : {}),
  })
}

/** 1:1 WebRTC call signalling over the Rust account API. */
export type CallMedia = 'voice' | 'video'
export type CallState =
  | 'ringing' | 'accepted' | 'rejected' | 'cancelled' | 'ended' | 'missed'
export type CallAction = 'accept' | 'reject' | 'cancel' | 'hangup'
export type SignalKind = 'offer' | 'answer' | 'ice'
export interface CallRecord {
  id: string
  caller: string
  callee: string
  media: CallMedia
  state: CallState
  ring_until_ms: number
  created_at_ms?: number
  selected_device: boolean
}
export interface CallSignal {
  id: number
  kind: SignalKind
  payload: { sdp?: string; candidate?: string }
}

export function newClientRequestId(): string {
  return newMessageId()
}

function validateCallId(id: string): void {
  if (!ID.test(id)) throw new SocialApiError(400, 'invalid call')
}

export async function createCall(callee: string, media: CallMedia, requestId?: string): Promise<CallRecord> {
  validateAccount(callee)
  return request<CallRecord>('POST', '/api/v1/calls', {
    callee, media, request_id: requestId || newClientRequestId(),
  })
}

export async function listCalls(): Promise<CallRecord[]> {
  return (await request<{ calls: CallRecord[] }>('GET', '/api/v1/calls')).calls
}

export async function loadCallHistory(): Promise<CallRecord[]> {
  return (await request<{ calls: CallRecord[] }>('GET', '/api/v1/calls?history=1')).calls
}

export async function getCall(id: string): Promise<CallRecord> {
  validateCallId(id)
  return request<CallRecord>('GET', '/api/v1/calls/' + id)
}

export async function callAction(id: string, action: CallAction): Promise<CallRecord> {
  validateCallId(id)
  return request<CallRecord>('POST', '/api/v1/calls/' + id + '/actions', { action })
}

export async function postCallSignal(
  id: string, kind: SignalKind, payload: { sdp?: string; candidate?: string }, requestId?: string,
): Promise<{ id: number }> {
  validateCallId(id)
  return request<{ id: number }>('POST', '/api/v1/calls/' + id + '/signals', {
    request_id: requestId || newClientRequestId(), kind, payload,
  })
}

export async function listCallSignals(id: string, after = 0): Promise<{ signals: CallSignal[]; next_after: number }> {
  validateCallId(id)
  return request('GET', '/api/v1/calls/' + id + '/signals?after=' + Math.max(0, after | 0))
}

/** Phase 5: strictly authenticated favorites, sessions, password and server preferences. */
export type FavoriteKind = 'moment' | 'dm' | 'group'
export interface FavoriteSource {
  kind: FavoriteKind; reference_id: string; group_id?: string
}
export interface SavedFavorite {
  id: string; kind: FavoriteKind; reference_id: string; group_id: string;
  saved_at_ms: number; content: {
    author: string; body: string; created_at_ms: number;
    images: ChatAttachment[]; attachment: ChatAttachment | null
  }
}
export interface AccountDevice {
  device_id: string; expires_at_ms: number; current: boolean
}
export interface AccountPreferences {
  allow_friend_requests: boolean
  notify_friend_requests: boolean
  notify_group_invites: boolean
}
export async function loadFavorites(): Promise<SavedFavorite[]> {
  return (await request<{ favorites: SavedFavorite[] }>('GET','/api/v1/favorites')).favorites
}
export async function saveFavorite(source: FavoriteSource): Promise<string> {
  if (!['moment','dm','group'].includes(source.kind)) throw new SocialApiError(400,'invalid favorite')
  if (source.kind === 'moment') validateRequestId(source.reference_id)
  else if (!/^[1-9][0-9]*$/.test(source.reference_id)) throw new SocialApiError(400,'invalid message id')
  if (source.kind === 'group') validateGroup(source.group_id || '')
  else if (source.group_id) throw new SocialApiError(400,'unexpected group')
  const item = await request<{ id: string }>('POST','/api/v1/favorites',source)
  validateRequestId(item.id)
  return item.id
}
export async function removeFavorite(id: string): Promise<void> {
  validateRequestId(id)
  await request('DELETE','/api/v1/favorites/' + id)
}
export async function loadAccountDevices(): Promise<AccountDevice[]> {
  return (await request<{devices:AccountDevice[]}>('GET','/api/v1/account/devices')).devices
}
export async function revokeAccountDevice(id: string): Promise<void> {
  validateRequestId(id)
  await request('DELETE','/api/v1/account/devices/' + id)
}
export async function revokeOtherDevices(): Promise<number> {
  return (await request<{revoked_count:number}>('POST','/api/v1/account/devices/revoke-others',{})).revoked_count
}
export async function changeAccountPassword(oldPassword: string, newPassword: string): Promise<void> {
  const size = (s:string) => utf8ByteLength(s)
  if (size(oldPassword)<12 || size(newPassword)<12 || size(newPassword)>256 ||
    size(oldPassword)>256 || oldPassword === newPassword)
    throw new SocialApiError(400,'invalid password')
  await request('POST','/api/v1/account/password',{
    old_password:oldPassword,new_password:newPassword,
  })
}
export async function loadAccountPreferences(): Promise<AccountPreferences> {
  return request('GET','/api/v1/account/preferences')
}
export async function saveAccountPreferences(value: AccountPreferences): Promise<AccountPreferences> {
  return request('POST','/api/v1/account/preferences',value)
}


/** Independent authenticated group RTC control plane, not the private-call API. */
export interface GroupCallParticipant { id: string; username: string }
export interface GroupCallRoom {
  id: string; group_id: string; creator: string; media: CallMedia; state: 'active'|'ended'
  participants: GroupCallParticipant[]; participant_id: string|null
  max_participants: number; heartbeat_interval_ms: number
}
export interface GroupRtcSignal {
  id: number; sender_id: string; kind: SignalKind; payload: { sdp?: string; candidate?: string }
}
export async function discoverGroupCalls(groupId: string): Promise<GroupCallRoom[]> {
  validateGroup(groupId)
  return (await request<{calls:GroupCallRoom[]}>('GET','/api/v1/groups/'+groupId+'/calls')).calls
}
export async function createGroupCall(groupId: string, media: CallMedia, requestId: string): Promise<GroupCallRoom> {
  validateGroup(groupId)
  return request('POST','/api/v1/group-calls',{group_id:groupId,media,request_id:requestId})
}
export async function getGroupCall(id: string): Promise<GroupCallRoom> {
  validateCallId(id)
  return request('GET','/api/v1/group-calls/'+id)
}
export async function groupCallAction(id: string, action: 'join'|'leave'|'heartbeat'): Promise<GroupCallRoom> {
  validateCallId(id)
  return request('POST','/api/v1/group-calls/'+id+'/'+action,{})
}
export async function sendGroupRtcSignal(id: string, recipient: string, kind: SignalKind, payload: GroupRtcSignal['payload'], requestId: string): Promise<{id:number}> {
  validateCallId(id); validateCallId(recipient)
  return request('POST','/api/v1/group-calls/'+id+'/signals',{recipient_id:recipient,kind,payload,request_id:requestId})
}
export async function receiveGroupRtcSignals(id: string, after: number): Promise<{signals:GroupRtcSignal[];next_after:number}> {
  validateCallId(id)
  return request('GET','/api/v1/group-calls/'+id+'/signals?after='+Math.max(0,Math.floor(after)))
}
