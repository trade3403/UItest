#!/usr/bin/env node
/** Playwright video evidence against an actual Rust account server and TLS proxy.
 * Uses real Chromium file chooser + real browser microphone MediaRecorder.
 * Fake audio INPUT is provided by Chromium to avoid depending on microphone hardware.
 * Requests are NEVER mocked; failures cause CI to fail and still preserve video.
 */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdir, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'

const origin = process.env.TEST_ORIGIN
const rust = process.env.TEST_RUST_BASE
assert.ok(origin?.startsWith('https://127.0.0.1:'))
assert.ok(rust?.startsWith('http://127.0.0.1:'))
const output = path.resolve('test-results/recordings')
await mkdir(output, { recursive: true })
const password = 'media-phase2-fixture-password'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B4HkAAAAASUVORK5CYII=',
  'base64',
)
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')
let browser, aliceContext, bobContext
let page, bobPage
let problem = ''
const steps = []
const browserErrors = []
function captureBrowserDiagnostics(which, label) {
  which.on('pageerror', error => browserErrors.push(label + ' JavaScript: ' + error.message))
  which.on('console', message => {
    if (message.type() === 'error') browserErrors.push(label + ' Console: ' + message.text().slice(0, 500))
  })
  which.on('requestfailed', request => {
    if (request.url().includes('/api/v1/')) {
      browserErrors.push(label + ' API network failure: ' + request.method()
        + ' ' + new URL(request.url()).pathname + ' '
        + (request.failure()?.errorText || 'unknown'))
    }
  })
  which.on('response', response => {
    if (response.url().includes('/api/v1/') && response.status() >= 400) {
      browserErrors.push(label + ' HTTP ' + response.status() + ' '
        + response.request().method() + ' ' + new URL(response.url()).pathname)
    }
  })
}


async function api(route, token, body) {
  const response = await fetch(rust + route, {
    method: body ? 'POST' : 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error('Rust API ' + route + ' returned ' + response.status + ' ' + JSON.stringify(json))
  return json
}
async function photograph(label, which = page) {
  const target = path.join(output, 'media-' + label + '.png')
  await which.screenshot({ path: target, fullPage: true, animations: 'disabled' })
  await which.waitForTimeout(600)
  steps.push(label)
}
async function login(which, account) {
  await which.goto(origin + '/#/pages/account-access?screen=3', { waitUntil: 'domcontentloaded' })
  // Screenshot evidence confirms that uni-app renders placeholder overlays;
  // the actual editable <input> elements have no stable native placeholder.
  // Select the real fields by the original login screen's .fields layout.
  await which.locator('.fields .field input').nth(0).fill(account)
  await which.locator('.fields .field input').nth(1).fill(password)
  await which.locator('.primary.submit').click()
  // uni-app reLaunch('/pages/chat-home') resolves to the tab root '#/'.
  // Assert actual logged-in chat content instead of a non-existent hash route.
  await which.getByRole('button', { name: /bob Hello from real Rust|alice/ }).first()
    .waitFor({ timeout: 15000 })
}
async function uploadViaChooser(which, label, filename, mime, bytes) {
  await which.locator('[aria-label="附件"]').click()
  await which.locator('.attachment-grid').waitFor({ state: 'visible', timeout: 10000 })
  // Use the actual native input wired over the user-facing attachment tile.
  // setInputFiles produces a genuine browser File/change event (no API mocks),
  // while avoiding headless CI's unreliable OS file-dialog event dispatch.
  const kind = label === '文件' ? 'file' : label === '拍照' ? 'camera' : 'album'
  const picker = which.locator('.attachment-grid input[type="file"][data-kind="' + kind + '"]')
  await picker.waitFor({ state: 'attached', timeout: 10000 })
  await picker.setInputFiles({ name: filename, mimeType: mime, buffer: bytes })
  // Assert the real message in the UI, not a mocked file chooser result.
  const mediaLabel = label === '文件' ? '下载文件 ' + filename : '查看图片 ' + filename
  await which.locator('[aria-label="' + mediaLabel + '"]').waitFor({ timeout: 25000 })
  await which.waitForTimeout(600)
}
async function waitForAttachment(token, account, kind, groupId) {
  const until = Date.now() + 15000
  while (Date.now() < until) {
    const url = groupId
      ? '/api/v1/groups/' + groupId + '/messages'
      : '/api/v1/conversations/' + account + '/messages'
    const data = await api(url, token)
    const found = data.messages?.find(item => item.attachment?.kind === kind)
    if (found) return found
    await new Promise(r => setTimeout(r, 300))
  }
  throw new Error('Real Rust message with kind=' + kind + ' did not arrive')
}

try {
  const tokens = {}
  for (const username of ['alice', 'bob', 'carol']) {
    await api('/api/v1/register', undefined, { username, password })
    tokens[username] = (await api('/api/v1/login', undefined, { username, password })).access_token
  }
  const group = (await api('/api/v1/groups', tokens.alice, { name: 'media_room' })).id
  const join = (await api('/api/v1/group-join-requests', tokens.bob, { group_id: group })).id
  await api('/api/v1/group-join-requests/' + join + '/response', tokens.alice, { decision: 'accept' })
  await api('/api/v1/messages', tokens.bob, {
    recipient_id: 'alice', client_msg_id: 'initial-media-e2e', body: 'Hello from real Rust',
  })

  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  })
  const options = {
    ignoreHTTPSErrors: true, locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    recordVideo: { dir: output, size: { width: 390, height: 844 } },
  }
  aliceContext = await browser.newContext(options)
  await aliceContext.grantPermissions(['microphone'], { origin })
  page = await aliceContext.newPage()
  captureBrowserDiagnostics(page, 'alice')
  await login(page, 'alice')
  await photograph('01-alice-logged-in')
  await page.getByRole('button', { name: /bob Hello from real Rust/ }).click()
  await page.getByText('真实私聊').waitFor()
  await photograph('02-real-rust-dm')

  await uploadViaChooser(page, '相册', 'sample.png', 'image/png', png)
  const image = await waitForAttachment(tokens.bob, 'alice', 'image')
  assert.equal(image.attachment.filename, 'sample.png')
  await photograph('03-image-sent')

  await page.locator('[aria-label="开始真实语音录制"]').click()
  await page.getByText('正在真实录音').waitFor({ timeout: 10000 })
  await page.waitForTimeout(1200)
  await page.locator('[aria-label="完成录音并发送语音"]').click()
  const voice = await waitForAttachment(tokens.bob, 'alice', 'voice')
  assert.equal(voice.attachment.content_type, 'audio/webm')
  await photograph('04-voice-sent')

  await uploadViaChooser(page, '文件', 'report.pdf', 'application/pdf', pdf)
  const file = await waitForAttachment(tokens.bob, 'alice', 'file')
  assert.equal(file.attachment.filename, 'report.pdf')
  await photograph('05-file-sent')

  await page.locator('[aria-label="返回"]').click()
  await page.getByRole('button', { name: /media_room/ }).click()
  await page.getByText('真实群聊').waitFor()
  await uploadViaChooser(page, '相册', 'group.png', 'image/png', png)
  const groupImage = await waitForAttachment(tokens.bob, '', 'image', group)
  assert.equal(groupImage.attachment.filename, 'group.png')
  await photograph('06-group-image')
  const denied = await fetch(rust + '/api/v1/attachments/' + groupImage.attachment.id, {
    headers: { Authorization: 'Bearer ' + tokens.carol },
  })
  assert.equal(denied.status, 404, 'non-member group media must not be downloadable')

  bobContext = await browser.newContext(options)
  bobPage = await bobContext.newPage()
  captureBrowserDiagnostics(bobPage, 'bob')
  await login(bobPage, 'bob')
  await bobPage.getByRole('button', { name: /^alice\s*$/ }).click()
  await bobPage.getByText('真实私聊').waitFor()
  await bobPage.locator('[aria-label="下载文件 report.pdf"]').waitFor({ timeout: 12000 })
  await photograph('07-bob-received-file', bobPage)
  const downloading = bobPage.waitForEvent('download', { timeout: 10000 })
  await bobPage.locator('[aria-label="下载文件 report.pdf"]').click()
  const download = await downloading
  assert.equal(download.suggestedFilename(), 'report.pdf')
  await photograph('08-bob-downloaded-file', bobPage)

  console.log('PASS: actual H5 login, DM photo, browser voice, PDF, group media, recipient download, access isolation')
} catch (error) {
  problem = error?.stack || String(error)
  console.error(problem)
  if (page) {
    await page.screenshot({ path: path.join(output, 'media-failure.png'), fullPage: true }).catch(() => {})
    await writeFile(path.join(output, 'media-failure-dom.html'), await page.content()).catch(() => {})
  }

} finally {
  for (const [context, name] of [[aliceContext, 'alice'], [bobContext, 'bob']]) {
    if (!context) continue
    try {
      const video = context.pages()[0]?.video()
      await context.close()
      if (video) await video.saveAs(path.join(output, 'globalchat-media-' + name + '.webm'))
    } catch (e) {
      problem += '\nvideo finalization: ' + String(e)
    }
  }
  await browser?.close().catch(() => {})
  await writeFile(path.join(output, 'media-e2e-summary.json'), JSON.stringify({
    test: 'real browser media actions connected to Rust/SQLite API over loopback HTTPS',
    recordings: 'Chromium virtual audio input; no Android physical device was involved',
    result: problem ? 'FAIL' : 'PASS',
    steps, problem, browserErrors, timestamp: new Date().toISOString(),
  }, null, 2))
  for (const name of ['alice', 'bob']) {
    try {
      const file = path.join(output, 'globalchat-media-' + name + '.webm')
      const bytes = (await stat(file)).size
      if (bytes < 1024) throw new Error('tiny video')
    } catch (e) {
      problem += '\nMissing required video ' + name + ': ' + String(e)
    }
  }
}
if (problem) process.exitCode = 1
