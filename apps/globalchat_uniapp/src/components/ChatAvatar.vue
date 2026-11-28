<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ label: string; color: string; size?: number; src?: string }>()
const dim = computed(() => props.size ?? 50)
</script>

<template>
  <view class="chat-avatar-wrap" :style="{ width: dim + 'px', height: dim + 'px', minWidth: dim + 'px', minHeight: dim + 'px' }">
    <!-- #ifdef H5 -->
    <img v-if="src" class="chat-avatar-image" :src="src" alt="" />
    <!-- #endif -->
    <!-- #ifndef H5 -->
    <image v-if="src" class="chat-avatar-image" :src="src" mode="aspectFill" />
    <!-- #endif -->
    <view
      v-if="!src"
      class="chat-avatar-letter"
      :style="{ backgroundColor: color, fontSize: (dim * .36) + 'px' }"
    >
      <text>{{ label }}</text>
    </view>
  </view>
</template>

<style scoped lang="scss">
.chat-avatar-wrap {
  position: relative;
  flex: 0 0 auto;
  border-radius: 50%;
  overflow: hidden;
  background: #d7e2f0;
  box-sizing: border-box;
}
.chat-avatar-image {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  border: 0;
  object-fit: cover;
  border-radius: 50%;
}
.chat-avatar-letter {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: #fff;
  font-weight: 700;
  padding-top: 3px;
  box-sizing: border-box;
}
</style>
