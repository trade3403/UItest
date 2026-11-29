<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import PhoneStatus from '../components/PhoneStatus.vue'
import { createdGroupKey, findGroup, groups, readCreatedGroups, type DemoGroup } from '../group-data'
import type { IconName } from '../theme/icons'
import {
  socialConfigured, currentAccount, socialErrorText, loadGroups, createLiveGroup,
  loadGroupMembers, loadJoinRequests, reviewJoinRequest, applyToGroup,
  loadInvitations, reviewGroupInvitation, inviteGroupMember,
  type GroupSummary, type GroupJoinRequest, type GroupOutgoingRequest, type GroupInvitation,
} from '../services/social-client'

const titles = { list:'我的群组', settings:'群资料', members:'群成员', create:'创建群聊', notice:'群公告', invite:'邀请加入群聊', manage:'群治理设置', join:'申请加入群聊', approvals:'入群申请审核', invitations:'收到的群邀请' }
type Mode = keyof typeof titles
const mode = ref<Mode>('list')
const group = ref(groups[0])
const created = ref<DemoGroup[]>([])
const query = ref('')
const showSearch = ref(false)
const onlyOnline = ref(false)
const name = ref('')
const description = ref('')
const picture = ref('')
const pickingAvatar = ref(false)
const editing = ref(false)
const notice = ref('各位同事，本周将进行 v3.2 版本验证。请在周三前完成测试反馈，设计文件统一提交到项目共享盘。')
const chosen = ref(['张婷','Emily'])
const members = [['李明','群主 · 在线','#599ddd'],['张婷','管理员 · 在线','#65b09b'],['王浩','成员 · 2 小时前','#efa893'],['Emily','成员 · 昨天','#8c97c8'],['王磊','成员 · 在线','#599ddd']]
const friends = [['张婷','产品设计师'],['王浩','项目组员'],['Emily','海外市场'],['刘可','视觉设计']]
const options: { title:string; note:string; icon:IconName; target?:Mode }[] = [
  {title:'群聊名称',note:'',icon:'group',target:'members'},
  {title:'群聊二维码',note:'邀请好友加入群聊',icon:'qr',target:'invite'},
  {title:'群公告',note:'11 月 23 日版本更新说明',icon:'bell',target:'notice'},
  {title:'聊天文件',note:'图片、文件与链接',icon:'bookmark'},
  {title:'消息免打扰',note:'开启后仅显示未读角标',icon:'bell'},
]
const policies: {title:string; note:string; icon:IconName}[] = [
  {title:'群成员管理',note:'成员邀请、移除与角色',icon:'group'},
  {title:'群消息免打扰',note:'静音通知与提醒',icon:'bell'},
  {title:'仅管理员发言',note:'成员发送权限',icon:'user'},
  {title:'邀请审核',note:'成员邀请需审批',icon:'verified'},
]
const flags = ref([true,true,true,true])
const muted = ref(false)
const groupRows = computed(() => {
  const source: DemoGroup[] = socialConfigured
    ? liveGroups.value.map(item => ({
        id: item.id, name: item.name, count: 0,
        note: '群主：' + item.owner + (item.unread_count ? ' · ' + item.unread_count + ' 条未读' : ''),
        color: '#589cdd',
      }))
    : [...created.value, ...groups]
  return source.filter(item => item.name.includes(query.value.trim()))
})
const memberRows = computed(() => (socialConfigured
  ? liveMembers.value.map(item => [item.username, item.role === 'owner' ? '群主' : '成员', '#589cdd'])
  : members
).filter(([member,note]) => member.toLowerCase().includes(query.value.trim().toLowerCase()) && (!onlyOnline.value || note.includes('在线'))))
const blue = '#247dfa'
const live = ref(!!currentAccount())
const busy = ref(false)
const liveGroups = ref<GroupSummary[]>([])
const liveMembers = ref<{ username: string; role: string }[]>([])
const joinIncoming = ref<GroupJoinRequest[]>([])
const joinOutgoing = ref<GroupOutgoingRequest[]>([])
const invitationRows = ref<GroupInvitation[]>([])
const requestedGroupId = ref('')
const inviteUsername = ref('')
async function refreshGroupData() {
  live.value = !!currentAccount()
  if (!socialConfigured || !live.value) return
  try {
    const [items, requests, invitations] = await Promise.all([loadGroups(), loadJoinRequests(), loadInvitations()])
    liveGroups.value = items
    joinIncoming.value = requests.incoming
    joinOutgoing.value = requests.outgoing
    invitationRows.value = invitations
    const match = items.find(item => item.id === group.value.id)
    if (match) group.value = { id: match.id, name: match.name, note: '群主：' + match.owner, count: liveMembers.value.length, color: '#589cdd' }
    if (mode.value === 'members' && /^[a-f0-9]{32}$/.test(group.value.id)) {
      liveMembers.value = await loadGroupMembers(group.value.id)
    }
  } catch (error) { toast(socialErrorText(error)) }
}
async function requestMembership() {
  if (!live.value) return toast('请先登录真实账号')
  if (busy.value) return
  busy.value = true
  try {
    await applyToGroup(requestedGroupId.value.trim())
    toast('入群申请已提交，等待群主审核')
    await refreshGroupData()
  } catch (error) { toast(socialErrorText(error)) }
  finally { busy.value = false }
}
async function reviewJoin(item: GroupJoinRequest, decision: 'accept' | 'reject') {
  if (busy.value) return
  busy.value = true
  try {
    await reviewJoinRequest(item.id, decision)
    toast(decision === 'accept' ? '已同意入群' : '已拒绝申请')
    await refreshGroupData()
  } catch (error) { toast(socialErrorText(error)) }
  finally { busy.value = false }
}
async function reviewInvitation(item: GroupInvitation, accept: boolean) {
  if (busy.value) return
  busy.value = true
  try {
    await reviewGroupInvitation(item.id, accept)
    toast(accept ? '已加入群聊' : '已拒绝群邀请')
    await refreshGroupData()
  } catch (error) { toast(socialErrorText(error)) }
  finally { busy.value = false }
}
async function sendRealInvitation() {
  if (!live.value) return toast('请先登录真实账号')
  if (busy.value) return
  busy.value = true
  try {
    await inviteGroupMember(group.value.id, inviteUsername.value.trim())
    toast('邀请已发送')
    inviteUsername.value = ''
  } catch (error) { toast(socialErrorText(error)) }
  finally { busy.value = false }
}
onLoad(options => {
  if (options?.mode && Object.hasOwn(titles,options.mode)) mode.value = options.mode as Mode
  group.value = findGroup(options?.group)
  if (options?.group && /^[a-f0-9]{32}$/.test(options.group)) {
    group.value = { id: options.group, name: '群聊', count: 0, note: '真实群组', color: '#589cdd' }
  }
})
onShow(() => {
  void refreshGroupData()
  created.value = readCreatedGroups()
  flags.value = uni.getStorageSync('globalchat.demo.group-policies.' + group.value.id) || [true,true,true,true]
  muted.value = !!uni.getStorageSync('globalchat.demo.group-mute.' + group.value.id)
  notice.value = uni.getStorageSync('globalchat.demo.group-notice.' + group.value.id) || notice.value
})
function navigate(url: string) { uni.navigateTo({url}) }
function go(target: Mode) { navigate('/pages/chat-groups?mode='+target+'&group='+group.value.id) }
function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({url:'/pages/chat-home'})
}
function toast(title: string) { uni.showToast({title,icon:'none'}) }
function more() {
  const actions = ['群成员','邀请加入群聊','群治理设置','申请加入群聊','入群审批','收到的群邀请']
  const targets = ['members','invite','manage','join','approvals','invitations'] as const
  uni.showActionSheet({itemList:actions,success:({tapIndex})=>go(targets[tapIndex])})
}
function activate(item: typeof options[number]) {
  if (item.target) go(item.target)
  else if (item.title === '聊天文件') navigate('/pages/chat-tools?mode=media')
  else {
    muted.value = !muted.value
    uni.setStorageSync('globalchat.demo.group-mute.' + group.value.id,muted.value)
  }
}
function toggleFriend(friend: string) {
  chosen.value = chosen.value.includes(friend) ? chosen.value.filter(item=>item!==friend) : [...chosen.value,friend]
}
function setPolicy(index: number) {
  if (socialConfigured) return toast('群治理接口待服务器升级，尚未生效')
  flags.value[index] = !flags.value[index]
  uni.setStorageSync('globalchat.demo.group-policies.' + group.value.id,flags.value)
}
function pickAvatar() {
  pickingAvatar.value = true
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    fail: () => { pickingAvatar.value = false },
    success: result => {
      const path = result.tempFilePaths[0]
      // #ifdef H5
      fetch(path).then(response => response.blob()).then(file => {
        if (file.size > 512 * 1024) throw new Error('Avatar is too large')
        const reader = new FileReader()
        reader.onload = () => { picture.value = String(reader.result); pickingAvatar.value = false }
        reader.onerror = () => { pickingAvatar.value = false; toast('无法读取头像') }
        reader.readAsDataURL(file)
      }).catch(() => { pickingAvatar.value = false; toast('请选择小于 512 KB 的头像') })
      // #endif
      // #ifdef APP-PLUS
      uni.saveFile({
        tempFilePath: path,
        success: saved => { picture.value = saved.savedFilePath },
        fail: () => toast('无法保存头像'),
        complete: () => { pickingAvatar.value = false },
      })
      // #endif
    },
  })
}
async function create() {
  const groupName = name.value.trim()
  if (!groupName) return toast('请填写群名称')
  if (socialConfigured) {
    if (!live.value) return toast('请先登录真实账号')
    if (busy.value) return
    busy.value = true
    try {
      await createLiveGroup(groupName)
      toast('群聊创建成功')
      await refreshGroupData()
      back()
    } catch (error) { toast(socialErrorText(error)) }
    finally { busy.value = false }
    return
  }
  return toast('未配置真实 Rust 服务端，无法创建群聊')
}
function editNotice() {
  if (socialConfigured) return toast('群公告接口尚未接入，无法保存')
  if (editing.value) {
    if (!notice.value.trim()) return toast('请填写群公告')
    uni.setStorageSync('globalchat.demo.group-notice.' + group.value.id,notice.value)
  }
  editing.value = !editing.value
}
</script>

<template>
  <view class="groups">
    <PhoneStatus />
    <view class="group-header"><button aria-label="返回" @click="back"><DesignIcon class="back" name="chevron" color="#243955" /></button><text>{{ titles[mode] }}</text>
      <button v-if="mode === 'list' || mode === 'members'" class="search-action" aria-label="搜索群组或成员" @click="showSearch = !showSearch"><DesignIcon name="search" color="#243955" /></button>
      <button class="more" aria-label="群组操作" @click="more"><DesignIcon name="more" color="#243955" /></button>
    </view>
    <scroll-view class="group-body" scroll-y :class="'group-' + mode">
      <template v-if="mode === 'list'">
        <view class="search-field"><DesignIcon name="search" color="#8a9bb2"/><input v-model="query" :focus="showSearch" placeholder="搜索群聊名称或成员" placeholder-style="color:#8a9bb2" /></view>
        <view v-if="socialConfigured && !live" class="group-section"><view><text class="hint">请先登录真实账号使用群组功能</text></view><button @click="navigate('/pages/account-access?screen=3')">前往登录</button></view><view class="group-section"><view><text class="title">我加入的群组</text><text class="hint">共 {{ socialConfigured ? groupRows.length : 12 + created.length }} 个群聊</text></view><button @click="go('create')">新建群聊</button></view>
        <view v-if="socialConfigured" class="group-section">
          <button @click="go('join')">按群 ID 申请加入</button>
          <button @click="go('approvals')">入群审核 ({{ joinIncoming.length }})</button>
          <button @click="go('invitations')">收到的邀请 ({{ invitationRows.length }})</button>
        </view>
        <button v-for="item in groupRows" :key="item.id" class="group-row" @click="navigate('/pages/chat-single?group='+item.id)"><image v-if="item.avatar" class="group-avatar-image" :src="item.avatar" mode="aspectFill" /><ChatAvatar v-else :label="item.name[0]" :color="item.color" :size="42" /><view class="row-content"><text class="title">{{ item.name }}</text><text class="hint">{{ socialConfigured ? item.note : item.count + ' 位成员 · ' + item.note }}</text></view><DesignIcon name="chevron" color="#8a9bb2"/></button>
      </template>

      <template v-else-if="mode === 'settings' || mode === 'manage'">
        <view class="group-section"><view><text class="title">偏好与安全控制</text><text class="hint">开关与参数均为设计预览</text></view></view>
        <template v-if="mode === 'settings'">
          <button v-for="item in options" :key="item.title" class="group-row" @click="activate(item)"><view class="tile"><DesignIcon :name="item.icon" :color="blue" /></view><view class="row-content"><text class="title">{{ item.title }}</text><text class="hint">{{ item.title === '群聊名称' ? group.name : item.title === '消息免打扰' && muted ? '已开启' : item.note }}</text></view><DesignIcon name="chevron" color="#8a9bb2" /></button>
        </template>
        <template v-else>
          <view v-for="(item,i) in policies" :key="item.title" class="group-row"><view class="tile"><DesignIcon :name="item.icon" :color="blue" /></view><view class="row-content"><text class="title">{{ item.title }}</text><text class="hint">{{ item.note }}</text></view><switch :aria-label="item.title" :disabled="socialConfigured" :checked="socialConfigured ? false : flags[i]" :color="blue" @change="setPolicy(i)" /></view>
          <button class="group-row" @click="go('invite')"><view class="tile"><DesignIcon name="qr" :color="blue" /></view><view class="row-content"><text class="title">群二维码</text><text class="hint">有效期与分享设置</text></view><DesignIcon name="chevron" color="#8a9bb2" /></button>
        </template>
      </template>

      <template v-else-if="mode === 'members'">
        <view v-if="showSearch" class="search-field"><DesignIcon name="search" color="#8a9bb2"/><input v-model="query" placeholder="搜索成员" /></view>
        <view class="group-section"><view><text class="title">最近</text><text class="hint">{{ socialConfigured ? '服务端实际群成员' : '本地模拟列表' }}</text></view><button @click="onlyOnline = !onlyOnline">{{ onlyOnline ? '显示全部' : '筛选' }}</button></view>
        <button v-for="[member,note,color] in memberRows" :key="member" class="group-row" @click="toast(member+' · '+note)"><ChatAvatar :label="member[0]" :color="color" :size="42" /><view class="row-content"><text class="title">{{ member }}</text><text class="hint">{{ note }}</text></view><DesignIcon name="chevron" color="#8a9bb2" /></button>
      </template>

      <template v-else-if="mode === 'create'">
        <view class="group-section"><view><text class="title">详细资料</text><text class="hint">{{ socialConfigured ? '创建真实群聊' : '请先配置服务端' }}</text></view></view>
        <view class="fields"><label><text>群名称</text><input v-model="name" placeholder="例如：产品讨论组" maxlength="30" /></label><label><text>群简介</text><input v-model="description" placeholder="简单介绍群的用途" maxlength="80" /></label><view><text>群头像</text><button class="avatar-choice" :disabled="pickingAvatar" @click="pickAvatar"><image v-if="picture" :src="picture" mode="aspectFill"/><text>{{ picture ? '更换头像' : '点击选择头像' }}</text></button></view></view>
        <button class="primary save" :disabled="pickingAvatar || busy" @click="create">创建群聊</button>
      </template>

      <template v-else-if="mode === 'join'">
        <view class="group-section"><view><text class="title">按群 ID 申请加入</text><text class="hint">群 ID 为 32 位小写十六进制字符</text></view></view>
        <view class="fields"><label><text>群 ID</text><input v-model="requestedGroupId" maxlength="32" placeholder="输入群主提供的群 ID" /></label></view>
        <button class="primary save" :disabled="busy || !live" @click="requestMembership">提交入群申请</button>
        <view class="group-section"><text class="title">我的入群申请</text></view>
        <view v-for="item in joinOutgoing" :key="item.id" class="group-row">
          <view class="row-content"><text class="title">{{ item.group_name }}</text><text class="hint">{{ item.group_id }}</text></view>
          <text>{{ item.state === 'pending' ? '待审批' : item.state === 'accepted' ? '已同意' : '已拒绝' }}</text>
        </view>
      </template>

      <template v-else-if="mode === 'approvals'">
        <view class="group-section"><view><text class="title">待处理入群申请</text><text class="hint">仅群主可查看和审批自己群的申请</text></view></view>
        <view v-for="item in joinIncoming" :key="item.id" class="group-row">
          <ChatAvatar :label="item.username[0]" color="#589cdd" :size="42" />
          <view class="row-content"><text class="title">{{ item.username }}</text><text class="hint">{{ item.group_name }}</text></view>
          <button class="review-button" :disabled="busy" @click="reviewJoin(item,'accept')">同意</button>
          <button class="review-button secondary" :disabled="busy" @click="reviewJoin(item,'reject')">拒绝</button>
        </view>
        <text v-if="!joinIncoming.length" class="hint">暂无待审核申请</text>
      </template>

      <template v-else-if="mode === 'invitations'">
        <view class="group-section"><view><text class="title">群聊邀请</text><text class="hint">收到的真实群主邀请</text></view></view>
        <view v-for="item in invitationRows" :key="item.id" class="group-row">
          <ChatAvatar :label="item.group_name[0]" color="#65b09b" :size="42" />
          <view class="row-content"><text class="title">{{ item.group_name }}</text><text class="hint">群主：{{ item.owner }}</text></view>
          <button class="review-button" :disabled="busy" @click="reviewInvitation(item,true)">加入</button>
          <button class="review-button secondary" :disabled="busy" @click="reviewInvitation(item,false)">拒绝</button>
        </view>
        <text v-if="!invitationRows.length" class="hint">暂无群邀请</text>
      </template>

      <template v-else-if="mode === 'notice'">
        <view v-if="socialConfigured" class="notice"><text class="notice-title">群公告</text><text class="hint">群公告接口待确认，暂不显示示例内容。</text></view><view v-else class="notice"><text class="notice-chip">群主公告</text><text class="notice-title">本周版本发布安排</text><text class="hint">李明 · 11 月 23 日 09:30</text><textarea v-if="editing" v-model="notice" maxlength="500" /><text v-else class="notice-copy">{{ notice }}</text></view>
        <view v-if="!socialConfigured" class="notice-status"><DesignIcon name="bell" :color="blue"/><view><text class="title">此公告已同步至群聊</text><text class="hint">{{ group.count }} 名成员可以查看</text></view></view>
      </template>

      <template v-else>
        <template v-if="socialConfigured">
          <view class="group-section"><view><text class="title">邀请真实账号加入群聊</text><text class="hint">仅群主可以发起邀请，对方需要接受邀请</text></view></view>
          <view class="fields"><label><text>对方 GlobalChat ID</text><input v-model="inviteUsername" placeholder="输入账号 ID" maxlength="32" /></label></view>
        </template>
        <template v-else>
        <view class="group-section"><text class="title">邀请好友加入群聊</text><button @click="chosen = chosen.length === friends.length ? [] : friends.map(item=>item[0])">{{ chosen.length === friends.length ? '取消全选' : '全选' }}</button></view>
        <button v-for="[friend,note] in friends" :key="friend" class="group-row" :aria-pressed="chosen.includes(friend)" @click="toggleFriend(friend)"><view class="tile"><DesignIcon name="user" :color="blue"/></view><view class="row-content"><text class="title">{{ friend }}</text><text class="hint">{{ note }}</text></view><text class="mark" :class="{ selected:chosen.includes(friend) }">{{ chosen.includes(friend) ? '✓' : '' }}</text></button>
        </template>
      </template>
    </scroll-view>
    <view v-if="mode === 'notice' || mode === 'invite'" class="fixed-actions">
      <template v-if="mode === 'invite'">
        <template v-if="socialConfigured"><button class="primary" :disabled="!live || busy || !inviteUsername.trim()" @click="sendRealInvitation">发送真实群邀请</button></template>
        <template v-else><view class="selection">请选择真实服务端后使用群邀请</view></template>
      </template>
      <button v-else class="primary soft" @click="editNotice">{{ editing ? '保存公告' : '编辑公告' }}</button>
    </view>
    <view v-if="mode === 'list'" class="group-tabs"><button v-for="(item,i) in (['smile','user','grid','phone','user'] as const)" :key="i" :class="{ current:i===0 }" @click="navigate('/pages/chat-home?tab='+i)"><DesignIcon :name="item" :color="i===0 ? blue : '#8a9bb2'"/><text>{{ ['消息','通讯录','朋友圈','通话','我'][i] }}</text><text v-if="i===0" class="unread">15</text></button></view>
    <PhoneStatus bottom />
  </view>
</template>

<style scoped lang="scss" src="./chat-groups.scss"></style>

<style scoped>
.review-button { padding: 6px 10px; border-radius: 9px; background: #2563eb; color: white; font-size: 12px; flex: none; }
.review-button.secondary { background: #e9eef7; color: #41516a; }
.review-button[disabled] { opacity: .5; }
</style>
