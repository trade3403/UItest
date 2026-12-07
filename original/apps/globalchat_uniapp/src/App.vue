<script lang="ts">
import { currentAccount, socialConfigured } from './services/social-client'
import { startIncomingCallWatcher, setIncomingCallForeground } from './services/incoming-calls'

export default {
  onLaunch() {
    if (socialConfigured && currentAccount()) startIncomingCallWatcher()
  },
  onShow() {
    setIncomingCallForeground(true)
    if (socialConfigured && currentAccount()) startIncomingCallWatcher()
  },
  onHide() {
    setIncomingCallForeground(false)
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
