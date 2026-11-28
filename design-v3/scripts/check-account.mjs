import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'

const require = createRequire(new URL('../.app/package.json', import.meta.url))
const { chromium } = require(process.env.GLOBALCHAT_PLAYWRIGHT || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.GLOBALCHAT_CHROMIUM })
const base = process.env.GLOBALCHAT_ORIGIN || 'http://127.0.0.1:4173'
const evidence = new URL('../.app/account-evidence/', import.meta.url)
await mkdir(evidence, { recursive: true })

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  for (const [screen, action, file] of [[3, '登录', 'login'], [5, '创建账号', 'register']]) {
    await page.goto(base + '/#/pages/account-access?screen=' + screen)
    await page.reload()
    await page.locator('.credential-screen .form-title').getByText(action, { exact: true }).waitFor()
    await page.screenshot({ path: new URL(file + '.png', evidence).pathname })
    assert.equal(await page.locator('.preview-status, .preview-home').count(), 0)
    const password = page.locator('.credential-screen input[type=password]')
    await password.waitFor()
    await page.getByRole('button', { name: '显示密码' }).click()
    await page.getByRole('button', { name: '隐藏密码' }).click()
    await password.waitFor()
    await page.locator('.credential-screen .submit').click()
    await page.getByRole('alert').getByText('请填写所有必填项').waitFor()
    await page.setViewportSize({ width: 320, height: 640 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
    await page.setViewportSize({ width: 390, height: 844 })
    console.log('PASS ' + file + ': route, screenshot, visibility toggle, required fields, 320px width')
  }
} finally {
  await browser.close()
}
