<script setup lang="ts">
import { screenUrl } from '../screen-data'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { computed, ref, watchEffect, type Directive } from 'vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import { icons } from '../theme/icons'
import zh from '../locales/zh-CN.json'
import en from '../locales/en-US.json'
import { palette, sharedStyles, type Theme } from '../theme/tokens'
import { socialConfigured, currentAccount, loadConversations, loadGroups, loadConversationPins, socialErrorText } from '../services/social-client'
import { startIncomingCallWatcher } from '../services/incoming-calls'

// uni-input renders its editable input inside a wrapper on H5.
const setSearchLabel = (element: HTMLElement, { value }: { value: string }) => {
  element.querySelector('input')?.setAttribute('aria-label', value)
}
const vSearchLabel: Directive<HTMLElement, string> = { mounted: setSearchLabel, updated: setSearchLabel }

const loading = ref(false)
const loadError = ref('')
const shortcuts = [
  { label: 'newChat', icon: 'smile' },
  { label: 'groups', icon: 'group' },
  { label: 'contacts', icon: 'user' },
  { label: 'scan', icon: 'qr' },
] as const

const tabs = [
  { label: 'chats', icon: 'chat' },
  { label: 'addressBook', icon: 'user' },
  { label: 'discover', icon: 'discover' },
  { label: 'calls', icon: 'phone' },
  { label: 'me', icon: 'user' },
] as const

const fixtures = [
  { id: 'product', initial: '产', icon: 'users', color: '#68A9ED', unread: 12, pinned: true, muted: true },
  { id: 'notice', initial: 'G', icon: 'notice', color: '#FDBA45', unread: 3, pinned: true, verified: true },
  { id: 'ting', initial: '张', icon: 'user', color: '#E79B9D', unread: 0, read: true },
  { id: 'project', initial: '项', icon: 'users', color: '#56AE9E', unread: 0 },
  { id: 'hao', initial: '王', icon: 'user', color: '#7199CC', unread: 0, read: true },
  { id: 'global', initial: '海', icon: 'users', color: '#3F8CF6', unread: 0 },
] as const

interface RealRoom {
  id: string; target: string; group: boolean;
  initial: string; title: string; preview: string; time: string;
  unread: number; color: string; updatedAt: number; pinnedAt: number
}
const loggedIn = ref(!!currentAccount())
const realRooms = ref<RealRoom[]>([])
let homeEpoch=0
let roomsOwner=''
const realQuery = computed(() => realRooms.value.filter(item =>
  (!pinnedOnly.value || item.pinnedAt>0) && (item.title + item.preview).toLowerCase().includes(query.value.trim().toLowerCase())))
const totalUnread = computed(() => socialConfigured
  ? realRooms.value.reduce((sum, row) => sum + row.unread, 0)
  : fixtures.reduce((sum, row) => sum + row.unread, 0))
async function refreshHome() {
  const epoch=++homeEpoch, owner=currentAccount()
  loggedIn.value = !!owner
  if(roomsOwner!==owner){realRooms.value=[];roomsOwner=owner}
  if (!socialConfigured || !loggedIn.value) { realRooms.value = []; return }
  loading.value = true
  loadError.value = ''
  try {
    const account=currentAccount()
    const [direct, groups, pins] = await Promise.all([loadConversations(), loadGroups(), loadConversationPins()])
    if(!account || currentAccount()!==account || epoch!==homeEpoch)return
    const pinTime=(kind:'dm'|'group',target:string)=>pins.find(p=>p.kind===kind&&p.target===target)?.pinned_at_ms||0
    const rooms:RealRoom[] = [
      ...direct.map(row => ({
        id: 'u:' + row.peer, target: row.peer, group: false,
        initial: row.peer[0], title: row.peer, preview: row.last_message.recalled_at_ms ? '消息已撤回' : row.last_message.body,
        time: new Date(row.last_message.created_at_ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        unread: row.unread_count, color: '#487b68', updatedAt: row.last_message.created_at_ms, pinnedAt:pinTime('dm',row.peer),
      })),
      ...groups.map(row => ({
        id: 'g:' + row.id, target: row.id, group: true,
        initial: row.name[0], title: row.name,
        preview: '群主：' + row.owner,
        time: '', unread: row.unread_count, color: '#275b4d', updatedAt: 0, pinnedAt:pinTime('group',row.id),
      })),
    ]
    for(const pin of pins){
      if(pin.kind==='dm'&&pin.pinned_at_ms&&!rooms.some(r=>!r.group&&r.target===pin.target)){
        rooms.push({id:'u:'+pin.target,target:pin.target,group:false,initial:pin.target[0],title:pin.target,preview:'置顶会话',time:'',unread:0,color:'#487b68',updatedAt:0,pinnedAt:pin.pinned_at_ms})
      }
    }
    realRooms.value=rooms.sort((a,b)=>b.pinnedAt-a.pinnedAt||b.updatedAt-a.updatedAt||a.id.localeCompare(b.id))
  } catch (error) { loadError.value = socialErrorText(error); uni.showToast({ title: loadError.value, icon: 'none' }) }
  finally { loading.value = false }
}
function openRealRoom(room: RealRoom) {
  if (room.group && !/^[a-f0-9]{32}$/.test(room.target)) {
    uni.showToast({ title: '群组无效，请刷新群组列表', icon: 'none' })
    return
  }
  uni.navigateTo({
    url: (room.group ? '/pages/chat-single-baseline?group=' : '/pages/chat-single?contact=') + encodeURIComponent(room.target),
  })
}
onShow(() => {
  void refreshHome()
  if (socialConfigured && currentAccount()) startIncomingCallWatcher()
})
const storedTheme = uni.getStorageSync('globalchat.theme')
const storedLocale = uni.getStorageSync('globalchat.locale')
const theme = ref<Theme>(storedTheme === 'dark' ? 'dark' : 'light')
const locale = ref(storedLocale === 'en-US' ? 'en-US' : 'zh-CN')
const copy = computed(() => locale.value === 'zh-CN' ? zh : en)
const colors = computed(() => theme.value === 'light'
  ? { ...palette.light, toolbar: '#fdfdfa', nav: '#fdfdfa', surface: '#ffffff', tile: '#f0f2ed', heading: '#20352f', muted: '#586a61', line: '#dce2da', blue: '#275b4d', success: '#275b4d', danger: '#b94b40' }
  : palette.dark)
const screenStyles = computed(() => ({
  ...sharedStyles,
  ...Object.fromEntries(Object.entries(colors.value).map(([key, value]) => [`--${key}`, value])),
}))

const tab = ref<(typeof tabs)[number]['label']>('chats')
onLoad(options => {
  const target = tabs[Number(options?.tab)]
  if (target?.label === 'addressBook') uni.redirectTo({ url: '/pages/chat-contacts?mode=list' })
  else if (target?.label === 'discover') uni.redirectTo({ url: '/pages/moments' })
  else if (target && target.label !== 'chats') uni.redirectTo({ url: screenUrl({ calls: 45, me: 53 }[target.label]) })
})
const searchOpen = ref(false)
const query = ref('')
const pinnedOnly = ref(false)
const menuOpen = ref(false)
const conversations = computed(() => {
  const term = query.value.trim().toLowerCase()
  const entries = fixtures.map((fixture, index) => ({ ...fixture, ...copy.value.conversations[index] }))
  return entries
    .filter((chat) => (!pinnedOnly.value || 'pinned' in chat)
      && `${chat.title} ${chat.preview}`.toLowerCase().includes(term))
})

watchEffect(() => {
  // #ifdef H5
  document.documentElement.lang = locale.value
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.value.toolbar)
  // #endif
  // #ifdef APP-PLUS
  uni.setNavigationBarColor({
    frontColor: theme.value === 'dark' ? '#ffffff' : '#000000',
    backgroundColor: colors.value.toolbar,
  })
  // #endif
})

function openAuthLogin() { uni.navigateTo({ url: '/pages/account-access?screen=3' }) }
function closeSearch() {
  searchOpen.value = false
  query.value = ''
}

function selectTab(label: typeof tab.value) {
  if (label === 'addressBook') {
    uni.navigateTo({ url: '/pages/chat-contacts?mode=list' })
    return
  }
  if (label === 'discover') {
    uni.navigateTo({ url: '/pages/moments' })
    return
  }
  if (label !== 'chats') {
    uni.navigateTo({ url: screenUrl({ calls: 45, me: 53 }[label]) })
    return
  }
  tab.value = label
  closeSearch()
}

function openSearch() {
  uni.navigateTo({ url: '/pages/chat-directory?mode=search' })
}

function openPinned() {
  if(socialConfigured){pinnedOnly.value=!pinnedOnly.value;return}
  uni.navigateTo({ url: '/pages/chat-directory?mode=pinned' })
}

function toggleTheme() {
  theme.value = theme.value === 'light' ? 'dark' : 'light'
  uni.setStorageSync('globalchat.theme', theme.value)
}

function toggleLanguage() {
  locale.value = locale.value === 'zh-CN' ? 'en-US' : 'zh-CN'
  uni.setStorageSync('globalchat.locale', locale.value)
}

function openShortcut(key: (typeof shortcuts)[number]['label']) {
  menuOpen.value = false
  if (key === 'contacts' || key === 'newChat') {
    uni.navigateTo({ url: '/pages/chat-contacts?mode=' + (key === 'contacts' ? 'list' : 'add') })
    return
  }
  if (key === 'groups') {
    uni.navigateTo({ url: '/pages/chat-groups?mode=list' })
    return
  }
  if (key === 'scan') {
    uni.navigateTo({ url: screenUrl(41) })
    return
  }
  showMock(copy.value[key])
}

function showMock(label: string) {
  menuOpen.value = false
  uni.showModal({ title: label, content: copy.value.toast, confirmText: copy.value.confirm, showCancel: false })
}

function openConversation(id: string, title: string) {
  if (id === 'notice') {
    uni.navigateTo({ url: screenUrl(65) })
    return
  }
  if (id === 'ting') {
    uni.navigateTo({ url: '/pages/chat-single' })
    return
  }
  if (id === 'product' || id === 'project' || id === 'global') {
    uni.navigateTo({ url: '/pages/chat-single?group=' + id })
    return
  }
  showMock(title)
}

function unreadLabel(count: number) {
  return copy.value.unread.replace('{count}', String(count))
}

function chatLabel(chat: (typeof conversations.value)[number]) {
  return [
    chat.title, chat.preview, chat.time,
    chat.unread && unreadLabel(chat.unread),
    'muted' in chat && copy.value.muted,
    'verified' in chat && copy.value.verified,
    'read' in chat && copy.value.read,
  ].filter(Boolean).join(', ')
}
</script>

<template>
  <view class="chat-home" :class="{ dark: theme === 'dark' }" :style="screenStyles" :aria-label="copy.home">
    <PhoneStatus />
    <view class="toolbar">
      <view class="brand">
        <text class="brand-title">{{ copy.chats }}</text><text v-if="totalUnread" class="brand-count">({{ totalUnread }})</text>
      </view>
      <view class="toolbar-actions">
        <button role="button" class="tool-button search-button" :aria-label="copy.search" @click="openSearch">
          <DesignIcon name="search" :color="colors.heading" />
        </button>
        <button role="button" class="tool-button more-button" :aria-label="copy.more" :aria-expanded="menuOpen" @click="menuOpen = true">
          <DesignIcon name="plus" :color="colors.heading" />
        </button>
      </view>
    </view>

    <template v-if="tab === 'chats'">
      <view v-if="searchOpen" class="search-panel" v-search-label="copy.searchLabel">
        <DesignIcon name="search" :color="colors.muted" />
        <input v-model="query" class="search-field" :focus="true" :placeholder="copy.searchPlaceholder" :aria-label="copy.searchLabel" confirm-type="search" @keydown.esc="closeSearch">
        <button role="button" class="inline-button" @click="closeSearch">{{ copy.cancel }}</button>
      </view>
      <scroll-view class="chat-list" scroll-y :show-scrollbar="false" :aria-label="copy.list">
        <template v-if="socialConfigured">
          <view v-if="!loggedIn" class="empty">
            <text>请先登录真实账号，查看服务端会话</text>
            <button class="inline-button" @click="openAuthLogin()">立即登录</button>
          </view>
          <view v-if="loggedIn && loading" class="empty" role="status">{{ locale === 'zh-CN' ? '正在加载消息…' : 'Loading messages…' }}</view>
          <view v-if="loggedIn && loadError" class="empty" role="alert"><text>{{ loadError }}</text><button class="inline-button" @click="refreshHome">{{ locale === 'zh-CN' ? '重试' : 'Retry' }}</button></view>
          <view v-if="pinnedOnly && loggedIn" class="gc-pin-filter"><text>仅显示置顶会话</text><button id="gc-pin-show-all" @click="pinnedOnly=false">显示全部</button></view>
          <button v-for="room in realQuery" :key="room.id" :id="'gc-room-'+room.id.replace(':','-')" role="button" class="chat-row" :class="{ 'gc-room-pinned': room.pinnedAt>0 }"
            :aria-label="room.title + ' ' + room.preview" @click="openRealRoom(room)">
            <view class="avatar-wrap"><ChatAvatar :label="room.initial" :color="room.color" :size="48" /><text v-if="room.unread" class="unread">{{ room.unread > 99 ? '99+' : room.unread }}</text></view>
            <view class="chat-summary"><view class="title-line"><text class="chat-title">{{ room.title }}</text><text v-if="room.pinnedAt" class="gc-pin-label" :id="'gc-pin-label-'+room.id.replace(':','-')">置顶</text></view><text class="chat-preview">{{ room.preview }}</text></view>
            <view class="chat-meta"><text class="time">{{ room.time }}</text>

            </view>
          </button>
          <view v-if="loggedIn && !loading && !loadError && !realQuery.length" class="empty forest-empty"><view class="empty-symbol"><DesignIcon name="chat" :color="colors.blue" /></view><text class="empty-heading">{{ locale === 'zh-CN' ? '暂无消息' : 'No messages yet' }}</text><text>{{ locale === 'zh-CN' ? '添加好友，开启新的聊天' : 'Add a friend to start chatting' }}</text><button class="empty-primary" @click="openShortcut('newChat')">{{ copy.newChat }}</button><button class="inline-button" @click="openShortcut('groups')">{{ copy.groups }}</button></view>
        </template>
        <template v-else>
        <button role="button" v-for="chat in conversations" :key="chat.id" class="chat-row" :class="{ pinned: 'pinned' in chat }" :aria-label="chatLabel(chat)" @click="openConversation(chat.id, chat.title)">
          <svg class="row-divider" aria-hidden="true"><line x1="0" x2="100%" y1="1" y2="1" :stroke="colors.line" /></svg>
          <view class="avatar-wrap">
            <view v-if="'verified' in chat" class="official-avatar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10 16 5v14L4 14v-4Zm3 5 2 6h3l-2-5m10-8 2-2m-2 6h3m-3 4 2 2" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/></svg></view>
            <view v-else-if="chat.icon === 'users'" class="group-avatar" aria-hidden="true"><text v-for="(initial, i) in (chat.id === 'product' ? ['李','陈','周','林'] : chat.id === 'project' ? ['王','刘','赵','徐'] : ['E','J','M','A'])" :key="i">{{ initial }}</text></view>
            <image v-else-if="chat.id === 'ting'" class="photo-avatar" src="/static/single/avatar.jpg" mode="aspectFill" />
            <ChatAvatar v-else :label="chat.initial" :color="chat.color" :size="48" />
            <text v-if="chat.unread && 'muted' in chat" class="unread muted-dot" aria-hidden="true"></text>
            <text v-else-if="chat.unread" class="unread">{{ chat.unread }}</text>
          </view>
          <view class="chat-summary">
            <view class="title-line">
              <text class="chat-title">{{ chat.title }}</text><DesignIcon v-if="'verified' in chat" class="verified-icon" name="verified" :color="colors.blue" />
            </view>
            <text class="chat-preview">{{ 'muted' in chat && chat.unread ? '[' + chat.unread + (locale === 'zh-CN' ? '条] ' : '] ') : '' }}{{ chat.preview }}</text>
          </view>
          <view class="chat-meta">
            <text class="time">{{ chat.time }}</text>
            <svg v-if="'muted' in chat" class="meta-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9a7 7 0 0 1 12-5c2 2 2 5 2 7l2 6h-4M9 21h6M3 3l18 18M4 12l-2 5h11" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
            <text v-else-if="'read' in chat" class="read" aria-hidden="true">✓✓</text>
          </view>
        </button>
        <view v-if="!conversations.length" class="empty" role="status">{{ copy.empty }}</view>
        </template>
      </scroll-view>
    </template>

    <view v-else class="placeholder">
      <DesignIcon :name="tabs.find(item => item.label === tab)?.icon ?? 'chat'" :color="colors.blue" />
      <text class="placeholder-title">{{ copy[tab] }}</text>
      <text>{{ copy.planned }}</text>
      <view class="placeholder-actions">
        <button role="button" class="inline-button" @click="toggleTheme">{{ copy.theme }}</button>
        <button role="button" class="inline-button" :aria-label="copy.language" @click="toggleLanguage">中 / EN</button>
      </view>
    </view>

    <view class="bottom-nav" role="navigation" :aria-label="copy.navigation">
      <button role="button" v-for="item in tabs" :key="item.label" class="nav-tab" :class="{ active: tab === item.label }"
        :aria-current="tab === item.label ? 'page' : undefined"
        :aria-label="item.label === 'chats' ? `${copy.chats}, ${unreadLabel(totalUnread)}` : copy[item.label]"
        @click="selectTab(item.label)">
        <view class="tab-icon">
          <DesignIcon :name="item.icon" :color="tab === item.label ? colors.blue : colors.muted" />
          <text v-if="item.label === 'chats' && totalUnread" class="nav-unread">{{ totalUnread > 99 ? '99+' : totalUnread }}</text>
        </view>
        <text class="tab-label">{{ copy[item.label] }}</text>
      </button>
    </view>
    <PhoneStatus bottom />

    <view v-if="menuOpen" class="sheet-backdrop" @click.self="menuOpen = false" @keydown.esc="menuOpen = false">
      <view class="sheet" role="dialog" aria-modal="true" :aria-label="copy.sheetTitle">
        <text class="sheet-title">{{ copy.sheetTitle }}</text>
        <button role="button" v-for="item in shortcuts" :key="item.label" @click="openShortcut(item.label)">{{ copy[item.label] }}</button>
        <button role="button" @click="menuOpen = false; openPinned()">{{ copy.pinned }}</button>
        <button role="button" @click="toggleTheme">
          <DesignIcon name="moon" :color="colors.blue" />{{ copy.theme }}
        </button>
        <button role="button" :aria-label="copy.language" @click="toggleLanguage">中 / EN</button>
        <button role="button" class="inline-button" @click="menuOpen = false">{{ copy.cancel }}</button>
      </view>
    </view>
  </view>
</template>

<style src="./chat-home.scss" lang="scss">
.gc-room-pinned{background:var(--tile,#eef4ff)}
.gc-pin-label{font-size:11px;color:var(--blue,#2563eb);margin-left:6px;flex-shrink:0}
.gc-pin-filter{display:flex;align-items:center;justify-content:space-between;padding:6px 12px;font-size:12px}
.gc-pin-filter button{font-size:12px;margin:0}
</style>
<style scoped>
.forest-empty {display:flex;flex-direction:column;align-items:center;gap:12px;}
.empty-symbol {width:52px;height:52px;border-radius:26px;background:var(--tile);display:grid;place-items:center;}
.empty-heading {font-size:18px;line-height:26px;font-weight:600;color:var(--heading);}
.chat-home .empty-primary {min-height:44px;width:100%;max-width:240px;justify-content:center;background:var(--blue);color:white;border-radius:12px;font-size:14px;}
</style>
