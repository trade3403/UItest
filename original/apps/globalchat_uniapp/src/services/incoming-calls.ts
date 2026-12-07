/** Global inbound-call watcher: poll, beep, modal, then open call-live. */
import { callAction, currentAccount, listCalls, loadGroups, discoverGroupCalls, socialConfigured, socialErrorText, type GroupSummary } from './social-client'
import { isActiveCallRoute, liveCall } from './webrtc-call'

let timer: ReturnType<typeof setInterval> | null = null
let lastPrompted = ''
let prompting = false
let polling = false
let foreground = true
let groupAccount = ''
let groupCache: GroupSummary[] = []
let groupRefreshAt = 0
let groupScanAt = 0
let groupCursor = 0
const promptedGroupRooms = new Map<string, number>()

// Foreground-only in-app invitations; OS push/lock-screen alerts are separate.
export function setIncomingCallForeground(active: boolean): void {
  foreground = active
  if (active) groupScanAt = 0
}
async function checkGroupIncoming(me: string): Promise<void> {
  // Existing per-group control-plane endpoint. Bounded parallel queries, with
  // rotating batches and a membership cache, instead of unbounded polling.
  if (!foreground || prompting || onCallLivePage() || !me) return
  const now = Date.now()
  if (groupAccount !== me) {
    groupAccount = me; groupCache = []; groupRefreshAt = 0; groupScanAt = 0; groupCursor = 0
    promptedGroupRooms.clear()
  }
  if (now < groupScanAt) return
  groupScanAt = now + 2000
  if (now >= groupRefreshAt) {
    const groups = await loadGroups()
    if (currentAccount() !== me || !foreground) return
    groupCache = groups; groupRefreshAt = now + 15000
  }
  if (!groupCache.length) return
  const batch = Array.from({length: Math.min(6, groupCache.length)}, (_,i)=>groupCache[(groupCursor+i)%groupCache.length])
  groupCursor = (groupCursor + batch.length)%groupCache.length
  for (const [id, until] of promptedGroupRooms) if (until <= now) promptedGroupRooms.delete(id)
  const results = await Promise.all(batch.map(async group => {
    try { return {group, rooms: await discoverGroupCalls(group.id)} }
    catch { return {group, rooms: []} }
  }))
  if (!foreground || currentAccount() !== me || prompting || onCallLivePage()) return
  for (const {group, rooms} of results) {
    const room = rooms.find(r=>r.state==='active' && r.creator!==me
      && !r.participants.some(p=>p.username===me) && !promptedGroupRooms.has(r.id)
      && r.participants.length>0 && r.group_id===group.id)
    if (!room) continue
    // One invitation per account/room. Decline and later are local decisions;
    // they never leave or terminate somebody else's active group call.
    prompting = true
    promptedGroupRooms.set(room.id, Date.now()+2*60*60*1000)
    if (promptedGroupRooms.size>256) {
      const first = promptedGroupRooms.keys().next().value
      if (first) promptedGroupRooms.delete(first)
    }
    const url = '/pages/group-call-live?incoming=1&group='+encodeURIComponent(group.id)
      +'&room='+encodeURIComponent(room.id)+'&media='+encodeURIComponent(room.media)
      +'&name='+encodeURIComponent(group.name)+'&caller='+encodeURIComponent(room.creator)
    uni.navigateTo({
      url,
      success:()=>{try{uni.vibrateLong({})}catch{/* optional */}},
      fail:()=>{promptedGroupRooms.delete(room.id)},
      complete:()=>{prompting=false},
    })
    return
  }
}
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
  if (!socialConfigured || !currentAccount() || onCallLivePage() || prompting || polling) return
  polling = true
  try {
    const me = currentAccount()
    const calls = await listCalls()
    if(currentAccount()!==me || onCallLivePage())return
    const activeIds = new Set(calls.map(call => call.id))
    if (lastPrompted && !activeIds.has(lastPrompted)) lastPrompted = ''
    const ringing = calls.find(call =>
      call.state === 'ringing' && call.callee === me)
    if (!ringing) {
      stopRingtone()
      await checkGroupIncoming(me)
      return
    }
    if (ringing.id === lastPrompted) return
    await promptIncoming(ringing)
  } catch {
    /* keep polling quietly */
  } finally { polling = false }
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
