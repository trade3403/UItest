/**
 * H5 1:1 WebRTC media + REST signalling against /api/v1/calls.
 * Mic/camera must be opened in a user gesture (prepareMedia) before polling continues.
 */
import {
  callAction,
  createCall,
  currentAccount,
  getCall,
  listCallSignals,
  newClientRequestId,
  postCallSignal,
  socialErrorText,
  type CallMedia,
  type CallRecord,
  type CallSignal,
} from './social-client'

export type CallPhase =
  | 'idle'
  | 'outgoing'
  | 'incoming'
  | 'connecting'
  | 'active'
  | 'ended'

export interface LiveCallView {
  phase: CallPhase
  callId: string
  peer: string
  media: CallMedia
  muted: boolean
  cameraOff: boolean
  statusText: string
  error: string
}

type Listener = (view: LiveCallView) => void

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

function webrtcAvailable(): boolean {
  return typeof window !== 'undefined'
    && typeof RTCPeerConnection !== 'undefined'
    && !!navigator.mediaDevices?.getUserMedia
}

export function mediaPermissionText(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error
    ? String((error as { name: string }).name) : ''
  const message = error instanceof Error ? error.message : ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission|denied|not allowed/i.test(message)) {
    return '请允许浏览器使用麦克风' + (message.includes('video') ? '/摄像头' : '')
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '未检测到麦克风或摄像头'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '麦克风被其它应用占用，请关闭后重试'
  }
  if (name === 'SecurityError') {
    return '当前页面无法使用麦克风，请确认是 HTTPS 访问'
  }
  if (message) return message
  return '无法打开麦克风，请检查浏览器权限'
}

function emptyView(): LiveCallView {
  return {
    phase: 'idle', callId: '', peer: '', media: 'voice',
    muted: false, cameraOff: false, statusText: '', error: '',
  }
}

class WebrtcCallSession {
  private view: LiveCallView = emptyView()
  private listeners = new Set<Listener>()
  private pc: RTCPeerConnection | null = null
  private localStream: MediaStream | null = null
  private remoteStream: MediaStream | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private signalAfter = 0
  private role: 'caller' | 'callee' | null = null
  private offerSent = false
  private answerSent = false
  private remoteReady = false
  private pendingIce: RTCIceCandidateInit[] = []
  private closing = false
  private connecting = false
  private localHost: HTMLElement | null = null
  private remoteHost: HTMLElement | null = null
  private audioEl: HTMLAudioElement | null = null

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    listener(this.view)
    return () => this.listeners.delete(listener)
  }

  snapshot(): LiveCallView {
    return { ...this.view }
  }

  bindHosts(
    localHost: HTMLElement | null,
    remoteHost: HTMLElement | null,
    audioEl: HTMLAudioElement | null = null,
  ): void {
    this.localHost = localHost
    this.remoteHost = remoteHost
    this.audioEl = audioEl
    if (this.localStream && localHost) attachVideo(localHost, this.localStream, true)
    this.bindRemoteMedia()
  }

  /** Must run inside a click/tap handler on mobile browsers. */
  async prepareMedia(media: CallMedia): Promise<void> {
    if (!webrtcAvailable()) throw new Error('当前浏览器不支持 WebRTC 通话')
    const needVideo = media === 'video'
    if (this.localStream) {
      const hasVideo = this.localStream.getVideoTracks().length > 0
      if (hasVideo === needVideo && this.localStream.getAudioTracks().length > 0) return
      this.stopLocalTracks()
    }
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: needVideo ? { facingMode: 'user' } : false,
      })
      // 部分机型首开约束会被忽略，再强制开一次 AEC/NS
      await Promise.all(
        this.localStream.getAudioTracks().map(track =>
          track.applyConstraints({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }).catch(() => undefined),
        ),
      )
    } catch (error) {
      throw new Error(mediaPermissionText(error))
    }
  }

  async startOutgoing(peer: string, media: CallMedia): Promise<void> {
    if (!webrtcAvailable()) throw new Error('当前浏览器不支持 WebRTC')
    if (!currentAccount()) throw new Error('请先登录')
    // keepMedia：点击拨号时已 prepareMedia，不能在这里停掉音轨
    await this.resetSession(true, true)
    this.role = 'caller'
    this.patch({
      phase: 'outgoing', peer, media, error: '',
      statusText: media === 'video' ? '正在发起视频通话…' : '正在发起语音通话…',
    })
    if (!this.localStream) await this.prepareMedia(media)
    if (this.localHost) attachVideo(this.localHost, this.localStream!, true)
    const call = await createCall(peer, media)
    this.patch({ callId: call.id, statusText: '等待对方接听…' })
    this.startPolling()
  }

  async startIncoming(call: CallRecord): Promise<void> {
    if (!webrtcAvailable()) throw new Error('当前浏览器不支持 WebRTC')
    if (!currentAccount()) throw new Error('请先登录')
    await this.resetSession(true, true)
    this.role = 'callee'
    this.patch({
      phase: 'incoming',
      callId: call.id,
      peer: call.caller,
      media: call.media,
      error: '',
      statusText: call.media === 'video' ? '邀请你进行视频通话' : '邀请你进行语音通话',
    })
    this.startPolling()
  }

  async accept(): Promise<void> {
    if (this.view.phase !== 'incoming' || !this.view.callId) return
    if (!this.localStream) await this.prepareMedia(this.view.media)
    this.patch({ phase: 'connecting', statusText: '正在接通…', error: '' })
    await callAction(this.view.callId, 'accept')
    await this.ensurePeerConnection()
    await this.unlockAudio()
  }

  async reject(): Promise<void> {
    if (!this.view.callId) return
    try { await callAction(this.view.callId, 'reject') } catch { /* ignore */ }
    this.patch({ phase: 'ended', statusText: '已拒绝' })
    await this.resetSession(false)
  }

  async hangup(): Promise<void> {
    const id = this.view.callId
    const phase = this.view.phase
    if (!id) {
      await this.resetSession()
      return
    }
    try {
      if (phase === 'outgoing') await callAction(id, 'cancel')
      else if (phase === 'incoming') await callAction(id, 'reject')
      else if (phase === 'connecting' || phase === 'active') await callAction(id, 'hangup')
    } catch { /* ignore network errors on leave */ }
    this.patch({ phase: 'ended', statusText: '通话已结束' })
    await this.resetSession(false)
  }

  setMuted(muted: boolean): void {
    this.localStream?.getAudioTracks().forEach(track => { track.enabled = !muted })
    this.patch({ muted })
  }

  setCameraOff(off: boolean): void {
    this.localStream?.getVideoTracks().forEach(track => { track.enabled = !off })
    this.patch({ cameraOff: off })
  }

  private patch(partial: Partial<LiveCallView>): void {
    this.view = { ...this.view, ...partial }
    for (const listener of this.listeners) listener(this.view)
  }

  private startPolling(): void {
    if (this.pollTimer) return
    void this.tick()
    this.pollTimer = setInterval(() => { void this.tick() }, 700)
  }

  private stopPolling(): void {
    if (!this.pollTimer) return
    clearInterval(this.pollTimer)
    this.pollTimer = null
  }

  private async tick(): Promise<void> {
    if (this.closing || this.connecting || !this.view.callId) return
    try {
      const call = await getCall(this.view.callId)
      await this.onCallUpdate(call)
      if (this.view.phase === 'connecting' || this.view.phase === 'active') {
        await this.drainSignals()
      }
    } catch (error) {
      if (this.view.phase !== 'ended') {
        this.patch({ error: formatCallError(error) })
      }
    }
  }

  private async onCallUpdate(call: CallRecord): Promise<void> {
    if (call.state === 'rejected' || call.state === 'cancelled' || call.state === 'missed' || call.state === 'ended') {
      const labels: Record<string, string> = {
        rejected: '对方已拒绝',
        cancelled: '通话已取消',
        missed: '无人接听',
        ended: '通话已结束',
      }
      this.patch({ phase: 'ended', statusText: labels[call.state] || '通话已结束' })
      await this.resetSession(false)
      return
    }
    if (call.state === 'accepted' && this.role === 'caller' && !this.offerSent && !this.connecting) {
      this.connecting = true
      try {
        this.patch({ phase: 'connecting', statusText: '对方已接听，正在连接…', error: '' })
        if (!this.localStream) {
          this.patch({
            error: '麦克风未就绪，请挂断后重拨，并在弹出时允许权限',
            statusText: '无法采集麦克风',
          })
          return
        }
        await this.ensurePeerConnection()
        await this.unlockAudio()
        await this.sendOffer()
      } catch (error) {
        this.patch({ error: formatCallError(error) })
      } finally {
        this.connecting = false
      }
    }
    if (call.state === 'accepted' && this.role === 'callee' && this.view.phase === 'incoming') {
      this.patch({ phase: 'connecting', statusText: '正在接通…' })
      if (this.localStream) {
        try {
          await this.ensurePeerConnection()
          await this.unlockAudio()
        } catch (error) {
          this.patch({ error: formatCallError(error) })
        }
      }
    }
  }

  private async unlockAudio(): Promise<void> {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx) {
        const ctx = new Ctx()
        if (ctx.state === 'suspended') await ctx.resume()
        await ctx.close()
      }
    } catch { /* ignore */ }
    if (this.audioEl) {
      this.audioEl.muted = false
      void this.audioEl.play().catch(() => undefined)
    }
  }

  private bindRemoteMedia(): void {
    if (!this.remoteStream) return
    // 声音只走一个 <audio>；远端 <video> 必须静音，否则会叠音/回音
    if (this.audioEl) {
      if (this.audioEl.srcObject !== this.remoteStream) {
        this.audioEl.srcObject = this.remoteStream
      }
      this.audioEl.autoplay = true
      this.audioEl.muted = false
      this.audioEl.volume = 1
      void this.audioEl.play().catch(() => undefined)
    }
    if (this.remoteHost && this.view.media === 'video') {
      attachVideo(this.remoteHost, this.remoteStream, true)
    }
  }

  private async ensurePeerConnection(): Promise<void> {
    if (this.pc) return
    if (!this.localStream) throw new Error('麦克风未开启')
    const wantVideo = this.view.media === 'video'
    if (this.localHost) attachVideo(this.localHost, this.localStream, true)
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    for (const track of this.localStream.getTracks()) {
      this.pc.addTrack(track, this.localStream)
    }
    if (wantVideo && this.localStream.getVideoTracks().length === 0) {
      this.pc.addTransceiver('video', { direction: 'recvonly' })
    }
    this.pc.onicecandidate = (event) => {
      if (!event.candidate || !this.view.callId) return
      const payload = JSON.stringify(event.candidate.toJSON())
      void postCallSignal(this.view.callId, 'ice', { candidate: payload }, newClientRequestId())
        .catch(() => undefined)
    }
    this.pc.ontrack = (event) => {
      let stream = event.streams[0]
      if (!stream) {
        stream = this.remoteStream || new MediaStream()
        stream.addTrack(event.track)
      } else if (this.remoteStream && this.remoteStream !== stream) {
        for (const track of stream.getTracks()) {
          if (!this.remoteStream.getTrackById(track.id)) this.remoteStream.addTrack(track)
        }
        stream = this.remoteStream
      }
      this.remoteStream = stream
      this.bindRemoteMedia()
      this.patch({ phase: 'active', statusText: wantVideo ? '视频通话中' : '语音通话中', error: '' })
    }
    this.pc.onconnectionstatechange = () => {
      const state = this.pc?.connectionState
      if (state === 'connected') {
        this.bindRemoteMedia()
        this.patch({ phase: 'active', statusText: wantVideo ? '视频通话中' : '语音通话中', error: '' })
      } else if (state === 'failed') {
        this.patch({ statusText: '连接失败，可尝试挂断重拨', error: 'WebRTC 连接失败（可能需要 TURN）' })
      } else if (state === 'disconnected') {
        this.patch({ statusText: '网络不稳定…' })
      } else if (state === 'closed') {
        this.patch({ phase: 'ended', statusText: '通话已结束' })
      }
    }
  }

  private async sendOffer(): Promise<void> {
    if (!this.pc || this.offerSent || !this.view.callId) return
    this.offerSent = true
    const offer = await this.pc.createOffer()
    await this.pc.setLocalDescription(offer)
    await postCallSignal(this.view.callId, 'offer', { sdp: offer.sdp || '' }, newClientRequestId())
  }

  private async sendAnswer(): Promise<void> {
    if (!this.pc || this.answerSent || !this.view.callId) return
    this.answerSent = true
    const answer = await this.pc.createAnswer()
    await this.pc.setLocalDescription(answer)
    await postCallSignal(this.view.callId, 'answer', { sdp: answer.sdp || '' }, newClientRequestId())
  }

  private async drainSignals(): Promise<void> {
    if (!this.view.callId || !this.pc) return
    const page = await listCallSignals(this.view.callId, this.signalAfter)
    this.signalAfter = page.next_after
    for (const signal of page.signals) {
      await this.applySignal(signal)
    }
  }

  private async applySignal(signal: CallSignal): Promise<void> {
    if (!this.pc) return
    if (signal.kind === 'offer' && this.role === 'callee' && signal.payload.sdp) {
      await this.pc.setRemoteDescription({ type: 'offer', sdp: signal.payload.sdp })
      this.remoteReady = true
      await this.flushPendingIce()
      await this.sendAnswer()
      return
    }
    if (signal.kind === 'answer' && this.role === 'caller' && signal.payload.sdp) {
      await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.payload.sdp })
      this.remoteReady = true
      await this.flushPendingIce()
      this.patch({ phase: 'active', statusText: this.view.media === 'video' ? '视频通话中' : '语音通话中' })
      return
    }
    if (signal.kind === 'ice' && signal.payload.candidate) {
      let init: RTCIceCandidateInit
      try { init = JSON.parse(signal.payload.candidate) as RTCIceCandidateInit }
      catch { return }
      if (!this.remoteReady) {
        this.pendingIce.push(init)
        return
      }
      try { await this.pc.addIceCandidate(init) } catch { /* stale candidate */ }
    }
  }

  private async flushPendingIce(): Promise<void> {
    if (!this.pc) return
    const queued = this.pendingIce.splice(0)
    for (const init of queued) {
      try { await this.pc.addIceCandidate(init) } catch { /* ignore */ }
    }
  }

  private stopLocalTracks(): void {
    if (!this.localStream) return
    this.localStream.getTracks().forEach(track => track.stop())
    this.localStream = null
  }

  private async resetSession(clearView = true, keepMedia = false): Promise<void> {
    this.closing = true
    this.connecting = false
    this.stopPolling()
    this.offerSent = false
    this.answerSent = false
    this.remoteReady = false
    this.pendingIce = []
    this.signalAfter = 0
    this.role = null
    if (this.pc) {
      try { this.pc.close() } catch { /* ignore */ }
      this.pc = null
    }
    if (!keepMedia) this.stopLocalTracks()
    this.remoteStream = null
    if (this.audioEl) {
      this.audioEl.srcObject = null
      this.audioEl.pause()
    }
    clearHost(this.localHost)
    clearHost(this.remoteHost)
    this.closing = false
    if (clearView) this.patch(emptyView())
  }
}

function formatCallError(error: unknown): string {
  if (error instanceof Error && error.message && !('status' in error)) return error.message
  return socialErrorText(error)
}

function attachVideo(host: HTMLElement, stream: MediaStream, muted: boolean): void {
  let video = host.querySelector('video') as HTMLVideoElement | null
  if (!video) {
    video = document.createElement('video')
    video.autoplay = true
    video.playsInline = true
    video.setAttribute('playsinline', 'true')
    video.setAttribute('webkit-playsinline', 'true')
    video.style.cssText = 'width:100%;height:100%;object-fit:cover;background:#0b1220'
    host.appendChild(video)
  }
  video.muted = muted
  video.defaultMuted = muted
  video.volume = muted ? 0 : 1
  if (video.srcObject !== stream) video.srcObject = stream
  void video.play().catch(() => undefined)
}

function clearHost(host: HTMLElement | null): void {
  if (!host) return
  const video = host.querySelector('video') as HTMLVideoElement | null
  if (video) {
    video.srcObject = null
    video.remove()
  }
}

// #ifdef APP-PLUS
import { appLiveCall } from './app-webrtc-call'
export const liveCall = appLiveCall
// #endif
// #ifndef APP-PLUS
export const liveCall = new WebrtcCallSession()
// #endif

let activeCallRoute = false
export function setActiveCallRoute(active: boolean): void {
  activeCallRoute = active
}
export function isActiveCallRoute(): boolean {
  return activeCallRoute
}
