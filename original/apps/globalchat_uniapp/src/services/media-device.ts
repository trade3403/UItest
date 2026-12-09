/** Local media selection and binary file I/O for the original uni-app chat screen.
 * Never uploads through a fake endpoint or the multipart uni.uploadFile API.
 */
import { MAX_ATTACHMENT_BYTES, SocialApiError, type AttachmentKind } from './social-client'

export interface PickedAttachment {
  filename: string
  contentType: string
  bytes: ArrayBuffer
  kind: AttachmentKind
}

interface LocalFile {
  name?: string
  size?: number
  type?: string
  path?: string
  file?: File
}

const knownMimes: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  gif: 'image/gif', webp: 'image/webp',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', webm: 'audio/webm',
  ogg: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac',
  pdf: 'application/pdf', txt: 'text/plain', json: 'application/json',
  zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
function guessMime(filename: string): string {
  return knownMimes[filename.split('.').pop()?.toLowerCase() ?? ''] || 'application/octet-stream'
}
function safeName(filename: string): string {
  const name = filename.split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g, '').trim() ?? ''
  return name.slice(0, 180) || 'attachment.bin'
}

export async function readPickedBytes(path: string, candidate?: LocalFile): Promise<ArrayBuffer> {
  // #ifdef H5
  if (candidate?.file instanceof Blob) return candidate.file.arrayBuffer()
  if (candidate instanceof Blob) return candidate.arrayBuffer()
  const result = await fetch(path)
  if (!result.ok) throw new SocialApiError(0, 'selected file cannot be read')
  return result.arrayBuffer()
  // #endif

  // #ifndef H5
  const api = uni as unknown as {
    getFileSystemManager?: () => {
      readFile: (args: {
        filePath: string
        success: (res: { data: ArrayBuffer | string }) => void
        fail: (err: unknown) => void
      }) => void
    }
  }
  const fs = api.getFileSystemManager?.()
  if (!fs) {
    // #ifdef APP-PLUS
    // HTML5+ FileReader works in the classic uni-app native logic layer.
    // Data URLs are converted locally, never emitted to logs or evidence.
    const nativeIO = (typeof plus !== 'undefined' ? plus.io : undefined)
    if (nativeIO) return new Promise<ArrayBuffer>((resolve, reject) => {
      const fail = () => reject(new SocialApiError(0, 'native attachment read failed'))
      nativeIO.resolveLocalFileSystemURL(path, entry => {
        const fileEntry = entry as any
        fileEntry.file((file: any) => {
          if (!file.size || file.size > MAX_ATTACHMENT_BYTES) {
            reject(new SocialApiError(413, 'only files up to 5 MB are supported'))
            return
          }
          const reader = new nativeIO.FileReader()
          reader.onerror = fail
          reader.onloadend = () => {
            try {
              const value = String(reader.result || '')
              const comma = value.indexOf(',')
              if (comma < 0 || !/;base64$/i.test(value.slice(0, comma))) throw new Error('invalid data URL')
              const bytes = uni.base64ToArrayBuffer(value.slice(comma + 1))
              if (bytes.byteLength !== file.size || bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('invalid binary length')
              resolve(bytes)
            } catch { fail() }
          }
          reader.readAsDataURL(file)
        }, fail)
      }, fail)
    })
    // #endif
    throw new SocialApiError(0, 'file-system API unsupported on this device')
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    fs!.readFile({
      filePath: path,
      success: res => res.data instanceof ArrayBuffer
        ? resolve(res.data)
        : reject(new SocialApiError(0, 'file was not read as binary')),
      fail: () => reject(new SocialApiError(0, 'selected file cannot be read')),
    })
  })
  // #endif
}

function checked(kind: AttachmentKind, filename: string, contentType: string, bytes: ArrayBuffer): PickedAttachment {
  if (!bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new SocialApiError(413, 'only files up to 5 MB are supported')
  }
  return { kind, filename: safeName(filename), contentType, bytes }
}

/**
 * H5's visible native <input type="file"> tiles provide a direct user gesture;
 * Playwright can supply a genuine browser File through the same change event.
 * The Rust server remains responsible for MIME, size and recipient checks.
 */
export async function pickedBrowserAttachment(
  kind: 'album' | 'camera' | 'file', file: File,
): Promise<PickedAttachment> {
  const filename = file.name || (kind === 'file' ? 'file.bin' : 'photo.jpg')
  const mime = file.type || guessMime(filename)
  if (kind !== 'file' && !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mime)) {
    throw new SocialApiError(415, 'unsupported image format')
  }
  return checked(kind === 'file' ? 'file' : 'image', filename, mime, await file.arrayBuffer())
}

// In H5, use the browser's real file picker. Some uni-app implementations
// wrap chooseImage/chooseFile in a platform action sheet, which does not
// produce a Chromium filechooser event when the caller expects it.
// This works with a normal user gesture and remains a real user-selected File.
// #ifdef H5
function chooseBrowserFile(accept: string, capture = false): Promise<File | null> {
  return new Promise<File | null>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    if (capture) input.setAttribute('capture', 'environment')
    input.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0'
    input.setAttribute('aria-hidden', 'true')
    let resolved = false
    const finish = (selected: File | null) => {
      if (resolved) return
      resolved = true
      input.remove()
      resolve(selected)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => finish(null), { once: true })
    document.body.appendChild(input)
    try { input.click() } catch { finish(null) }
  })
}
// #endif

export async function choosePhoto(source: 'album' | 'camera'): Promise<PickedAttachment | null> {
  // #ifdef H5
  const browserPhoto = await chooseBrowserFile('image/jpeg,image/png,image/gif,image/webp', source === 'camera')
  if (!browserPhoto) return null
  const photoMime = browserPhoto.type || guessMime(browserPhoto.name)
  if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(photoMime)) {
    throw new SocialApiError(415, 'unsupported image format')
  }
  return checked('image', browserPhoto.name || 'photo.jpg', photoMime, await browserPhoto.arrayBuffer())
  // #endif

  // #ifndef H5
  const file = await new Promise<{ path: string; item?: LocalFile } | null>((resolve, reject) => {
    uni.chooseImage({
      count: 1, sizeType: ['compressed'],
      sourceType: [source],
      success: res => {
        const chosen = Array.isArray(res.tempFiles) ? res.tempFiles[0] : res.tempFiles
        const item = chosen as unknown as LocalFile | undefined
        resolve({ path: res.tempFilePaths[0], item })
      },
      fail: error => /cancel/i.test(error.errMsg || '')
        ? resolve(null) : reject(new SocialApiError(0, 'image selection failed')),
    })
  })
  if (!file) return null
  // vue-tsc still sees both uni-app conditional compilation branches; the
  // non-null assertion is safe after the explicit runtime cancellation guard.
  const selectedFile = file!
  const filename = safeName(selectedFile.item?.name || selectedFile.path.split(/[/?]/).pop() || 'photo.jpg')
  const bytes = await readPickedBytes(selectedFile.path, selectedFile.item)
  const mime = selectedFile.item?.type || guessMime(filename)
  if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mime)) {
    throw new SocialApiError(415, 'unsupported image format')
  }
  return checked('image', filename, mime, bytes)
  // #endif
}

export async function chooseDocument(): Promise<PickedAttachment | null> {
  // #ifdef H5
  const browserDocument = await chooseBrowserFile('*/*')
  if (!browserDocument) return null
  return checked('file', browserDocument.name, browserDocument.type || guessMime(browserDocument.name),
    await browserDocument.arrayBuffer())
  // #endif

  // #ifndef H5
  // uni.chooseFile is supported on H5 and recent Android runtimes; not all App engines.
  const picker = (uni as unknown as {
    chooseFile?: (opts: {
      count: number; type: string
      success: (res: { tempFiles: LocalFile[]; tempFilePaths?: string[] }) => void
      fail: (error: { errMsg?: string }) => void
    }) => void
  }).chooseFile
  if (!picker) throw new SocialApiError(0, 'file picker is unavailable on this platform')
  const picked = await new Promise<{ path: string; item: LocalFile } | null>((resolve, reject) => {
    picker!({
      count: 1, type: 'all',
      success: res => {
        const item = res.tempFiles?.[0]
        if (!item) return reject(new SocialApiError(0, 'file selection returned no file'))
        resolve({ item, path: item.path || res.tempFilePaths?.[0] || '' })
      },
      fail: error => /cancel/i.test(error.errMsg || '')
        ? resolve(null) : reject(new SocialApiError(0, 'file selection failed')),
    })
  })
  if (!picked) return null
  const selectedDocument = picked!
  const filename = safeName(selectedDocument.item.name || selectedDocument.path.split(/[/?]/).pop() || 'file.bin')
  const bytes = await readPickedBytes(selectedDocument.path, selectedDocument.item)
  return checked('file', filename, selectedDocument.item.type || guessMime(filename), bytes)
  // #endif
}

export async function writePrivateTempFile(filename: string, bytes: ArrayBuffer): Promise<string> {
  // #ifdef H5
  const type = guessMime(filename)
  return URL.createObjectURL(new Blob([bytes], { type }))
  // #endif

  // #ifndef H5
  const api = uni as unknown as {
    env?: { USER_DATA_PATH?: string }
    getFileSystemManager?: () => {
      writeFile: (args: {
        filePath: string; data: ArrayBuffer
        success: () => void; fail: (error: unknown) => void
      }) => void
    }
  }
  const base = api.env?.USER_DATA_PATH
  const fs = api.getFileSystemManager?.()
  if (!base || !fs) {
    // #ifdef APP-PLUS
    // Android native file output, not FileWriter.write(string), which would
    // corrupt binary audio. Store only inside the App private document area.
    if (typeof plus !== 'undefined' && plus.os.name === 'Android') {
      if (!bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new SocialApiError(413, 'only files up to 5 MB are supported')
      const name = 'gc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9) + '-' + safeName(filename)
      const dest = '_doc/' + name
      let stream: any = null
      try {
        const absolute = plus.io.convertLocalFileSystemURL(dest)
        const Base64 = plus.android.importClass('android.util.Base64') as any
        const FileOutputStream = plus.android.importClass('java.io.FileOutputStream') as any
        const data = Base64.decode(uni.arrayBufferToBase64(bytes), 0)
        stream = new FileOutputStream(absolute)
        stream.write(data)
        stream.flush()
        stream.close()
        stream = null
        return dest
      } catch {
        throw new SocialApiError(0, 'could not save native attachment')
      } finally {
        if (stream) try { stream.close() } catch {}
      }
    }
    // #endif
    throw new SocialApiError(0, 'local file save not supported')
  }
  const dest = base + '/gc-' + Date.now() + '-' + safeName(filename)
  await new Promise<void>((resolve, reject) => fs!.writeFile({
    filePath: dest, data: bytes, success: resolve,
    fail: () => reject(new SocialApiError(0, 'could not save attachment')),
  }))
  return dest
  // #endif
}

export function releaseTemporaryMedia(src: string): void {
  // #ifdef H5
  if (src.startsWith('blob:')) URL.revokeObjectURL(src)
  // #endif
}
