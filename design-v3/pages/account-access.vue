<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import { screenUrl } from '../screen-data'
import { socialConfigured, registerAccount, loginAccount, socialErrorText, SocialApiError } from '../services/social-client'
import { utf8ByteLength } from '../services/utf8-byte-length'

type Field = [string, string, ('password' | 'code')?]
const descriptions: Record<number, { title: string; heading: string; fields: Field[]; action: string }> = {
  3: { title: '账号密码登录', heading: '欢迎使用 GlobalChat', fields: [['手机号 / 邮箱', '输入手机号或邮箱'], ['登录密码', '输入密码', 'password']], action: '登录' },
  4: { title: '短信验证码登录', heading: '安全验证', fields: [['手机号码', '+86 138 0012 2026'], ['验证码', '3 8 5 1 9 2', 'code']], action: '验证并登录' },
  5: { title: '创建账号', heading: '开启你的安全沟通', fields: [['你的昵称', '输入显示名称'], ['手机号码', '+86 请输入手机号'], ['设置密码', '请输入密码', 'password']], action: '创建账号' },
  6: { title: '找回密码', heading: '安全验证', fields: [['账号', '手机号或邮箱'], ['验证码', '输入 6 位验证码', 'code'], ['新密码', '至少 8 位字符', 'password']], action: '完成密码重设' },
  7: { title: '服务条款与隐私', heading: '开启你的安全沟通', fields: [], action: '同意并继续' },
}
const screen = ref(2)
const globeLoaded = ref(false)
const statusInset = ref(0)
const config = computed(() => {
  if (socialConfigured && screen.value === 3) return {
    title: '账号密码登录', heading: '欢迎使用 GlobalChat',
    fields: [['GlobalChat ID', '3–32 位小写字母、数字或下划线'], ['登录密码', '请输入密码', 'password']] as Field[],
    action: '登录',
  }
  if (socialConfigured && screen.value === 5) return {
    title: '创建账号', heading: '开启你的安全沟通',
    fields: [['GlobalChat ID', '3–32 位小写字母、数字或下划线'], ['设置密码', '请输入密码', 'password']] as Field[],
    action: '注册并登录',
  }
  return descriptions[screen.value]
})
const values = reactive<Record<string, string>>({})
const submitting = ref(false)
const formError = ref('')
const registeredAccounts = new Set<string>()
const credentialScreen = computed(() => screen.value === 3 || screen.value === 5)
const consent = ref(true)
const revealPassword = ref(false)
const retry = ref(0)
let timeout: ReturnType<typeof setTimeout> | undefined
let interval: ReturnType<typeof setInterval> | undefined
onLoad(options => {
  // #ifdef APP-PLUS
  statusInset.value = Math.max(0, Number(uni.getSystemInfoSync().statusBarHeight || 0))
  // #endif
  const requested = Number(options?.screen)
  if (requested >= 1 && requested <= 7) screen.value = requested
  if (screen.value === 1 && options?.preview !== '1') {
    timeout = setTimeout(() => uni.redirectTo({ url: screenUrl(2) }), 1600)
  }
})
onUnload(() => { clearTimeout(timeout); clearInterval(interval) })

function open(screen: number) { uni.navigateTo({ url: screenUrl(screen) }) }
function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.redirectTo({ url: screenUrl(2) })
}
function sendCode() {
  if (socialConfigured) { uni.showToast({ title: '短信服务尚未接入', icon: 'none' }); return }
  if (retry.value) return
  retry.value = 60
  uni.showToast({ title: '演示验证码 385192', icon: 'none' })
  interval = setInterval(() => {
    retry.value--
    if (!retry.value) clearInterval(interval)
  }, 1000)
}
async function submit() {
  if (submitting.value) return
  formError.value = ''
  if (socialConfigured && (screen.value === 3 || screen.value === 5)) {
    const username = (values['GlobalChat ID'] || '').trim()
    const password = values[screen.value === 3 ? '登录密码' : '设置密码'] || ''
    if (!username || !password) { formError.value = '请填写账号和密码'; return }
    if (!/^[a-z0-9_]{3,32}$/.test(username)) {
      formError.value = 'GlobalChat ID 须为 3–32 位小写字母、数字或下划线'
      return
    }
    const creating = screen.value === 5
    const passwordBytes = utf8ByteLength(password)
    if (creating && (passwordBytes < 12 || passwordBytes > 256)) {
      formError.value = '密码长度须为 12–256 字节'
      return
    }
    submitting.value = true
    try {
      if (creating && !registeredAccounts.has(username)) {
        await registerAccount(username, password)
        registeredAccounts.add(username)
      }
      await loginAccount(username, password)
      uni.reLaunch({ url: '/pages/chat-home' })
    } catch (error) {
      if (creating && registeredAccounts.has(username)) {
        formError.value = '账号已创建，自动登录未成功。可重试登录或返回登录页。'
      } else if (creating && error instanceof SocialApiError && error.status === 409) {
        formError.value = '该 GlobalChat ID 已被使用，请登录或更换账号 ID'
      } else if (!creating && error instanceof SocialApiError && error.status === 401) {
        formError.value = '账号或密码不正确'
      } else {
        formError.value = socialErrorText(error)
      }
    } finally { submitting.value = false }
    return
  }
  if (socialConfigured && (screen.value === 4 || screen.value === 6)) {
    uni.showToast({ title: '短信验证与找回密码尚未接入', icon: 'none' })
    return
  }
  if (screen.value === 7 && !consent.value) {
    uni.showToast({ title: '请先阅读并同意协议', icon: 'none' })
    return
  }
  if (config.value.fields.some(([label]) => !values[label]?.trim())) {
    if (credentialScreen.value) formError.value = '请填写所有必填项'
    else uni.showToast({ title: '请填写完整信息', icon: 'none' })
    return
  }
  if ((screen.value === 4 || screen.value === 6) && values['验证码'].replace(/\s/g, '') !== '385192') {
    uni.showToast({ title: '请输入演示验证码 385192', icon: 'none' })
    return
  }
  const password = values[screen.value === 5 ? '设置密码' : '新密码']
  if ((screen.value === 5 || screen.value === 6) && (password.length < 8 || (screen.value === 5 && !(/\d/.test(password) && /[a-z]/i.test(password))))) {
    if (screen.value === 5) formError.value = '密码至少 8 位，并包含字母和数字'
    else uni.showToast({ title: '请输入符合要求的密码', icon: 'none' })
    return
  }
  if (screen.value === 6) uni.redirectTo({ url: screenUrl(3) })
  else if (screen.value === 5) open(7)
  else uni.reLaunch({ url: '/pages/chat-home' })
}
function showInfo(title: string) {
  uni.showModal({ title, content: '此页面使用演示数据。', showCancel: false })
}
</script>

<template>
  <view class="screen auth light" :class="['auth-' + screen, { intro: screen < 3, 'credential-screen': credentialScreen || screen !== 7 }]">
    <view v-if="[1,2,3,4,5,6,7].includes(screen)" class="gc-auth-safe-top" :style="{ height: statusInset + 'px' }" aria-hidden="true" />
    <view v-if="screen > 2" class="top">
      <button role="button" class="icon-button back" aria-label="返回" @click="back"><DesignIcon name="chevron" :color="screen !== 7 ? '#e3f5ed' : '#15253e'" /></button>
      <view v-if="screen !== 7" class="account-wordmark">
        <view class="account-logo" aria-hidden="true"><text>G</text></view>
        <text>GlobalChat</text>
      </view>
      <text v-else>{{ config.title }}</text><view class="spacer" />
      <button role="button" class="icon-button" aria-label="账号入口" @click="open(2)"><DesignIcon name="more" :color="screen !== 7 ? '#e3f5ed' : '#15253e'" /></button>
    </view>
    <view v-if="screen === 1" class="body splash">
      <view class="gc-intro-stack">
      <view class="gc-globe-stage">
      <!-- #ifdef APP-PLUS -->
      <image id="auth-globe" class="intro-globe native-globe" style="display:block;width:100%;height:180px;flex-shrink:0;" src="/static/single/account-globe-wide.webp" mode="aspectFit" aria-hidden="true" @load="globeLoaded = true" @error="globeLoaded = false" />
      <!-- #endif -->
      <!-- #ifndef APP-PLUS -->
      <image class="intro-globe" src="/static/single/account-globe-wide.webp" mode="aspectFit" aria-hidden="true" />
      <!-- #endif -->
        <view class="gc-network-flow" aria-hidden="true">
          <view class="gc-flow-packet gc-flow-a" />
          <view class="gc-flow-packet gc-flow-b" />
          <view class="gc-flow-packet gc-flow-c" />
        </view>
      </view>
      <view class="account-logo intro-logo" aria-hidden="true"><text>G</text></view><text class="brand-title">GlobalChat</text>
      <view class="splash-foot"><view class="loading"><view /></view><text class="muted">正在准备安全聊天体验</text></view>
      </view>
    </view>
    <view v-else-if="screen === 2" class="body welcome">
      <view class="gc-intro-stack">
      <view class="gc-globe-stage">
      <!-- #ifdef APP-PLUS -->
      <image id="auth-globe" class="intro-globe native-globe" style="display:block;width:100%;height:180px;flex-shrink:0;" src="/static/single/account-globe-wide.webp" mode="aspectFit" aria-hidden="true" @load="globeLoaded = true" @error="globeLoaded = false" />
      <!-- #endif -->
      <!-- #ifndef APP-PLUS -->
      <image class="intro-globe" src="/static/single/account-globe-wide.webp" mode="aspectFit" aria-hidden="true" />
      <!-- #endif -->
        <view class="gc-network-flow" aria-hidden="true">
          <view class="gc-flow-packet gc-flow-a" />
          <view class="gc-flow-packet gc-flow-b" />
          <view class="gc-flow-packet gc-flow-c" />
        </view>
      </view>
      <view class="account-logo intro-logo" aria-hidden="true"><text>G</text></view><text class="brand-title">GlobalChat</text>
      <text class="tagline">欢迎使用 GlobalChat</text>
      <view class="welcome-actions">
        <button role="button" class="primary" @click="open(3)">登录 GlobalChat</button>
        <button role="button" class="link" @click="open(5)">创建新账号</button>
        <button role="button" class="muted" @click="open(7)">服务条款与隐私</button>
      </view>
      </view>
    </view>
    <view v-else class="body auth-content">
      <!-- #ifdef APP-PLUS -->
      <view v-if="screen !== 7" class="credential-banner native-credential-banner" aria-hidden="true" style="display:block;height:132px;min-height:132px;flex-shrink:0;margin:0 0 12px;overflow:hidden;">
        <image id="auth-globe" class="native-globe" style="display:block;width:100%;height:132px;" src="/static/single/account-globe-wide.webp" mode="aspectFit" @load="globeLoaded = true" @error="globeLoaded = false" />
      </view>
      <!-- #endif -->
      <!-- #ifndef APP-PLUS -->
      <view v-if="screen !== 7" class="credential-banner" aria-hidden="true">
        <image class="globe-routes" src="/static/single/account-globe-routes.webp" mode="aspectFit" />
        <image class="globe-static" src="/static/single/account-globe-wide.webp" mode="aspectFit" />
      </view>
      <!-- #endif -->
      <text class="form-title">{{ credentialScreen ? (screen === 3 ? '登录' : '创建账号') : config.title }}</text>
      <text class="muted">{{ credentialScreen ? (socialConfigured ? (screen === 3 ? '使用你的 GlobalChat ID 登录' : '选择你的 GlobalChat ID 和密码') : '演示模式 · 请使用示例信息') : screen === 7 ? '请阅读以下协议' : '演示功能 · 尚未接入真实服务' }}</text>
      <view v-if="screen === 7" class="agreements">
        <text>请阅读并同意以下协议</text>
        <button role="button" v-for="([title, description, icon]) in ([['用户服务协议', '使用范围、账号管理与责任', 'file'], ['隐私政策', '数据用途与用户权利', 'shield'], ['社区规范', '内容、举报与安全沟通', 'group']] as const)" :key="title" @click="showInfo(title)">
          <view class="icon-tile"><DesignIcon :name="icon" color="#275b4d" /></view>
          <view><text>{{ title }}</text><text class="muted">{{ description }}</text></view>
          <view class="spacer" /><DesignIcon name="chevron" color="#586a61" />
        </button>
        <label class="consent"><checkbox :checked="consent" color="#275b4d" @click="consent = !consent" />我已阅读并同意以上协议</label>
      </view>
      <view v-else class="fields">
        <view v-for="([label, placeholder, kind]) in config.fields" :key="label" class="field">
          <text>{{ label }}</text>
          <view class="input-line">
            <input v-model="values[label]" @input="formError = ''" :aria-label="label" :placeholder="placeholder" :placeholder-style="screen !== 7 ? 'color:#9ab6ad' : 'color:#8195ad'" :password="kind === 'password' && !revealPassword" :maxlength="kind === 'code' ? 6 : kind === 'password' ? 256 : 128" />
            <button role="button" v-if="kind === 'password'" :aria-label="revealPassword ? '隐藏密码' : '显示密码'" @click="revealPassword = !revealPassword">{{ revealPassword ? '隐藏' : '显示' }}</button>
            <button role="button" v-if="kind === 'code'" class="link" :disabled="retry > 0" @click="sendCode">{{ retry ? retry + ' 秒' : '获取验证码' }}</button>
          </view>
        </view>
      </view>
      <button role="button" v-if="screen === 3" class="link reset" @click="open(6)">忘记密码？</button>
      <text v-if="screen === 4 || screen === 5" class="muted field-note">{{ screen === 4 ? '验证码 60 秒后可重新发送' : (socialConfigured ? '密码长度 12–256 字节' : '密码至少 8 位，并包含字母和数字') }}</text>
      <text v-if="formError" role="alert" class="form-error">{{ formError }}</text>
      <button role="button" class="primary submit" :disabled="submitting" @click="submit">{{ submitting ? '正在提交…' : config.action }}</button>
      <view v-if="screen === 3" class="login-links">
        <button role="button" class="link" @click="open(4)">验证码登录</button><text>·</text><button role="button" class="link" @click="open(5)">新用户注册</button>
      </view>
      <button role="button" v-if="screen === 5" class="link change-login" @click="open(3)">已有账号？立即登录</button>
      <view v-if="screen === 3" class="other-login">
        <button role="button" class="link" @click="open(7)">服务条款与隐私</button>
      </view>
    </view>
  </view>
</template>

<style scoped lang="scss">
@import './section-shell.scss';
.auth.intro { background: #e4f0fe; --toolbar: #e4f0fe; }
.splash, .welcome { text-align: center; display: flex; flex-direction: column; align-items: center; }
.splash .brand { width: 130px; height: 130px; }
.brand-title { font-size: 34px; font-weight: 750; margin-top: 32px; }
.splash-foot { margin-top: auto; margin-bottom: 121px; }
.loading { width: 210px; height: 5px; margin-bottom: 17px; border-radius: 4px; background: #c4dcfc; overflow: hidden; }
.loading view { width: 61%; height: 100%; background: var(--blue); }
.welcome .brand { width: 104px; height: 104px; margin-top: clamp(35px, 10vh, 85px); font-size: 31px; }
.welcome .brand-title { margin-top: 27px; font-size: 28px; }
.tagline { font-size: 16px; margin: 9px 0 6px; }
.perks { width: calc(100% - 54px); margin-top: 51px; display: flex; gap: 13px; }
.perks view:not(.design-icon) { flex: 1; display: flex; flex-direction: column; gap: 24px; padding: 20px 0 9px; align-items: center; background: #fff; border-radius: 13px; font-size: 12px; font-weight: 700; }
.welcome-actions { width: calc(100% - 48px); display: grid; gap: 18px; margin-top: auto; margin-bottom: clamp(25px, 6vh, 55px); }
.welcome-actions button { min-height: 32px; }
.welcome-actions .primary { min-height: 49px; }
.auth-content { padding: 42px 22px 28px; }
.form-title, .auth-content > .muted { display: block; }
.form-title { font-size: 24px; font-weight: 750; }
.fields { margin-top: 30px; display: grid; gap: 24px; }
.field > text { font-size: 13px; font-weight: 700; display: block; margin-bottom: 6px; }
.input-line { display: flex; height: 52px; border-radius: 15px; background: #f5f8fd; padding: 0 14px; align-items: center; gap: 8px; }
.input-line input { flex: 1; min-width: 0; font-size: 13px; }
.input-line button { font-size: 12px; }
.input-line .design-icon { width: 15px; height: 15px; }
.screen .reset { display: block; text-align: right; width: 100%; margin-top: 44px; height: 26px; font-size: 12px; padding-right: 12px; }
.field-note { margin-top: 42px; }
.screen .submit { margin-top: 30px; min-height: 52px; }
.field-note + .submit { margin-top: 36px; }
.login-links { display: flex; justify-content: center; align-items: center; gap: 13px; margin-top: 22px; color: var(--blue); font-size: 13px; }
.screen .change-login { display: block; margin: 24px auto; font-size: 12px; }
.other-login { text-align: center; margin-top: 49px; display: grid; justify-items: center; gap: 17px; }
.other-login .icon-tile { border-radius: 50%; width: 52px; height: 52px; background: #f0f5fc; }
.agreements { margin-top: 22px; }
.agreements > text { font-weight: 700; }
.agreements button { display: flex; align-items: center; gap: 12px; text-align: left; width: 100%; min-height: 82px; padding: 0 8px; }
.agreements button:first-of-type { margin-top: 18px; }
.agreements button text { display: block; font-weight: 700; }
.agreements button .muted { font-weight: 400; margin-top: 5px; }
.agreements button > .design-icon { width: 16px; height: 16px; }
.consent { display: flex; align-items: center; gap: 6px; margin-top: 66px; font-size: 12px; }
.consent checkbox { transform: scale(.8); }
.consent + .submit { margin-top: 45px; }
.auth:not(.intro) { --toolbar: #fff; }
.auth .brand { display: flex; justify-content: center; gap: 5px; }
.auth .brand > view { width: 9px; height: 9px; background: #fff; border-radius: 50%; }
.splash .brand { margin-top: clamp(65px, 24vh, 200px); gap: 11px; box-sizing: border-box; padding: 0 0 24px 33px; }
.splash .brand > view { width: 24px; height: 24px; }
.splash .brand-title { margin-top: 33px; transform: translateX(1px); }
.splash > .muted { font-size: 15px; color: #8a9db5; transform: translate(-1px, -1px); }
.splash-foot > .muted { display: block; font-size: 10px; transform: translate(4px, -1px); }
.perks { margin-top: 65px; }
.perks > view:not(.design-icon) { min-height: 74px; box-sizing: content-box; }
.welcome-actions { row-gap: 20px; margin-bottom: clamp(26px, 7vh, 60px); }
.fields { margin-top: 40px; gap: 26px; }
.input-line :deep(.uni-input-input), .input-line :deep(.uni-input-wrapper) { background: transparent; }
.input-line :deep(.uni-input-placeholder) { letter-spacing: normal; }
.auth-3 .reset { margin-top: 43px; }
.auth-3 .submit { margin-top: 27px; }
.auth-4 .submit { margin-top: 43px; }
.auth-5 .submit { margin-top: 31px; }
.auth-6 .submit { margin-top: 101px; }
.agreements { margin-top: 32px; }
.consent { margin-top: 75px; }
.auth-7 .submit { margin-top: 56px; min-height: 50px; }
.other-login { position: relative; }
.other-login::before, .other-login::after {
  content: ''; position: absolute; top: 5px; height: 1px; width: 33%; background: #e4edf8;
}
.other-login::before { left: 6px; }
.other-login::after { right: 6px; }

.screen.credential-screen {
  --blue: #8ceec2;
  --toolbar: #09231f;
  --nav: #09231f;
  background: #09231f;
  color: #edf8f3;

  .top {
    position: relative;
    box-sizing: border-box;
    width: 100%;
    max-width: 440px;
    height: 64px;
    margin-inline: auto;
    padding-inline: 16px;
    background: var(--toolbar);
    color: inherit;
    border: 0;
  }
  .top > text, .top .icon-button { transform: none; }
  .icon-button { min-width: 44px; min-height: 44px; }
  .account-wordmark {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 20px;
    letter-spacing: -.4px;
    white-space: nowrap;
  }
  .account-logo {
    position: relative;
    display: grid;
    place-items: center;
    width: 35px;
    height: 34px;
    font: 800 28px/1 system-ui, sans-serif;
  }
  .account-logo::before {
    content: '';
    position: absolute;
    inset: 10px -2px 8px;
    border: 1.5px solid var(--blue);
    border-radius: 50%;
    transform: rotate(-26deg);
  }
  .account-logo::after {
    content: '';
    position: absolute;
    right: 0;
    top: 6px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--blue);
    box-shadow: 0 0 8px var(--blue);
  }
  .auth-content {
    box-sizing: border-box;
    width: 100%;
    max-width: 440px;
    margin-inline: auto;
    --account-gutter: 20px;
    padding: 0 var(--account-gutter) 24px;
  }
  .auth-content > :not(.credential-banner) {
    box-sizing: border-box;
    width: 100%;
    max-width: 320px;
    margin-inline: auto;
  }
  .credential-banner { height: clamp(120px, 20vh, 172px); margin: 0 calc(-1 * var(--account-gutter)) 12px; }
  .credential-banner image { display: block; width: 100%; height: 100%; }
  .credential-banner .globe-static { display: none; }

  @media (prefers-reduced-motion: reduce) {
    .credential-banner .globe-routes { display: none; }
    .credential-banner .globe-static { display: block; }
  }

  .form-title { font-size: 24px; line-height: 34px; font-weight: 700; letter-spacing: 0; }
  .muted { color: #a5bfb6; font-size: 12px; line-height: 18px; }
  .fields { margin-top: 18px; gap: 12px; }
  .field > text { font-size: 14px; line-height: 20px; font-weight: 500; margin-bottom: 4px; }
  .input-line { box-sizing: border-box; height: 48px; border: 1px solid #456b61; border-radius: 11px; background: #102f29; }
  .input-line:focus-within { border-color: var(--blue); }
  .input-line input { background: transparent; color: #edf8f3; font-size: 16px; line-height: 24px; }
  .input-line :deep(.uni-input-placeholder) { font-size: 15px; }
  .input-line button { display: grid; place-items: center; min-height: 44px; min-width: 44px; color: var(--blue); }
  .reset, .change-login, .login-links button { min-height: 44px; }
  .reset { display: flex; align-items: center; justify-content: flex-end; margin-top: 0; padding-right: 0; }
  .field-note { margin-top: 8px; }
  .submit { margin-top: 16px; min-height: 48px; font-size: 15px; border-radius: 11px; background: var(--blue); color: #09231f; }
  .submit[disabled] { opacity: .6; }
  .login-links button, .change-login, .submit { white-space: nowrap; }
  .form-error { display: block; margin: 10px 0 0; color: #ffb6a9; font-size: 13px; }
  .login-links, .change-login { margin-top: 8px; }
  .other-login { margin-top: 4px; }
  .login-links button, .change-login, .other-login button { display: grid; place-items: center; }
  .other-login button { min-height: 44px; color: #a5bfb6; font-size: 12px; }
  .other-login::before, .other-login::after { display: none; }

  @media (min-width: 360px) {
    .auth-content { --account-gutter: 24px; }
  }

}
</style>

<style scoped lang="scss">
.screen.credential-screen.intro {
  .splash,.welcome { width:100%; max-width:440px; margin-inline:auto; padding-inline:20px; box-sizing:border-box; }
  .intro-globe { display:block; width:100%; height:clamp(150px,28dvh,235px); flex-shrink:0; }
  .intro-logo { width:64px; height:62px; font-size:49px; margin:4px auto; }
  .intro-logo::before { inset:20px -2px 12px; }
  .brand-title { color:#edf8f3; font-size:28px; line-height:36px; margin:4px 0 0; transform:none; }
  .tagline { color:#edf8f3; font-size:20px; line-height:28px; margin:20px 0 0; }
  .welcome-actions { max-width:320px; width:100%; gap:8px; margin:24px 0 20px; }
  .welcome-actions button { min-height:44px; }
  .welcome-actions .primary { min-height:48px; background:var(--blue); color:#09231f; border-radius:11px; }
  .splash-foot { margin:clamp(22px,8dvh,72px) 0 0; }
}
.screen.auth-7 {
  background:#f4f4ee; color:#20352f;
  .top { background:#fdfdfa; }
  .auth-content { width:100%; max-width:440px; margin-inline:auto; padding:20px 20px 24px; box-sizing:border-box; }
  .form-title { font-size:24px; line-height:34px; }
  .agreements button { background:#fff; border-bottom:1px solid #dce2da; min-height:48px; }
  .submit { background:#275b4d; color:#fff; min-height:48px; }
}
</style>

<style scoped>
/* APP-PLUS uses the existing H5 reduced-motion artwork and explicit pixel
   sizes so the native WebView does not depend on clamp/dvh or animated WebP. */
.native-credential-banner { box-sizing:border-box; width:100%; height:132px; min-height:132px; flex-shrink:0; }
.native-credential-banner .native-globe { display:block; width:100%; height:132px; }
.intro-globe.native-globe { display:block; width:100%; height:180px; }
</style>

<style scoped>
/* Native account screens 01/02/03/07 only: respect status inset, keep content scrollable on short devices. */
.screen.auth:is(.auth-1,.auth-2,.auth-3,.auth-4,.auth-5,.auth-6,.auth-7) .gc-auth-safe-top{flex:none;min-height:0;background:inherit;}
.screen.auth:is(.auth-1,.auth-2) .body{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;padding:16px 20px 24px;box-sizing:border-box;}
.screen.auth:is(.auth-1,.auth-2) .gc-intro-stack{flex:none;display:flex;flex-direction:column;align-items:center;width:100%;max-width:400px;margin:auto;gap:0;}
.screen.auth:is(.auth-1,.auth-2) .gc-globe-stage{position:relative;width:100%;height:180px;max-width:400px;flex:none;overflow:hidden;}
.screen.auth:is(.auth-1,.auth-2) .gc-globe-stage .intro-globe{display:block;width:100%;height:100%;margin:0;}
.gc-network-flow{position:absolute;inset:0;pointer-events:none;overflow:hidden;}
.gc-flow-packet{position:absolute;width:5px;height:5px;border-radius:50%;background:#d9fff0;box-shadow:0 0 5px 2px #8ceec2,0 0 13px 4px #36ca98;will-change:left,top,opacity;opacity:0;}
.gc-flow-a{animation:gc-route-a 2.8s linear infinite;}
.gc-flow-b{animation:gc-route-b 3.4s linear infinite;animation-delay:-1.3s;}
.gc-flow-c{animation:gc-route-c 3.1s linear infinite;animation-delay:-2s;}
@keyframes gc-route-a{0%{left:20%;top:46%;opacity:0}8%{opacity:1}25%{left:32%;top:28%}50%{left:47%;top:21%}75%{left:63%;top:28%}92%{opacity:1}100%{left:77%;top:48%;opacity:0}}
@keyframes gc-route-b{0%{left:28%;top:72%;opacity:0}8%{opacity:1}25%{left:38%;top:53%}50%{left:49%;top:41%}75%{left:63%;top:38%}92%{opacity:1}100%{left:77%;top:48%;opacity:0}}
@keyframes gc-route-c{0%{left:20%;top:46%;opacity:0}8%{opacity:1}25%{left:31%;top:40%}50%{left:42%;top:46%}75%{left:51%;top:56%}92%{opacity:1}100%{left:55%;top:68%;opacity:0}}
.screen.auth-1 .splash-foot{margin:28px 0 0;}
.screen.auth-2 .welcome-actions{margin:24px 0 0;gap:8px;}
.screen.auth-2 .tagline{margin-top:16px;}
.screen.auth:is(.auth-3,.auth-4,.auth-5,.auth-6) .top{height:64px;min-height:64px;flex:none;padding-top:8px;}
.screen.auth-7{--ink:#20352f;--muted:#586a61;--blue:#275b4d;--pale:#e3eee7;--toolbar:#fdfdfa;--nav:#fdfdfa;background:#f4f4ee;color:#20352f;}
.screen.auth-7 .gc-auth-safe-top{background:#fdfdfa;}
.screen.auth-7 .top{height:56px;min-height:56px;padding:0 16px;gap:10px;border-bottom:1px solid #dce2da;color:#20352f;}
.screen.auth-7 .top > text,.screen.auth-7 .top .icon-button{transform:none;}
.screen.auth-7 .top > text{font-size:17px;font-weight:600;}
.screen.auth-7 .icon-button{min-width:44px;min-height:44px;}
.screen.auth-7 .auth-content{padding:24px 16px;max-width:440px;}
.screen.auth-7 .form-title{font-size:20px;line-height:28px;font-weight:600;}
.screen.auth-7 .muted{font-size:12px;line-height:18px;color:#586a61;font-weight:400;}
.screen.auth-7 .agreements{display:flex;flex-direction:column;gap:8px;margin-top:24px;}
.screen.auth-7 .agreements > text{font-size:15px;font-weight:500;line-height:22px;margin-bottom:4px;}
.screen.auth-7 .agreements button{box-sizing:border-box;min-height:64px;width:100%;padding:10px 12px;gap:10px;border:0;border-radius:12px;background:#fff;text-align:left;}
.screen.auth-7 .agreements button:first-of-type{margin-top:0;}
.screen.auth-7 .agreements .icon-tile{width:40px;height:40px;border-radius:10px;background:#e3eee7;}
.screen.auth-7 .agreements button text{font-size:15px;font-weight:500;line-height:22px;}
.screen.auth-7 .agreements button .muted{font-size:12px;font-weight:400;line-height:18px;margin-top:2px;}
.screen.auth-7 .agreements button > view:nth-child(2){min-width:0;flex:1;}
.screen.auth-7 .agreements button > .spacer{display:none;}
.screen.auth-7 .consent{margin-top:12px;min-height:44px;font-size:13px;color:#20352f;}
.screen.auth-7 .consent checkbox{transform:none;}
.screen.auth-7 .submit{margin-top:24px;min-height:48px;border-radius:12px;background:#275b4d;color:#fff;font-size:15px;font-weight:500;}
@media(max-height:640px){.screen.auth:is(.auth-1,.auth-2) .gc-globe-stage{height:150px}.screen.auth-2 .welcome-actions{margin-top:12px}.screen.auth-1 .splash-foot{margin-top:16px}}
@media(prefers-reduced-motion:reduce){.gc-flow-packet{animation:none;display:none;}}
</style>
