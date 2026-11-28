<script lang="ts">
import { currentAccount, socialConfigured } from './services/social-client'
import { startIncomingCallWatcher } from './services/incoming-calls'

export default {
  onLaunch() {
    if (!socialConfigured) return
    if (currentAccount()) {
      startIncomingCallWatcher()
      uni.reLaunch({ url: '/pages/chat-home' })
      return
    }
    uni.reLaunch({ url: '/pages/account-access?screen=3' })
  },
  onShow() {
    if (socialConfigured && currentAccount()) startIncomingCallWatcher()
  },
}
</script>

<style lang="scss">
page {
  margin: 0;
  background: #f7f9fd;
}

body {
  margin: 0;
}

/* 全局纠正 H5 uni-input 外框大、内层输入区偏小 */
uni-input,
.uni-input-wrapper {
  box-sizing: border-box;
}
.uni-input-wrapper {
  width: 100%;
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
}
.uni-input-input {
  background: transparent !important;
  border: 0 !important;
  box-shadow: none !important;
  -webkit-appearance: none;
  appearance: none;
}
</style>
