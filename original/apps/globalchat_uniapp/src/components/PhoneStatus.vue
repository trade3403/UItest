<script setup lang="ts">
defineProps<{ bottom?: boolean }>()
</script>

<template>
  <!-- 真机 H5 只保留安全区占位，不再画假状态栏/横条 -->
  <view v-if="bottom" class="phone-safe" aria-hidden="true" />
  <view v-else class="phone-status" aria-hidden="true" />
</template>

<style scoped lang="scss">
.phone-status {
  flex: 0 0 env(safe-area-inset-top, 0px);
  background: var(--toolbar);
}
.phone-safe {
  flex: 0 0 env(safe-area-inset-bottom, 0px);
  background: var(--nav);
}
</style>
