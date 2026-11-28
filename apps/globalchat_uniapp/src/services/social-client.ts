/**
 * Phase 1 real social transport for the original 73-screen uni-app.
 * No fallback to fake success, no public gateway hardcoded, no persisted secrets.
 * Set VITE_GLOBALCHAT_API_ORIGIN to a reviewed HTTPS Rust account API origin.
 */
export interface SocialFriend { username: string; since_ms: number }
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
export type AttachmentKind = 'image' | 'file' | 'voice' | 'video'
export interface ChatAttachment {
  id: string; filename: string; kind: AttachmentKind; content_type: string; size_bytes: number
  /** Relative API path, e.g. `/api/v1/attachments/{id}` — binary is on disk, not in SQLite */
  url?: string
}
export interface ChatMessage {
  server_msg_id: number; sender_id: string; client_msg_id: string;
  body: string; created_at_ms: number; recipient_id?: string;
  attachment?: ChatAttachment | null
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
  avatar?: ChatAttachment | null
}
export type Decision = 'accept' | 'reject'

const rawOrigin = (import.meta.env.VITE_GLOBALCHAT_API_ORIGIN || '').trim()
function validOrigin(value: string): string {
  if (!value) return ''
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password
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
    let saved = uni.getStorageSync(SESSION_KEY) as {
      username?: string
      access_token?: string
      expires_at_ms?: number | string
    } | string
    // 部分 H5 环境会把 Storage 存成 JSON 字符串
    if (typeof saved === 'string' && saved) {
      try { saved = JSON.parse(saved) as typeof saved } catch { return }
    }
    if (!saved || typeof saved !== 'object') return
    const expires = Number(saved.expires_at_ms)
    if (!ACCOUNT.test(saved.username || '')
      || !/^[a-f0-9]{64}$/.test(saved.access_token || '')
      || !Number.isFinite(expires)
      || !Number.isSafeInteger(expires)
      || expires <= Date.now()) {
      uni.removeStorageSync(SESSION_KEY)
      return
    }
    currentUsername = saved.username as string
    accessToken = saved.access_token as string
    expiresAtMs = expires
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
    if (error.status === 403) return '无权限进行此操作'
    if (error.status === 404) return '账号、群组或申请不存在'
    if (error.status === 409) return '申请已处理或状态冲突'
    if (error.status === 413) return '文件太大，视频请控制在 20MB 以内'
    if (error.status === 415) return '不支持的视频/文件格式'
    if (error.status === 400) {
      if (/attachment|file|video|image|size/i.test(error.message)) {
        return '附件无效或超过大小限制（最大 20MB）'
      }
      return '输入内容不符合要求'
    }
    if (error.status === 413 || /too large|payload/i.test(error.message)) {
      return '文件太大，视频请控制在 20MB 以内'
    }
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
async function request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, payload?: unknown, anonymous = false): Promise<T> {
  if (!socialConfigured) throw new SocialApiError(0, 'gateway not configured')
  if (!anonymous) requireSession()
  if (!path.startsWith('/api/v1/') || path.includes('..') || path.includes('//')
    || path.includes('%') || path.includes('#')) {
    throw new SocialApiError(400, 'invalid path')
  }
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: socialApiOrigin + path,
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
          reject(new SocialApiError(statusCode, 'server rejected request'))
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
  if (new TextEncoder().encode(password).length < 6) throw new SocialApiError(400, 'short password')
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
  groupId: string, body: string, clientId = newMessageId(), attachmentId?: string,
): Promise<void> {
  validateGroup(groupId)
  if (!body.trim() && !attachmentId) throw new SocialApiError(400, 'empty message')
  if (attachmentId) validateRequestId(attachmentId)
  await request('POST', '/api/v1/groups/' + groupId + '/messages', {
    client_msg_id: clientId, body, ...(attachmentId ? { attachment_id: attachmentId } : {}),
  })
}
export async function loadPrivateHistory(username: string): Promise<MessagePage> {
  validateAccount(username)
  return request('GET', '/api/v1/conversations/' + username + '/messages?limit=100')
}
export async function sendPrivateMessage(
  username: string, body: string, clientId = newMessageId(), attachmentId?: string,
): Promise<void> {
  validateAccount(username)
  if (!body.trim() && !attachmentId) throw new SocialApiError(400, 'empty message')
  if (attachmentId) validateRequestId(attachmentId)
  await request('POST', '/api/v1/messages', {
    recipient_id: username, client_msg_id: clientId, body,
    ...(attachmentId ? { attachment_id: attachmentId } : {}),
  })
}
export async function loadConversations(): Promise<LiveConversation[]> {
  return (await request<{ conversations: LiveConversation[] }>('GET', '/api/v1/conversations?limit=100')).conversations
}
export async function markPrivateRead(peer: string, serverMsgId: number): Promise<void> {
  validateAccount(peer)
  if (!Number.isSafeInteger(serverMsgId) || serverMsgId < 1) {
    throw new SocialApiError(400, 'invalid message')
  }
  await request('POST', '/api/v1/conversations/' + peer + '/read', { server_msg_id: serverMsgId })
}
export async function markGroupRead(groupId: string, serverMsgId: number): Promise<void> {
  validateGroup(groupId)
  if (!Number.isSafeInteger(serverMsgId) || serverMsgId < 1) {
    throw new SocialApiError(400, 'invalid message')
  }
  await request('POST', '/api/v1/groups/' + groupId + '/read', { server_msg_id: serverMsgId })
}
export async function loadUserProfile(username: string): Promise<AccountProfile> {
  validateAccount(username)
  return request<AccountProfile>('GET', '/api/v1/profile/' + username)
}


// The Rust attachment endpoint accepts RAW bytes, not multipart/form-data.
// Image/voice <image>/<audio> tags use attachmentMediaUrl (token query); keep
// the long-lived bearer out of storage and only append it when building a src.
/** Keep in sync with Rust attachments + nginx client_max_body_size (20m). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const ALLOWED_VOICE_TYPES = ['audio/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/aac']
const ALLOWED_VIDEO_TYPES = [
  'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/3gpp2',
  'video/x-m4v', 'application/mp4', 'application/octet-stream',
]

function attachmentPath(id: string): string {
  return '/api/v1/attachments/' + id
}

/** Absolute media URL usable as <image src> / <audio src> while logged in. */
export function attachmentMediaUrl(info: ChatAttachment | string): string {
  requireSession()
  if (!socialConfigured) throw new SocialApiError(0, 'gateway not configured')
  const id = typeof info === 'string' ? info : info.id
  validateRequestId(id)
  const path = (typeof info !== 'string' && info.url && info.url.startsWith('/api/v1/attachments/'))
    ? info.url
    : attachmentPath(id)
  return socialApiOrigin + path + '?access_token=' + encodeURIComponent(accessToken)
}

export async function uploadChatAttachment(
  kind: AttachmentKind, filename: string, contentType: string, bytes: ArrayBuffer,
): Promise<ChatAttachment> {
  requireSession()
  if (!socialConfigured) throw new SocialApiError(0, 'gateway not configured')
  if (!filename.trim() || filename.length > 255 || /[/\\\x00-\x1f\x7f]/.test(filename)
    || !bytes.byteLength) {
    throw new SocialApiError(400, 'invalid attachment')
  }
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new SocialApiError(413, 'attachment too large')
  }
  if (kind === 'image' && !ALLOWED_IMAGE_TYPES.includes(contentType)
    || kind === 'voice' && !ALLOWED_VOICE_TYPES.includes(contentType)
    || kind === 'video' && !ALLOWED_VIDEO_TYPES.includes(contentType)
      && !contentType.startsWith('video/')) {
    throw new SocialApiError(415, 'unsupported media type')
  }
  const url = socialApiOrigin + '/api/v1/attachments?kind=' + kind
    + '&filename=' + encodeURIComponent(filename)
  const token = accessToken
  return new Promise<ChatAttachment>((resolve, reject) => {
    uni.request({
      url, method: 'POST', data: bytes,
      header: { Authorization: 'Bearer ' + token, 'Content-Type': contentType, Accept: 'application/json' },
      timeout: 120000,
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
        if (!metadata.url) metadata.url = attachmentPath(metadata.id)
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
      url: socialApiOrigin + attachmentPath(id),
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

/** Friends-only Moments. No mocked publishing or public images. */
export async function loadMoments(onlyMine = false): Promise<Moment[]> {
  const suffix = onlyMine ? '?mine=1' : ''
  return (await request<{ moments: Moment[] }>('GET', '/api/v1/moments' + suffix)).moments
}
export async function publishMoment(body: string, imageIds: string[]): Promise<string> {
  if (new TextEncoder().encode(body.trim()).length > 2000 ||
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
  if (!body.trim() || new TextEncoder().encode(body.trim()).length > 500) {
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
export async function saveMyProfile(
  displayName: string, bio: string, region: string,
  avatarId?: string, clearAvatar = false,
): Promise<AccountProfile> {
  const display_name = displayName.trim()
  const cleanBio = bio.trim()
  const cleanRegion = region.trim()
  const size = (value: string) => new TextEncoder().encode(value).byteLength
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

/** 通话记录页：含已结束 / 未接 / 拒绝等历史状态 */
export async function listCallHistory(): Promise<CallRecord[]> {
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
