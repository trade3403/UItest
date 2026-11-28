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
  private remoteOfferApplied = false
  private remoteAnswerApplied = false
  private remoteReady = false
  private pendingIce: RTCIceCandidateInit[] = []
  private appliedSignalIds = new Set<number>()
  private closing = false
  private connecting = false
  private draining = false
  private localHost: HTMLElement | null = null
  private remoteHost: HTMLElement | null = null
  private audioEl: HTMLAudioElement | null = null
  private audioCtx: AudioContext | null = null
  private audioWatch: ReturnType<typeof setInterval> | null = null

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
      // 未指定宽高时很多手机默认 320/640，画面发糊；优先要 720p
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: needVideo ? videoCaptureConstraints() : false,
      })
      await Promise.all([
        ...this.localStream.getAudioTracks().map(track =>
          track.applyConstraints({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }).catch(() => undefined),
        ),
        ...this.localStream.getVideoTracks().map(track =>
          track.applyConstraints(videoTrackConstraints()).catch(() => undefined),
        ),
      ])
    } catch (error) {
      // 高分辨率不被支持时降到可用档，避免直接失败
      if (needVideo) {
        try {
          this.localStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: {
              facingMode: 'user',
              width: { ideal: 640 },
              height: { ideal: 480 },
              frameRate: { ideal: 24 },
            },
          })
        } catch (fallbackError) {
          throw new Error(mediaPermissionText(fallbackError))
        }
      } else {
        throw new Error(mediaPermissionText(error))
      }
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

  private refreshPollInterval(): void {
    if (!this.pollTimer) return
    clearInterval(this.pollTimer)
    // 接通后降低信令轮询频率，减轻主线程卡顿导致的声音断续
    const ms = this.view.phase === 'active' ? 1600 : 700
    this.pollTimer = setInterval(() => { void this.tick() }, ms)
  }

  private startAudioWatch(): void {
    if (this.audioWatch || typeof window === 'undefined') return
    this.audioWatch = setInterval(() => {
      if (this.view.phase !== 'active' && this.view.phase !== 'connecting') return
      const el = this.audioEl
      if (!el || !el.srcObject) return
      if (el.paused || el.muted) {
        el.muted = false
        void el.play().catch(() => undefined)
      }
      if (this.audioCtx?.state === 'suspended') {
        void this.audioCtx.resume().catch(() => undefined)
      }
    }, 1200)
  }

  private stopAudioWatch(): void {
    if (!this.audioWatch) return
    clearInterval(this.audioWatch)
    this.audioWatch = null
  }

  private async tick(): Promise<void> {
    if (this.closing || this.connecting || this.draining || !this.view.callId) return
    try {
      const call = await getCall(this.view.callId)
      await this.onCallUpdate(call)
      if (this.view.phase === 'connecting' || this.view.phase === 'active') {
        await this.drainSignals()
      }
    } catch (error) {
      // SDP 状态冲突属于可忽略的竞态，不应盖在画面上吓人
      if (isIgnorableSignalError(error)) return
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
        if (!this.audioCtx || this.audioCtx.state === 'closed') this.audioCtx = new Ctx()
        if (this.audioCtx.state === 'suspended') await this.audioCtx.resume()
      }
    } catch { /* ignore */ }
    if (this.audioEl) {
      this.audioEl.muted = false
      this.audioEl.volume = 1
      if (this.audioEl.paused) void this.audioEl.play().catch(() => undefined)
    }
    this.startAudioWatch()
  }

  private bindRemoteMedia(): void {
    if (!this.remoteStream) return
    // 声音只走一个 <audio>；远端 <video> 必须静音，否则会叠音/回音
    if (this.audioEl) {
      const same = this.audioEl.srcObject === this.remoteStream
      if (!same) this.audioEl.srcObject = this.remoteStream
      this.audioEl.autoplay = true
      this.audioEl.muted = false
      this.audioEl.volume = 1
      // 已在播就不要反复 play()，否则会把声音打断成一截一截
      if (!same || this.audioEl.paused) {
        void this.audioEl.play().catch(() => undefined)
      }
    }
    if (this.remoteHost && this.view.media === 'video') {
      attachVideo(this.remoteHost, this.remoteStream, true)
    }
    this.startAudioWatch()
  }

  private async ensurePeerConnection(): Promise<void> {
    if (this.pc) return
    if (!this.localStream) throw new Error('麦克风未开启')
    const wantVideo = this.view.media === 'video'
    if (this.localHost) attachVideo(this.localHost, this.localStream, true)
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    for (const track of this.localStream.getTracks()) {
      if (track.kind === 'audio') {
        try { track.contentHint = 'speech' } catch { /* ignore */ }
      }
      const sender = this.pc.addTrack(track, this.localStream)
      if (track.kind === 'video') void boostVideoSender(sender)
      if (track.kind === 'audio') void boostAudioSender(sender)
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
      if (!this.remoteStream) this.remoteStream = new MediaStream()
      if (!this.remoteStream.getTrackById(event.track.id)) {
        this.remoteStream.addTrack(event.track)
      }
      // 只在新增音轨时重绑，避免视频轨到达时把正在播的声音掐断
      const isAudio = event.track.kind === 'audio'
      if (isAudio || !this.audioEl?.srcObject) this.bindRemoteMedia()
      else if (this.remoteHost && wantVideo) attachVideo(this.remoteHost, this.remoteStream, true)
      this.patch({ phase: 'active', statusText: wantVideo ? '视频通话中' : '语音通话中', error: '' })
      this.refreshPollInterval()
    }
    this.pc.onconnectionstatechange = () => {
      const state = this.pc?.connectionState
      if (state === 'connected') {
        if (this.audioEl?.paused) void this.audioEl.play().catch(() => undefined)
        this.patch({ phase: 'active', statusText: wantVideo ? '视频通话中' : '语音通话中', error: '' })
        this.refreshPollInterval()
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
    const offer = await this.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: this.view.media === 'video',
    })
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
    if (!this.view.callId || !this.pc || this.draining) return
    this.draining = true
    try {
      const page = await listCallSignals(this.view.callId, this.signalAfter)
      // 先推进游标，避免并发 tick 重复拉到同一批信号
      this.signalAfter = Math.max(this.signalAfter, page.next_after)
      for (const signal of page.signals) {
        await this.applySignal(signal)
      }
    } finally {
      this.draining = false
    }
  }

  private async applySignal(signal: CallSignal): Promise<void> {
    if (!this.pc) return
    if (this.appliedSignalIds.has(signal.id)) return
    this.appliedSignalIds.add(signal.id)

    if (signal.kind === 'offer' && this.role === 'callee' && signal.payload.sdp) {
      // 只能在 stable 时接 offer；重复 offer 直接忽略
      if (this.remoteOfferApplied || this.pc.signalingState !== 'stable') return
      try {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: signal.payload.sdp })
      } catch (error) {
        if (isIgnorableSignalError(error)) return
        throw error
      }
      this.remoteOfferApplied = true
      this.remoteReady = true
      await this.flushPendingIce()
      await this.sendAnswer()
      return
    }
    if (signal.kind === 'answer' && this.role === 'caller' && signal.payload.sdp) {
      // answer 只能在 have-local-offer 时设置；stable 说明已经协商完，再设会报错
      if (this.remoteAnswerApplied || this.pc.signalingState !== 'have-local-offer') return
      try {
        await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.payload.sdp })
      } catch (error) {
        if (isIgnorableSignalError(error)) return
        throw error
      }
      this.remoteAnswerApplied = true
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
    this.remoteOfferApplied = false
    this.remoteAnswerApplied = false
    this.remoteReady = false
    this.pendingIce = []
    this.appliedSignalIds.clear()
    this.signalAfter = 0
    this.draining = false
    this.role = null
    this.stopAudioWatch()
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
    if (!keepMedia && this.audioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close().catch(() => undefined)
      this.audioCtx = null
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

function isIgnorableSignalError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '')
  return /setRemoteDescription|wrong state|stable|have-local-offer|InvalidStateError/i.test(message)
}

function videoCaptureConstraints(): MediaTrackConstraints {
  return {
    facingMode: { ideal: 'user' },
    width: { ideal: 1280, min: 640 },
    height: { ideal: 720, min: 480 },
    frameRate: { ideal: 30, min: 15 },
    aspectRatio: { ideal: 16 / 9 },
  }
}

function videoTrackConstraints(): MediaTrackConstraints {
  return {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 },
  }
}

async function boostVideoSender(sender: RTCRtpSender): Promise<void> {
  try {
    const params = sender.getParameters()
    if (!params.encodings || !params.encodings.length) {
      params.encodings = [{}]
    }
    // 码率略降，把带宽留给音频，减少“画面清但声音断续”
    for (const encoding of params.encodings) {
      encoding.maxBitrate = 1_500_000
      encoding.maxFramerate = 30
      encoding.scaleResolutionDownBy = 1
      encoding.priority = 'medium'
      encoding.networkPriority = 'medium'
    }
    params.degradationPreference = 'maintain-framerate'
    await sender.setParameters(params)
  } catch { /* 部分浏览器不允许改编码参数 */ }
}

async function boostAudioSender(sender: RTCRtpSender): Promise<void> {
  try {
    const params = sender.getParameters()
    if (!params.encodings || !params.encodings.length) {
      params.encodings = [{}]
    }
    for (const encoding of params.encodings) {
      encoding.maxBitrate = 128_000
      encoding.priority = 'high'
      encoding.networkPriority = 'high'
    }
    await sender.setParameters(params)
  } catch { /* ignore */ }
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
  // 远端全屏用 cover 会裁切；清晰度主要看采集/码率，这里避免额外缩放模糊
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

export const liveCall = new WebrtcCallSession()

let activeCallRoute = false
export function setActiveCallRoute(active: boolean): void {
  activeCallRoute = active
}
export function isActiveCallRoute(): boolean {
  return activeCallRoute
}
