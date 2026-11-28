<script lang="ts">
import { currentAccount, socialConfigured } from './services/social-client'
import { startIncomingCallWatcher } from './services/incoming-calls'

export default {
  onLaunch() {
    if (socialConfigured && currentAccount()) startIncomingCallWatcher()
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
</style>
