<script setup lang="ts">
defineProps<{ label: string; color: string; size?: number }>()
</script>

<template>
  <view class="chat-avatar" :style="{ backgroundColor: color, width: (size ?? 50) + 'px', height: (size ?? 50) + 'px', fontSize: (size ?? 50) * .36 + 'px' }">
    <text>{{ label }}</text>
  </view>
</template>

<style scoped lang="scss">
.chat-avatar {
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 50%;
  color: white;
  font-weight: 700;
  padding-top: 4px;
  box-sizing: border-box;
}
</style>
