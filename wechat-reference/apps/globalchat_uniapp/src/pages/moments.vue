<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import PhoneStatus from '../components/PhoneStatus.vue'
import ChatAvatar from '../components/ChatAvatar.vue'
import DesignIcon from '../components/DesignIcon.vue'
import {
  socialConfigured, currentAccount, socialErrorText, type Moment, type ChatAttachment,
  loadMoments, publishMoment, likeMoment, commentMoment, deleteMoment, saveFavorite,
  uploadChatAttachment, downloadChatAttachment,
} from '../services/social-client'
import {
  type PickedAttachment, pickedBrowserAttachment, readPickedBytes,
  releaseTemporaryMedia, writePrivateTempFile,
} from '../services/media-device'

interface DraftPhoto extends PickedAttachment { preview: string; key: number }
const blue = '#2563EB'
const loggedIn = ref(!!currentAccount())
const onlyMine = ref(false)
onLoad(options => { onlyMine.value = options?.mine === '1' })
const feed = ref<Moment[]>([])
const draft = ref('')
const selected = ref<DraftPhoto[]>([])
const loading = ref(false)
const busy = ref(false)
const showCompose = ref(false)
const commentTarget = ref('')
const commentDraft = ref('')
const cachedImages = ref<Record<string, string>>({})
const imageLoading = new Set<string>()
let photoSeq = 0

function alertError(error: unknown) {
  uni.showToast({ title: socialErrorText(error), icon: 'none', duration: 2300 })
}
function ago(time: number): string {
  const delta = Math.max(0, Date.now() - time)
  if (delta < 60000) return '刚刚'
  if (delta < 3600000) return Math.floor(delta / 60000) + '分钟前'
  if (delta < 86400000) return Math.floor(delta / 3600000) + '小时前'
  return new Date(time).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}
async function warmPhoto(image: ChatAttachment) {
  if (cachedImages.value[image.id] || imageLoading.has(image.id)) return
  imageLoading.add(image.id)
  try {
    const bytes = await downloadChatAttachment(image.id)
    cachedImages.value = { ...cachedImages.value, [image.id]:
      await writePrivateTempFile(image.filename, bytes) }
  } catch { /* Show a retryable photo tile without leaking its signed URL. */ }
  finally { imageLoading.delete(image.id) }
}
async function openPhoto(image: ChatAttachment) {
  await warmPhoto(image)
  const url = cachedImages.value[image.id]
  if (!url) return uni.showToast({ title: '图片无法加载，请重试', icon: 'none' })
  uni.previewImage({ urls: [url], current: url })
}
async function refresh() {
  loggedIn.value = !!currentAccount()
  if (!socialConfigured || !loggedIn.value || loading.value) return
  loading.value = true
  try {
    const result = await loadMoments(onlyMine.value)
    feed.value = result
    const thumbnails = result.slice(0, 12).flatMap(item => item.images).slice(0, 24)
    void Promise.allSettled(thumbnails.map(warmPhoto))
  } catch (error) { alertError(error) }
  finally { loading.value = false }
}
function login() { uni.navigateTo({ url: '/pages/account-access?screen=3' }) }
function leaveMine() {
  if (onlyMine.value) uni.redirectTo({ url: '/pages/app-sections?screen=53' })
  else route('消息')
}
function route(label: string) {
  if (label === '朋友圈') {
    if (onlyMine.value) uni.redirectTo({ url: '/pages/moments' })
    return
  }
  if (label === '消息') return uni.reLaunch({ url: '/pages/chat-home' })
  if (label === '通讯录') return uni.redirectTo({ url: '/pages/chat-contacts?mode=list' })
  uni.redirectTo({ url: '/pages/app-sections?screen=' + (label === '通话' ? '45' : '53') })
}
function removeSelected(key: number) {
  const entry = selected.value.find(p => p.key === key)
  if (entry) releaseTemporaryMedia(entry.preview)
  selected.value = selected.value.filter(p => p.key !== key)
}
function discardPhotos() {
  for (const entry of selected.value) releaseTemporaryMedia(entry.preview)
  selected.value = []
}
async function storePhoto(photo: PickedAttachment, preview: string) {
  if (selected.value.length >= 9) {
    releaseTemporaryMedia(preview)
    return uni.showToast({ title: '最多选择 9 张照片', icon: 'none' })
  }
  selected.value.push({ ...photo, preview, key: ++photoSeq })
}
async function selectBrowserFiles(files: FileList | null) {
  if (!files) return
  for (const file of Array.from(files).slice(0, 9 - selected.value.length)) {
    try {
      const selectedFile = await pickedBrowserAttachment('album', file)
      await storePhoto(selectedFile, URL.createObjectURL(file))
    } catch (error) { alertError(error) }
  }
}
function installH5Picker() {
  // #ifdef H5
  const tile = document.querySelector<HTMLElement>('.moments-select-photos')
  if (!tile || tile.querySelector('input[type="file"]')) return
  tile.style.position = 'relative'
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = 'image/png,image/jpeg,image/gif,image/webp'
  input.setAttribute('aria-label', '选择朋友圈照片')
  input.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0.001;cursor:pointer;z-index:5'
  input.addEventListener('click', e => e.stopPropagation())
  input.addEventListener('change', () => {
    void selectBrowserFiles(input.files)
    input.value = ''
  })
  tile.appendChild(input)
  // #endif
}
function choosePhotos() {
  if (selected.value.length >= 9) return uni.showToast({ title: '最多选择 9 张照片', icon: 'none' })
  // #ifndef H5
  uni.chooseImage({
    count: 9 - selected.value.length,
    sourceType: ['album', 'camera'],
    success: result => {
      void (async () => {
        const files = Array.isArray(result.tempFiles) ? result.tempFiles : []
        const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : [result.tempFilePaths]
        for (const [i, imagePath] of paths.entries()) {
          const candidate = files[i] as { name?: string; type?: string; file?: File } | undefined
          const filename = candidate?.name || imagePath.split(/[/?]/).pop() || 'photo.jpg'
          const ext = filename.split('.').pop()?.toLowerCase()
          const mime = candidate?.type || (
            ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp'
            : ext === 'gif' ? 'image/gif' : 'image/jpeg')
          try {
            const bytes = await readPickedBytes(imagePath, candidate)
            await storePhoto({ kind: 'image', filename, contentType: mime, bytes }, imagePath)
          } catch (error) { alertError(error) }
        }
      })()
    },
  })
  // #endif
}
async function publish() {
  if (busy.value) return
  if (!draft.value.trim() && !selected.value.length) {
    return uni.showToast({ title: '写点文字或选几张照片吧', icon: 'none' })
  }
  busy.value = true
  try {
    const images: string[] = []
    for (const photo of selected.value) {
      const item = await uploadChatAttachment('image', photo.filename, photo.contentType, photo.bytes)
      images.push(item.id)
    }
    await publishMoment(draft.value, images)
    draft.value = ''
    discardPhotos()
    showCompose.value = false
    await refresh()
    uni.showToast({ title: '发表成功', icon: 'success' })
  } catch (error) { alertError(error) }
  finally { busy.value = false }
}
async function bookmarkMoment(post: Moment) {
  try {
    await saveFavorite({kind:'moment',reference_id:post.id})
    uni.showToast({ title:'朋友圈已收藏',icon:'success' })
  } catch(error){alertError(error)}
}
async function toggleLike(post: Moment) {
  if (busy.value) return
  busy.value = true
  try {
    await likeMoment(post.id, !post.liked_by_me)
    await refresh()
  } catch (error) { alertError(error) }
  finally { busy.value = false }
}
async function submitComment(post: Moment) {
  if (busy.value || !commentDraft.value.trim()) return
  busy.value = true
  try {
    await commentMoment(post.id, commentDraft.value)
    commentDraft.value = ''
    commentTarget.value = ''
    await refresh()
  } catch (error) { alertError(error) }
  finally { busy.value = false }
}
function removePost(post: Moment) {
  uni.showModal({
    title: '删除朋友圈',
    content: '删除后好友将无法查看这条动态，确定删除？',
    success: ({ confirm }) => {
      if (!confirm || busy.value) return
      busy.value = true
      void deleteMoment(post.id)
        .then(refresh)
        .catch(alertError)
        .finally(() => { busy.value = false })
    },
  })
}
onShow(() => { void refresh() })
onMounted(() => { void nextTick(installH5Picker) })
watch(showCompose, visible => { if (visible) void nextTick(installH5Picker) })
onUnload(() => {
  discardPhotos()
  for (const url of Object.values(cachedImages.value)) releaseTemporaryMedia(url)
  cachedImages.value = {}
})
</script>

<template>
  <view class="moments-page">
    <PhoneStatus />
    <view class="moment-header">
      <button class="nav-back" :aria-label="onlyMine ? '返回个人中心' : '返回聊天'" @click="leaveMine"><DesignIcon name="chevron" color="#202a3b" /></button>
      <text>{{ onlyMine ? '我的朋友圈' : '朋友圈' }}</text>
      <button class="new-moment" aria-label="发表朋友圈" @click="showCompose = !showCompose">
        <DesignIcon name="camera" color="#2563EB" />
      </button>
    </view>
    <scroll-view class="moments-content" scroll-y>
      <view class="cover">
        <view class="cover-decoration one" /><view class="cover-decoration two" />
        <view class="cover-caption">记录生活，分享此刻</view>
        <view class="cover-identity"><text>{{ currentAccount() || 'GlobalChat' }}</text>
          <ChatAvatar :label="(currentAccount() || '我').slice(0,1).toUpperCase()" color="#6d9adf" :size="58" />
        </view>
      </view>
      <view v-if="showCompose" class="compose-card" aria-label="发表朋友圈表单">
        <text class="compose-title">这一刻的想法...</text>
        <textarea v-model="draft" placeholder="分享新鲜事..." maxlength="2000" auto-height class="compose-input" />
        <view class="selected-grid">
          <view v-for="photo in selected" :key="photo.key" class="selected-photo">
            <image :src="photo.preview" mode="aspectFill" />
            <button :aria-label="'移除照片 '+photo.filename" class="remove-photo" @click="removeSelected(photo.key)">×</button>
          </view>
          <view v-if="selected.length < 9" class="moments-select-photos" @click="choosePhotos">
            <DesignIcon name="plus" color="#8196b5" /><text>照片</text>
          </view>
        </view>
        <view class="compose-footer"><text>仅自己和好友可见 · 最多9张照片</text>
          <button role="button" :disabled="busy || !socialConfigured || !loggedIn" @click="publish">{{ busy ? '发表中...' : '发表' }}</button>
        </view>
      </view>
      <view v-if="!socialConfigured || !loggedIn" class="empty-state">
        <DesignIcon name="users" color="#7c99bc" />
        <text>{{ !socialConfigured ? '请先配置安全 HTTPS Rust 服务端' : '登录后可以发表和查看好友朋友圈' }}</text>
        <button v-if="socialConfigured" @click="login">登录 GlobalChat</button>
      </view>
      <view v-else-if="loading && !feed.length" class="empty-state">正在读取好友动态...</view>
      <view v-else-if="!feed.length" class="empty-state">
        <text>{{ onlyMine ? '你还没有发布朋友圈' : '朋友圈还没有动态' }}</text><text>点击右上角相机，发布第一条朋友圈</text>
      </view>
      <view v-for="post in feed" :key="post.id" class="moment-post">
        <ChatAvatar :label="post.author.slice(0,1).toUpperCase()" color="#6d9adf" :size="44" />
        <view class="post-main">
          <text class="post-author">{{ post.author }}</text>
          <text v-if="post.body" class="post-body">{{ post.body }}</text>
          <view v-if="post.images.length" class="photo-grid" :class="{ single: post.images.length === 1 }">
            <button v-for="image in post.images" :key="image.id" :aria-label="'查看朋友圈图片 '+image.filename" @click="openPhoto(image)">
              <image v-if="cachedImages[image.id]" :src="cachedImages[image.id]" mode="aspectFill" />
              <view v-else class="photo-loading"><DesignIcon name="image" color="#94a9c5" /><text>加载图片</text></view>
            </button>
          </view>
          <view class="post-meta"><text>{{ ago(post.created_at_ms) }}</text>
            <button role="button" v-if="post.author === currentAccount()" class="delete" :aria-label="'删除朋友圈 '+post.id" @click="removePost(post)">删除</button>
          </view>
          <view class="post-actions">
            <button role="button" :aria-label="'收藏朋友圈 '+post.id" @click="bookmarkMoment(post)">
              <DesignIcon name="bookmark" color="#778bab" /><text>收藏</text>
            </button>
            <button role="button" :aria-label="(post.liked_by_me ? '取消点赞 ' : '点赞 ') + post.author" :disabled="busy" @click="toggleLike(post)">
              <text :style="{ color: post.liked_by_me ? '#ec6177' : '#778bab' }">♥</text>
              <text>{{ post.liked_by_me ? '已赞' : '赞' }} {{ post.likes_count || '' }}</text>
            </button>
            <button role="button" :aria-label="'评论 '+post.author" @click="commentTarget = commentTarget === post.id ? '' : post.id">
              <DesignIcon name="chat" color="#778bab" /><text>评论</text>
            </button>
          </view>
          <view v-if="post.likes_count || post.comments.length" class="reactions">
            <text v-if="post.likes_count" class="likes-line">♥ {{ post.likes_count }} 人觉得很赞</text>
            <view v-for="comment in post.comments" :key="comment.id" class="comment-line"><text class="comment-author">{{ comment.author }}：</text><text>{{ comment.body }}</text></view>
          </view>
          <view v-if="commentTarget === post.id" class="comment-box">
            <input v-model="commentDraft" aria-label="评论内容" placeholder="写评论..." maxlength="500" confirm-type="send" @confirm="submitComment(post)" />
            <button role="button" :disabled="busy || !commentDraft.trim()" @click="submitComment(post)">发送</button>
          </view>
        </view>
      </view>
      <view class="feed-end">{{ onlyMine ? '仅展示自己发布的动态' : '仅展示自己与好友的动态' }} · 最多最近50条</view>
    </scroll-view>
    <view class="bottom-nav">
      <button v-for="[label, icon] in ([['消息','chat'],['通讯录','users'],['朋友圈','camera'],['通话','phone'],['我','user']] as const)"
        :key="label" :class="{ current: label === '朋友圈' }" @click="route(label)">
        <DesignIcon :name="icon" :color="label === '朋友圈' ? blue : '#8695aa'" /><text>{{ label }}</text>
      </button>
    </view>
    <PhoneStatus bottom />
  </view>
</template>

<style scoped lang="scss">
.moments-page { height:100vh; height:100dvh; display:flex; flex-direction:column; background:#fff; color:#26364c; box-sizing:border-box; }
button { border:0; margin:0; padding:0; background:transparent; line-height:normal; color:inherit; &::after {border:0;} }
.moment-header { height:49px; flex:none; display:flex; align-items:center; justify-content:space-between; padding:0 16px; font-size:18px; font-weight:700; border-bottom:1px solid #edf1f6; }
.nav-back, .new-moment { width:38px; height:38px; display:grid; place-items:center; }
.moments-content { flex:1; min-height:0; }
.cover { height:200px; position:relative; overflow:hidden; background:linear-gradient(115deg,#6fa7eb 0%,#3566ae 55%,#214a85 100%); }
.cover-decoration { position:absolute; border-radius:50%; border:2px solid #ffffff25; }
.cover-decoration.one { width:240px; height:240px; top:-110px; left:-60px; }
.cover-decoration.two { width:340px; height:340px; top:14px; right:-165px; }
.cover-caption { position:absolute; top:48px; left:23px; color:#ffffffc9; letter-spacing:2px; font-size:13px; }
.cover-identity { position:absolute; bottom:14px; right:20px; display:flex; align-items:center; gap:12px; color:white; font-size:17px; font-weight:700; }
.compose-card { background:#fff; padding:15px; border-bottom:9px solid #f5f7fc; }
.compose-title { font-weight:700; font-size:15px; }
.compose-input { width:100%; min-height:78px; margin:13px 0; box-sizing:border-box; font-size:14px; }
.selected-grid { display:flex; flex-wrap:wrap; gap:8px; }
.selected-photo, .moments-select-photos { position:relative; width:86px; height:86px; flex:none; overflow:hidden; border-radius:7px; }
.selected-photo image { width:100%; height:100%; }
.remove-photo { position:absolute; top:0; right:0; background:#303d56c9; color:white; width:25px; height:25px; }
.moments-select-photos { background:#f1f4fa; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; font-size:12px; color:#8797ae; }
.compose-footer { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:15px; font-size:11px; color:#8a9bb2; }
.compose-footer button { flex:none; border-radius:8px; background:#2563eb; color:white; font-size:14px; padding:10px 19px; }
.compose-footer button[disabled] { opacity:.5; }
.empty-state { min-height:190px; display:flex; flex-direction:column; justify-content:center; align-items:center; padding:28px 22px; text-align:center; gap:12px; color:#8090a8; font-size:14px; }
.empty-state button { background:#2563eb; color:white; padding:9px 23px; border-radius:8px; }
.moment-post { display:flex; gap:12px; padding:17px 16px 20px; border-bottom:1px solid #eff1f5; }
.post-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:9px; }
.post-author { color:#526b94; font-weight:700; font-size:15px; }
.post-body { font-size:14px; line-height:1.58; color:#24334a; white-space:pre-wrap; overflow-wrap:anywhere; }
.photo-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:5px; width:100%; max-width:330px; }
.photo-grid.single { grid-template-columns:minmax(0,210px); }
.photo-grid button { width:100%; aspect-ratio:1; overflow:hidden; border-radius:3px; background:#eef3f9; }
.photo-grid image { width:100%; height:100%; }
.photo-loading { height:100%; display:flex; align-items:center; justify-content:center; flex-direction:column; gap:5px; color:#899db6; font-size:10px; }
.post-meta { display:flex; align-items:center; gap:16px; font-size:11px; color:#96a3b5; }
.post-meta .delete { color:#6d81a4; font-size:11px; }
.post-actions { align-self:flex-end; display:flex; align-items:center; gap:16px; }
.post-actions button { display:flex; align-items:center; gap:5px; font-size:12px; color:#647a9b; }
.reactions { background:#f4f6fa; border-radius:4px; padding:9px; font-size:12px; line-height:1.6; display:flex; flex-direction:column; gap:4px; }
.likes-line, .comment-author { color:#526b94; font-weight:650; }
.comment-line { display:flex; flex-wrap:wrap; overflow-wrap:anywhere; }
.comment-box { display:flex; align-items:center; gap:9px; background:#f4f6fa; padding:7px; border-radius:7px; }
.comment-box input { flex:1; min-width:0; height:30px; font-size:13px; }
.comment-box button { background:#2563eb; color:white; padding:7px 10px; border-radius:5px; font-size:12px; }
.comment-box button[disabled] { opacity:.5; }
.feed-end { padding:23px; color:#a4b0c0; text-align:center; font-size:11px; }
.bottom-nav { display:grid; grid-template-columns:repeat(5,1fr); flex:none; background:#fff; border-top:1px solid #edf1f6; padding:7px 0 4px; }
.bottom-nav button { display:flex; align-items:center; flex-direction:column; justify-content:center; gap:3px; height:48px; font-size:11px; color:#8896aa; }
.bottom-nav button.current { color:#2563eb; font-weight:700; }
</style>
