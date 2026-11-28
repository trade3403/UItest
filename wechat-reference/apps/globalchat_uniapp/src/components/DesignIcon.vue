<script setup lang="ts">
import { computed } from 'vue'
import { icons, type IconName } from '../theme/icons'

const props = defineProps<{ name: IconName; color: string }>()
const viewBoxes: Partial<Record<IconName, string>> = {
  brand: '0 0 36 36',
  status: '334 7 50 16',
  notice: '0 0 50 50',
  verified: '0 0 16 16',
}

// The paths come from the checked-in artwork and use the theme's current color.
const svg = computed(() => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBoxes[props.name] ?? '0 0 24 24'}">${icons[props.name]}</svg>`)
</script>

<template>
  <view class="design-icon" :style="{ color }" aria-hidden="true" v-html="svg" />
</template>

<style lang="scss">
.design-icon {
  width: 26px;
  height: 26px;
  flex: none;
  > svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
}
</style>
