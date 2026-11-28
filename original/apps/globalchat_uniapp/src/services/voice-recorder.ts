/** Genuine microphone recording. H5 uses MediaRecorder, App uses uni recorder. */
import { readPickedBytes, type PickedAttachment } from './media-device'
import { SocialApiError, MAX_ATTACHMENT_BYTES } from './social-client'

interface ActiveVoice {
  stopped: boolean
  started: number
  finish: () => Promise<PickedAttachment | null>
  cancel: () => void
}
let active: ActiveVoice | null = null

export async function startVoiceCapture(): Promise<void> {
  if (active) throw new SocialApiError(409, 'recording already active')

  // #ifdef H5
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new SocialApiError(0, 'microphone recording is unavailable in this browser')
  }
  const preferredMime = ['audio/webm', 'audio/mp4'].find(m => MediaRecorder.isTypeSupported(m))
  if (!preferredMime) throw new SocialApiError(415, 'unsupported browser audio format')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const chunks: Blob[] = []
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream, { mimeType: preferredMime })
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    recorder.start()
  } catch (error) {
    stream.getTracks().forEach(track => track.stop())
    throw error
  }
  const begin = Date.now()
  const stop = async (): Promise<PickedAttachment | null> => {
    if (recorder.state === 'inactive') return null
    const blob = await new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: preferredMime }))
      recorder.onerror = () => reject(new SocialApiError(0, 'recording failed'))
      recorder.stop()
    }).finally(() => stream.getTracks().forEach(track => track.stop()))
    if (!blob.size || blob.size > MAX_ATTACHMENT_BYTES) throw new SocialApiError(413, 'audio recording exceeded 5 MB')
    const extension = preferredMime === 'audio/mp4' ? 'm4a' : 'webm'
    return {
      kind: 'voice', filename: 'voice-' + begin + '.' + extension,
      contentType: preferredMime, bytes: await blob.arrayBuffer(),
    }
  }
  active = {
    stopped: false, started: begin,
    finish: async () => { try { return await stop() } finally { active = null } },
    cancel: () => {
      if (recorder.state !== 'inactive') recorder.stop()
      stream.getTracks().forEach(track => track.stop())
      active = null
    },
  }
  // #endif

  // #ifndef H5
  const manager = uni.getRecorderManager()
  const nativeBegin = Date.now()
  let settled = false
  let resolveResult!: (data: PickedAttachment | null) => void
  let rejectResult!: (error: unknown) => void
  const result = new Promise<PickedAttachment | null>((resolve, reject) => {
    resolveResult = resolve
    rejectResult = reject
  })
  manager.onStop(({ tempFilePath }) => {
    void readPickedBytes(tempFilePath).then(bytes => {
      if (!bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
        throw new SocialApiError(413, 'audio recording exceeded 5 MB')
      }
      resolveResult({
        kind: 'voice', filename: 'voice-' + nativeBegin + '.mp3',
        contentType: 'audio/mpeg', bytes,
      })
    }).catch(rejectResult)
  })
  manager.onError(() => rejectResult(new SocialApiError(0, 'microphone recording failed')))
  manager.start({ format: 'mp3', duration: 60000 })
  active = {
    stopped: false, started: nativeBegin,
    finish: async () => {
      if (!settled) { settled = true; manager.stop() }
      try { return await result } finally { active = null }
    },
    cancel: () => {
      if (!settled) { settled = true; manager.stop() }
      active = null
    },
  }
  // #endif
}

export async function finishVoiceCapture(): Promise<PickedAttachment | null> {
  const recording = active
  if (!recording) return null
  if (recording.stopped) return null
  recording.stopped = true
  return recording.finish()
}
export function cancelVoiceCapture(): void {
  active?.cancel()
  active = null
}
export function voiceCaptureDuration(): number {
  return active ? Math.max(0, Date.now() - active.started) : 0
}
