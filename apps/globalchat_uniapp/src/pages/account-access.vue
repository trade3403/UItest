<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import { screenUrl } from '../screen-data'
import { socialConfigured, currentAccount, registerAccount, loginAccount, socialErrorText } from '../services/social-client'

type Field = [string, string, ('password' | 'code')?]
const descriptions: Record<number, { title: string; heading: string; fields: Field[]; action: string }> = {
  3: { title: '账号密码登录', heading: '欢迎使用 GlobalChat', fields: [['手机号 / 邮箱', '138 0012 2026'], ['登录密码', '●●●●●●●●●●', 'password']], action: '登录' },
  4: { title: '短信验证码登录', heading: '安全验证', fields: [['手机号码', '+86 138 0012 2026'], ['验证码', '3 8 5 1 9 2', 'code']], action: '验证并登录' },
  5: { title: '创建账号', heading: '开启你的安全沟通', fields: [['你的昵称', '输入显示名称'], ['手机号码', '+86 请输入手机号'], ['设置密码', '至少 8 位，含数字和字母', 'password']], action: '创建账号' },
  6: { title: '找回密码', heading: '安全验证', fields: [['账号', '手机号或邮箱'], ['验证码', '输入 6 位验证码', 'code'], ['新密码', '至少 8 位字符', 'password']], action: '完成密码重设' },
  7: { title: '服务条款与隐私', heading: '开启你的安全沟通', fields: [], action: '同意并继续' },
}
const screen = ref(2)
const config = computed(() => {
  if (socialConfigured && screen.value === 3) return {
    title: '账号密码登录', heading: '欢迎使用 GlobalChat',
    fields: [['GlobalChat ID', '3–32 位小写字母、数字或下划线'], ['登录密码', '请输入密码', 'password']] as Field[],
    action: '登录',
  }
  if (socialConfigured && screen.value === 5) return {
    title: '创建账号', heading: '开启你的安全沟通',
    fields: [['GlobalChat ID', '3–32 位小写字母、数字或下划线'], ['设置密码', '至少 6 位', 'password']] as Field[],
    action: '注册并登录',
  }
  return descriptions[screen.value]
})
const values = reactive<Record<string, string>>({})
const consent = ref(true)
const revealPassword = ref(false)
const retry = ref(0)
let timeout: ReturnType<typeof setTimeout> | undefined
let interval: ReturnType<typeof setInterval> | undefined
onLoad(options => {
  if (socialConfigured && currentAccount()) {
    uni.reLaunch({ url: '/pages/chat-home' })
    return
  }
  const requested = Number(options?.screen)
  if (requested >= 1 && requested <= 7) screen.value = requested
  else if (socialConfigured) screen.value = 3
  if (screen.value === 1 && options?.preview !== '1') {
    timeout = setTimeout(() => uni.redirectTo({ url: screenUrl(2) }), 1600)
  }
})
onUnload(() => { clearTimeout(timeout); clearInterval(interval) })

function open(screen: number) { uni.navigateTo({ url: screenUrl(screen) }) }
function back() {
  if (socialConfigured) {
    if (screen.value === 5 || screen.value === 6 || screen.value === 4) {
      uni.redirectTo({ url: '/pages/account-access?screen=3' })
      return
    }
    return
  }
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
  if (socialConfigured && (screen.value === 3 || screen.value === 5)) {
    const username = (values['GlobalChat ID'] || '').trim()
    const password = values[screen.value === 3 ? '登录密码' : '设置密码'] || ''
    if (!username || !password) return uni.showToast({ title: '请填写账号和密码', icon: 'none' })
    try {
      if (screen.value === 5) await registerAccount(username, password)
      await loginAccount(username, password)
      uni.reLaunch({ url: '/pages/chat-home' })
    } catch (error) { uni.showToast({ title: socialErrorText(error), icon: 'none' }) }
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
    uni.showToast({ title: '请填写完整信息', icon: 'none' })
    return
  }
  if ((screen.value === 4 || screen.value === 6) && values['验证码'].replace(/\s/g, '') !== '385192') {
    uni.showToast({ title: '请输入演示验证码 385192', icon: 'none' })
    return
  }
  const password = values[screen.value === 5 ? '设置密码' : '新密码']
  if ((screen.value === 5 || screen.value === 6) && (password.length < 8 || (screen.value === 5 && !(/\d/.test(password) && /[a-z]/i.test(password))))) {
    uni.showToast({ title: '请输入符合要求的密码', icon: 'none' })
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
  <view class="screen auth light" :class="['auth-' + screen, { intro: screen < 3 }]">
    <PhoneStatus />
    <view v-if="screen > 2" class="top">
      <button role="button" class="icon-button back" aria-label="返回" @click="back"><DesignIcon name="chevron" color="#15253e" /></button>
      <text>{{ config.title }}</text><view class="spacer" />
      <button role="button" class="icon-button" aria-label="账号入口" @click="open(2)"><DesignIcon name="more" color="#15253e" /></button>
    </view>
    <view v-if="screen === 1" class="body splash">
      <view class="brand" aria-hidden="true"><view v-for="dot in 3" :key="dot" /></view><text class="brand-title">GlobalChat</text><text class="muted">连接每一次重要沟通</text>
      <view class="splash-foot"><view class="loading"><view /></view><text class="muted">正在准备安全聊天体验</text></view>
    </view>
    <view v-else-if="screen === 2" class="body welcome">
      <view class="brand" aria-hidden="true"><view v-for="dot in 3" :key="dot" /></view><text class="brand-title">GlobalChat</text><text class="tagline">与世界保持连接</text><text class="muted">安全、即时、自由沟通</text>
      <text v-if="socialConfigured" class="muted">已启用 Rust 真实账号服务；登录凭证仅保留在运行时内存</text>
      <text v-else class="muted">当前未配置真实 Rust API 地址，以下仅为 UI 预览</text>
      <view class="perks">
        <view v-for="(icon, i) in (['shield', 'video', 'globe'] as const)" :key="icon">
          <DesignIcon :name="icon" color="#1975fa" /><text>{{ ['隐私保护', '音视频', '全球沟通'][i] }}</text>
        </view>
      </view>
      <view class="welcome-actions">
        <button role="button" class="primary" @click="open(3)">登录 GlobalChat</button>
        <button role="button" class="link" @click="open(5)">创建新账号</button>
        <button role="button" class="muted" @click="open(7)">继续即表示同意服务条款及隐私政策</button>
      </view>
    </view>
    <view v-else class="body auth-content">
      <text class="form-title">{{ config.heading }}</text><text class="muted">简洁、安全的跨平台即时通信</text>
      <view v-if="screen === 7" class="agreements">
        <text>请阅读并同意以下协议</text>
        <button role="button" v-for="([title, description, icon]) in ([['用户服务协议', '使用范围、账号管理与责任', 'file'], ['隐私政策', '数据用途与用户权利', 'shield'], ['社区规范', '内容、举报与安全沟通', 'group']] as const)" :key="title" @click="showInfo(title)">
          <view class="icon-tile"><DesignIcon :name="icon" color="#1975fa" /></view>
          <view><text>{{ title }}</text><text class="muted">{{ description }}</text></view>
          <view class="spacer" /><DesignIcon name="chevron" color="#8195ad" />
        </button>
        <label class="consent"><checkbox :checked="consent" color="#1975fa" @click="consent = !consent" />我已阅读并同意以上协议</label>
      </view>
      <view v-else class="fields">
        <view v-for="([label, placeholder, kind]) in config.fields" :key="label" class="field">
          <text>{{ label }}</text>
          <view class="input-line">
            <input v-model="values[label]" :aria-label="label" :placeholder="placeholder" placeholder-style="color:#8195ad" :password="kind === 'password' && !revealPassword" :maxlength="kind === 'code' ? 6 : 128" />
            <button role="button" v-if="kind === 'password'" aria-label="显示或隐藏密码" @click="revealPassword = !revealPassword"><DesignIcon name="lock" color="#8195ad" /></button>
            <button role="button" v-if="kind === 'code'" class="link" :disabled="retry > 0" @click="sendCode">{{ retry ? retry + ' 秒' : '发送' }}</button>
          </view>
        </view>
      </view>
      <button role="button" v-if="screen === 3" class="link reset" @click="open(6)">忘记密码？</button>
      <text v-if="screen === 4 || screen === 5" class="muted field-note">{{ screen === 4 ? '验证码 60 秒后可重新发送' : '密码需包含字母和数字，不得少于 8 位' }}</text>
      <button role="button" class="primary submit" @click="submit">{{ config.action }}</button>
      <view v-if="screen === 3" class="login-links">
        <button role="button" class="link" @click="open(4)">验证码登录</button><text>·</text><button role="button" class="link" @click="open(5)">新用户注册</button>
      </view>
      <button role="button" v-if="screen === 5" class="link change-login" @click="open(3)">已有账号？立即登录</button>
      <view v-if="screen === 3" class="other-login">
        <text class="muted">其他方式</text><button role="button" class="icon-tile" aria-label="服务条款与隐私" @click="open(7)"><DesignIcon name="shield" color="#1975fa" /></button><text class="muted">登录即代表已阅读协议</text>
      </view>
    </view>
    <PhoneStatus bottom />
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
.auth-content { padding: 28px 20px 32px; }
.form-title, .auth-content > .muted { display: block; }
.form-title { font-size: 28px; font-weight: 750; line-height: 1.25; }
.auth-content > .muted { font-size: 15px !important; margin-top: 8px; line-height: 1.45; }
.fields { margin-top: 28px; display: grid; gap: 22px; }
.field > text { font-size: 16px; font-weight: 700; display: block; margin-bottom: 10px; }
.input-line {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 52px;
  border-radius: 14px;
  background: #eef3fb;
  padding: 0 14px;
  gap: 8px;
  overflow: hidden;
}
/* H5 的 uni-input 会再套一层，必须拉满外框，否则会出现「外框大、可输入区小」 */
.input-line :deep(uni-input) {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 52px;
  display: block;
}
.input-line :deep(.uni-input-wrapper) {
  width: 100% !important;
  height: 52px !important;
  min-height: 52px !important;
  display: flex !important;
  align-items: center !important;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  padding: 0 !important;
  margin: 0 !important;
}
.input-line :deep(.uni-input-input),
.input-line :deep(input) {
  flex: 1;
  width: 100% !important;
  height: 52px !important;
  min-height: 52px !important;
  line-height: 52px !important;
  font-size: 17px !important;
  background: transparent !important;
  border: 0 !important;
  outline: none !important;
  box-shadow: none !important;
  padding: 0 !important;
  margin: 0 !important;
  border-radius: 0 !important;
  -webkit-appearance: none;
  appearance: none;
}
.input-line :deep(.uni-input-placeholder),
.input-line :deep(.input-placeholder) {
  font-size: 16px !important;
  line-height: 52px !important;
}
.input-line > button {
  flex: none;
  height: 52px;
  display: flex;
  align-items: center;
  font-size: 15px;
}
.input-line .design-icon { width: 20px; height: 20px; }
.screen .reset {
  display: block;
  text-align: right;
  width: 100%;
  margin-top: 18px;
  min-height: 32px;
  font-size: 15px;
  padding-right: 4px;
}
.field-note { margin-top: 18px; font-size: 14px !important; }
.screen .submit {
  margin-top: 28px;
  min-height: 54px;
  font-size: 18px !important;
  border-radius: 16px;
}
.field-note + .submit { margin-top: 28px; }
.login-links {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 14px;
  margin-top: 22px;
  color: var(--blue);
  font-size: 16px;
}
.screen .change-login { display: block; margin: 24px auto; font-size: 15px; }
.other-login { text-align: center; margin-top: 36px; display: grid; justify-items: center; gap: 14px; }
.other-login .muted { font-size: 13px !important; }
.other-login .icon-tile { border-radius: 50%; width: 56px; height: 56px; background: #f0f5fc; }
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
.fields { margin-top: 32px; gap: 22px; }
.input-line :deep(.uni-input-placeholder) { letter-spacing: normal; }
.auth-3 .reset { margin-top: 16px; }
.auth-3 .submit { margin-top: 24px; }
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
</style>
