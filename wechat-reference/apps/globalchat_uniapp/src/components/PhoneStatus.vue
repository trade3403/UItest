<script setup lang="ts">
defineProps<{ bottom?: boolean }>()
</script>

<template>
  <view v-if="bottom" class="phone-safe" aria-hidden="true">
    <!-- #ifdef H5 -->
    <view class="phone-indicator" />
    <!-- #endif -->
  </view>
  <view v-else class="phone-status" aria-hidden="true">
    <!-- #ifdef H5 -->
    <text class="phone-clock">10:24</text>
    <view class="phone-island" />
    <svg class="phone-signals" width="55" height="18" viewBox="0 0 55 18">
      <path d="M2 15v-3m4 3V9m4 6V5m4 10V3" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>
      <path d="M19 8q8-8 17 0m-13 3q4-4 9 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      <circle cx="27.5" cy="15" r="1.35" fill="currentColor"/>
      <rect x="41.5" y="5.5" width="12" height="7" rx="1.3" stroke="currentColor" fill="none"/>
      <rect x="43" y="7" width="9" height="4" rx=".5" fill="currentColor"/>
    </svg>
    <!-- #endif -->
  </view>
</template>

<style scoped lang="scss">
.phone-status {
  flex: 0 0 var(--status-bar-height, 0px);
  position: relative;
  background: var(--toolbar);
  // #ifdef H5
  flex-basis: max(44px, env(safe-area-inset-top, 0px));
  // #endif
}
.phone-clock { position: absolute; top: 16px; left: 18px; font-size: 14px; font-weight: 700; }
.phone-island { position: absolute; top: 10px; left: 50%; transform: translateX(-50%); width: 57px; height: 19px; border-radius: 20px; background: currentColor; }
.phone-signals { position: absolute; top: 10px; right: 3px; }
.phone-safe {
  flex: 0 0 env(safe-area-inset-bottom, 0px);
  background: var(--nav);
  position: relative;
  // #ifdef H5
  flex-basis: max(14px, env(safe-area-inset-bottom, 0px));
  // #endif
}
.phone-indicator { position: absolute; bottom: 5px; width: 110px; height: 5px; border-radius: 5px; background: currentColor; left: 50%; transform: translateX(-50%); }
</style>
