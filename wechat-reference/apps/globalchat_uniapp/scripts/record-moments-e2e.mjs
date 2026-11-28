#!/usr/bin/env node
/** Real Chromium + real Rust/SQLite friends-only Moments end-to-end with video. */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const origin = process.env.TEST_ORIGIN
const rust = process.env.TEST_RUST_BASE
assert.ok(origin?.startsWith('https://127.0.0.1:'))
assert.ok(rust?.startsWith('http://127.0.0.1:'))
const output = path.resolve('test-results', 'recordings')
await mkdir(output, { recursive:true })
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8B4HkAAAAASUVORK5CYII=', 'base64')
const password = 'moments-browser-password-2026'
let browser
const contexts = []
const videos = []
const steps = []
let problem = ''

async function api(path, token, data) {
  const response = await fetch(rust + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization:'Bearer ' + token } : {}),
      'Content-Type':'application/json' },
    ...(data === undefined ? {} : { body:JSON.stringify(data) }),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error('Rust ' + response.status + ' ' + path + ' ' + JSON.stringify(json))
  return json
}
async function shot(page, label) {
  await page.screenshot({path:path.join(output,'moments-'+label+'.png'),fullPage:true,animations:'disabled'})
  await page.waitForTimeout(400)
  steps.push(label)
}
async function login(account) {
  const context = await browser.newContext({ ignoreHTTPSErrors:true, locale:'zh-CN',
    viewport:{width:390,height:844}, recordVideo:{dir:output,size:{width:390,height:844}} })
  contexts.push([account, context])
  const page = await context.newPage()
  page.on('pageerror', error => { problem += '\n' + account + ': ' + error.message })
  await page.goto(origin + '/#/pages/account-access?screen=3')
  await page.locator('.fields .field input').nth(0).fill(account)
  await page.locator('.fields .field input').nth(1).fill(password)
  await page.locator('.primary.submit').click()
  await page.getByText(account === 'alice' ? '朋友圈' : '朋友圈').first().waitFor({timeout:12000})
  await page.locator('.nav-tab[aria-label="朋友圈"]').click()
  await page.getByText('记录生活，分享此刻').waitFor({timeout:12000})
  await shot(page,account+'-feed')
  return page
}
try {
  const tokens = {}
  for (const name of ['alice','bob','carol']) {
    await api('/api/v1/register',undefined,{username:name,password})
    tokens[name] = (await api('/api/v1/login',undefined,{username:name,password})).access_token
  }
  const request = (await api('/api/v1/friend-requests',tokens.bob,
    {recipient_id:'alice',message:'Moments automated friend test'})).id
  await api('/api/v1/friend-requests/'+request+'/response',tokens.alice,{decision:'accept'})
  browser = await chromium.launch({headless:true,args:['--no-sandbox']})
  const alice = await login('alice')
  await alice.locator('[aria-label="发表朋友圈"]').click()
  await alice.locator('.compose-input textarea').fill('朋友圈真实发布：今天的阳光很好！')
  const picker = alice.locator('.moments-select-photos input[type="file"]')
  await picker.waitFor({state:'attached',timeout:10000})
  await picker.setInputFiles({name:'my-photo.png',mimeType:'image/png',buffer:png})
  await alice.locator('.selected-photo').waitFor({ state:'visible', timeout:15000 })
  await alice.getByRole('button',{name:'发表',exact:true}).click()
  await alice.getByText('朋友圈真实发布：今天的阳光很好！').waitFor({timeout:20000})
  await shot(alice,'alice-posted-photo')
  const posts = (await api('/api/v1/moments',tokens.alice)).moments
  assert.equal(posts.length,1)
  assert.equal(posts[0].images.length,1)
  assert.equal(posts[0].images[0].filename,'my-photo.png')
  assert.equal((await api('/api/v1/moments',tokens.carol)).moments.length,0)
  const bob = await login('bob')
  await bob.getByText('朋友圈真实发布：今天的阳光很好！').waitFor({timeout:12000})
  await shot(bob,'bob-sees-friend-post')
  await bob.getByRole('button',{name:'点赞 alice'}).click()
  await bob.getByText('1 人觉得很赞').waitFor({timeout:10000})
  await bob.getByRole('button',{name:'评论 alice'}).click()
  await bob.locator('[aria-label="评论内容"] input, input[aria-label="评论内容"]').first().fill('好漂亮的照片！')
  await bob.getByRole('button',{name:'发送',exact:true}).click()
  await bob.getByText('好漂亮的照片！').waitFor({timeout:12000})
  await shot(bob,'bob-liked-commented')
  const revised = (await api('/api/v1/moments',tokens.bob)).moments[0]
  assert.equal(revised.likes_count,1)
  assert.equal(revised.comments[0].body,'好漂亮的照片！')
  const carol = await login('carol')
  await carol.getByText('朋友圈还没有动态').waitFor({timeout:12000})
  await shot(carol,'carol-isolated')
  console.log('PASS: actual Moments navigation, photo publishing, friend feed, like, comment, stranger privacy')
} catch (error) {
  problem += '\n' + (error?.stack || String(error))
  console.error(problem)
  for (const [name,ctx] of contexts) {
    try { await ctx.pages()[0]?.screenshot({path:path.join(output,'moments-failure-'+name+'.png'),fullPage:true}) } catch {}
  }
} finally {
  for (const [name,ctx] of contexts) {
    try {
      const video = ctx.pages()[0]?.video()
      await ctx.close()
      if (video) {
        const destination = path.join(output,'globalchat-moments-'+name+'.webm')
        await video.saveAs(destination)
        videos.push({name,bytes:(await stat(destination)).size})
      }
    } catch(error) { problem += '\nvideo error: ' + String(error) }
  }
  await browser?.close().catch(()=>{})
  await writeFile(path.join(output,'moments-e2e-summary.json'),JSON.stringify({
    result:problem?'FAIL':'PASS',steps,videos,problem,
    note:'Real local TLS Rust/SQLite, Chromium simulated mobile viewport; not Android hardware.',
  },null,2))
}
if (problem) process.exitCode=1
