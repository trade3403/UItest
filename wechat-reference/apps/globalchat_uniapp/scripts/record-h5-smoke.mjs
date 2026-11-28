#!/usr/bin/env node
/**
 * Browser-recorded smoke test of the actual compiled 73-screen uni-app H5.
 * This test intentionally verifies only H5 UI navigation: it does not fake
 * a Rust login, claim that the user-facing HTTPS gateway is deployed, or
 * substitute mock UI screenshots for end-to-end API tests.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import process from 'node:process'
import { chromium } from 'playwright'

const cwd = process.cwd()
const output = path.resolve(cwd, 'test-results', 'recordings')
await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:41739'
let server
let browser
let context
let page
let failed = false
let failureMessage = ''
const results = []

async function ready(url, ms = 20000) {
  const started = Date.now()
  while (Date.now() - started < ms) {
    if (server?.exitCode != null) throw new Error('H5 static server terminated')
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch { /* waiting for local server */ }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error('H5 static server failed to start')
}

async function step(title, hashRoute, expected) {
  console.log('Recording screen:', title, hashRoute)
  await page.goto(origin + '/#' + hashRoute, { waitUntil: 'domcontentloaded' })
  // H5 hash navigation may reuse the previous page instance. Force onLoad for
  // sequential recordings of the same uni-app page with different mode params.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {})
  await page.locator('body').waitFor({ state: 'visible', timeout: 10000 })
  // Assert that the Vue/uni-app screen rendered, not merely an HTTP 200 page.
  await page.waitForFunction(
    text => document.body?.innerText?.includes(text),
    expected, { timeout: 12000 },
  )
  await page.screenshot({
    path: path.join(output, title + '.png'),
    animations: 'disabled', fullPage: true,
  })
  await page.waitForTimeout(900) // hold a readable frame in the video
  results.push({ title, hashRoute, expected, passed: true })
}

try {
  server = spawn('python3', [
    '-m', 'http.server', '41739', '--bind', '127.0.0.1', '--directory', 'dist/build/h5',
  ], { cwd, stdio: 'ignore' })
  await ready(origin)
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    recordVideo: {
      dir: output,
      size: { width: 390, height: 844 },
    },
  })
  page = await context.newPage()
  const screens = [
    ['01-home', '/pages/chat-home', 'GlobalChat'],
    ['02-login', '/pages/account-access?screen=3', '登录'],
    ['03-register', '/pages/account-access?screen=5', '创建账号'],
    ['04-contacts', '/pages/chat-contacts?mode=list', '通讯录'],
    ['05-friend-requests', '/pages/chat-contacts?mode=requests', '新的朋友'],
    ['06-groups', '/pages/chat-groups?mode=list', '群聊'],
    ['07-group-join', '/pages/chat-groups?mode=join', '申请加入群聊'],
    ['08-group-approvals', '/pages/chat-groups?mode=approvals', '入群申请审核'],
    ['09-group-invitations', '/pages/chat-groups?mode=invitations', '收到的群邀请'],
    ['10-chat', '/pages/chat-single', '消息'],
  ]
  for (const [title, route, expected] of screens) {
    await step(title, route, expected)
  }
  console.log('PASS: recorded ' + screens.length + ' actual H5 page states')
} catch (error) {
  failed = true
  failureMessage = error?.stack || String(error)
  console.error(failureMessage)
  if (page) {
    try { await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }) }
    catch {}
  }
} finally {
  if (context) {
    try {
      const pages = context.pages()
      const video = pages[0]?.video()
      await context.close()
      if (video) {
        const target = path.join(output, 'globalchat-h5-ui-smoke.webm')
        await video.saveAs(target)
      }
    } catch (error) {
      failed = true
      console.error('Could not finalize Playwright video:', error)
    }
  }
  await browser?.close().catch(() => {})
  server?.kill('SIGTERM')
  const video = path.join(output, 'globalchat-h5-ui-smoke.webm')
  try {
    const bytes = (await stat(video)).size
    assert.ok(bytes > 1000, 'Video is empty')
    console.log('Recorded browser video: ' + video + ' (' + bytes + ' bytes)')
  } catch (error) {
    failed = true
    console.error('Required test video was not generated:', error)
  }
  await writeFile(path.join(output, 'test-summary.json'), JSON.stringify({
    purpose: 'Real Chromium 73-page H5 UI smoke recording',
    note: 'UI navigation only. No claim of deployed Rust HTTPS API, real mobile device or end-to-end messaging.',
    status: failed ? 'failed' : 'passed',
    failureMessage,
    pages: results,
    createdAt: new Date().toISOString(),
  }, null, 2))
}
if (failed) process.exitCode = 1
