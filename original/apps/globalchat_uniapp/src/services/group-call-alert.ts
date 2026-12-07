/** Native Android call alerts, separate from WebRTC audio and microphone.
 * Follow device ring/notification settings; never raise volume or bypass DND.
 */
declare const plus: any
export type GroupAlertKind = 'incoming' | 'ringback'
export type GroupAlertState = 'idle' | 'playing' | 'silent' | 'error'

export function createGroupCallAlert(report: (state: GroupAlertState) => void) {
  let kind: GroupAlertKind | '' = ''
  let ringtone: any = null
  let tone: any = null
  let timer: ReturnType<typeof setInterval> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let state: GroupAlertState = 'idle'
  function setState(value: GroupAlertState) {
    if (state !== value) { state = value; report(value) }
  }
  function stop() {
    kind = ''
    if (timer) clearInterval(timer)
    if (timeout) clearTimeout(timeout)
    timer = undefined; timeout = undefined
    if (ringtone) { try { ringtone.stop() } catch {} ; ringtone = null }
    if (tone) {
      try { tone.stopTone() } catch {}
      try { tone.release() } catch {}
      tone = null
    }
    setState('idle')
  }
  function start(next: GroupAlertKind) {
    if (kind === next) return
    stop()
    kind = next
    // #ifdef APP-PLUS
    try {
      if (typeof plus === 'undefined' || uni.getSystemInfoSync().platform !== 'android') {
        setState('error'); return
      }
      const activity = plus.android.runtimeMainActivity()
      const AudioManager = plus.android.importClass('android.media.AudioManager')
      const manager = activity.getSystemService('audio')
      plus.android.importClass(manager)
      // Respect silent and vibrate modes for BOTH directions.
      if (manager.getRingerMode() !== AudioManager.RINGER_MODE_NORMAL ||
        manager.getStreamVolume(AudioManager.STREAM_RING) <= 0) {
        setState('silent'); return
      }
      if (next === 'incoming') {
        const RingtoneManager = plus.android.importClass('android.media.RingtoneManager')
        const uri = RingtoneManager.getActualDefaultRingtoneUri(activity, RingtoneManager.TYPE_RINGTONE)
        if (!uri) { setState('silent'); return }
        ringtone = RingtoneManager.getRingtone(activity, uri)
        if (!ringtone) throw new Error('ringtone unavailable')
        plus.android.importClass(ringtone)
        ringtone.play()
        // Re-check actual native player and replay short system ringtones.
        // Polling also supports Android versions before Ringtone.setLooping.
        const check = () => {
          try {
            if (!ringtone || kind !== next) return
            if (manager.getRingerMode() !== AudioManager.RINGER_MODE_NORMAL ||
              manager.getStreamVolume(AudioManager.STREAM_RING) <= 0) {
              ringtone.stop(); setState('silent'); return
            }
            if (!ringtone.isPlaying()) ringtone.play()
            setState(ringtone.isPlaying() ? 'playing' : 'silent')
          } catch { stop(); kind = next; setState('error') }
        }
        check()
        timer = setInterval(check, 1200)
      } else {
        const ToneGenerator = plus.android.importClass('android.media.ToneGenerator')
        tone = new ToneGenerator(AudioManager.STREAM_RING, 65)
        plus.android.importClass(tone)
        const play = () => {
          try {
            if (!tone || kind !== next) return
            if (manager.getRingerMode() !== AudioManager.RINGER_MODE_NORMAL ||
              manager.getStreamVolume(AudioManager.STREAM_RING) <= 0) {
              tone.stopTone(); setState('silent'); return
            }
            setState(tone.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1800) ? 'playing' : 'error')
          } catch { stop(); kind = next; setState('error') }
        }
        play()
        timer = setInterval(play, 4200)
      }
      // Bound ringing even if the other device loses connectivity.
      timeout = setTimeout(() => { stop(); kind = next }, 60000)
    } catch { stop(); kind = next; setState('error') }
    // #endif
  }
  return { start, stop }
}
