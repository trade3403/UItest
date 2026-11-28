/** Global inbound-call watcher: poll, beep, modal, then open call-live. */
import { callAction, currentAccount, listCalls, socialConfigured, socialErrorText } from './social-client'
import { isActiveCallRoute, liveCall } from './webrtc-call'

let timer: ReturnType<typeof setInterval> | null = null
let lastPrompted = ''
let prompting = false
let audioCtx: AudioContext | null = null
let ringTimer: ReturnType<typeof setInterval> | null = null

function onCallLivePage(): boolean {
  if (isActiveCallRoute()) return true
  const pages = getCurrentPages()
  const top = pages[pages.length - 1] as { route?: string } | undefined
  const route = top?.route || ''
  return route.includes('call-live')
}

function openCallPage(id: string, peer: string, media: string, autoAccept = false): void {
  const url = '/pages/call-live?role=in&id=' + encodeURIComponent(id)
    + '&peer=' + encodeURIComponent(peer)
    + '&media=' + encodeURIComponent(media)
    + (autoAccept ? '&auto=1' : '')
  uni.navigateTo({
    url,
    fail: () => {
      uni.redirectTo({
        url,
        fail: () => uni.reLaunch({ url }),
      })
    },
  })
}

function stopRingtone(): void {
  if (ringTimer) {
    clearInterval(ringTimer)
    ringTimer = null
  }
}

function beepOnce(): void {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctx()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 880
    gain.gain.value = 0.05
    osc.connect(gain)
    gain.connect(audioCtx.destination)
    osc.start()
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35)
    osc.stop(audioCtx.currentTime + 0.4)
  } catch {
    /* ignore autoplay blocks */
  }
}

function startRingtone(): void {
  stopRingtone()
  beepOnce()
  ringTimer = setInterval(beepOnce, 1600)
  try { uni.vibrateLong({}) } catch { /* optional */ }
}

async function promptIncoming(call: { id: string; caller: string; media: string }): Promise<void> {
  if (prompting || onCallLivePage()) return
  prompting = true
  lastPrompted = call.id
  startRingtone()
  const kind = call.media === 'video' ? '视频通话' : '语音通话'
  uni.showModal({
    title: '来电',
    content: call.caller + ' 邀请你进行' + kind,
    confirmText: '接听',
    cancelText: '拒绝',
    success: async ({ confirm }) => {
      stopRingtone()
      prompting = false
      if (confirm) {
        try {
          await liveCall.prepareMedia(call.media === 'video' ? 'video' : 'voice')
        } catch (error) {
          uni.showToast({ title: socialErrorText(error), icon: 'none' })
          openCallPage(call.id, call.caller, call.media, false)
          return
        }
        openCallPage(call.id, call.caller, call.media, true)
        return
      }
      try { await callAction(call.id, 'reject') } catch { /* ignore */ }
    },
    fail: () => {
      stopRingtone()
      prompting = false
      openCallPage(call.id, call.caller, call.media, false)
    },
  })
}

async function checkIncoming(): Promise<void> {
  if (!socialConfigured || !currentAccount() || onCallLivePage() || prompting) return
  try {
    const me = currentAccount()
    const calls = await listCalls()
    const activeIds = new Set(calls.map(call => call.id))
    if (lastPrompted && !activeIds.has(lastPrompted)) lastPrompted = ''
    const ringing = calls.find(call =>
      call.state === 'ringing' && call.callee === me)
    if (!ringing) {
      stopRingtone()
      return
    }
    if (ringing.id === lastPrompted) return
    await promptIncoming(ringing)
  } catch {
    /* keep polling quietly */
  }
}

export function startIncomingCallWatcher(): void {
  if (!socialConfigured) return
  if (timer) {
    void checkIncoming()
    return
  }
  void checkIncoming()
  timer = setInterval(() => { void checkIncoming() }, 1000)
}

export function stopIncomingCallWatcher(): void {
  stopRingtone()
  if (!timer) return
  clearInterval(timer)
  timer = null
}
