#!/usr/bin/env python3
"""Set an exact loopback origin only in the disposable generated Android QA tree."""
import os
from pathlib import Path
assert os.environ.get("VITE_GLOBALCHAT_ISOLATED_RUNNER") == "1"
assert os.environ.get("VITE_GLOBALCHAT_API_ORIGIN") == "http://127.0.0.1:8788"
p = Path("design-v3/.app/src/services/social-client.ts")
s = p.read_text()
old = "export const socialApiOrigin = validOrigin(rawOrigin)"
assert s.count(old) == 1
# Native JS engines need not implement the browser WHATWG URL API or Vite
# environment globals in the same way as H5. Exact CI-only constant, no user input.
s = s.replace(old, "export const socialApiOrigin = 'http://127.0.0.1:8788'")
p.write_text(s)
print("PASS: generated Android test client configured to exact loopback Rust backend")

# Stable test selectors on the actual rendered controls; no change to handlers.
def replace_in_page(name, pairs):
    path=Path("design-v3/.app/src/pages")/name
    text=path.read_text()
    for old,new in pairs:
        assert text.count(old)==1, (name,old,text.count(old))
        text=text.replace(old,new)
    path.write_text(text)
replace_in_page("account-access.vue", [
    ('<input v-model="values[label]"', '<input :id="kind === \'password\' ? \'gc-qa-password\' : label === \'GlobalChat ID\' ? \'gc-qa-account\' : undefined" v-model="values[label]"'),
    ('class="primary submit"', 'id="gc-qa-auth-submit" class="primary submit"'),
])
replace_in_page("chat-single.vue", [
    ('<input v-model="draft"', '<input id="gc-qa-composer" v-model="draft"'),
    ('class="primary" aria-label="发送"', 'id="gc-qa-send" class="primary" aria-label="发送"'),
    ('<text v-if="!item.recalled_at_ms && item.body">{{ item.body }}</text>', '<text v-if="!item.recalled_at_ms && item.body" :id="\'gc-qa-message-\'+item.server_msg_id">{{ item.body }}</text>'),
])
print("PASS: stable selectors attached to actual Android QA controls")

# Read-only, zero-layout markers expose model lengths, never credentials.
# Existing Vue input handlers and submit logic are unchanged.
replace_in_page("account-access.vue", [
    ('<text v-if="formError" role="alert" class="form-error">', """<text id="gc-qa-account-length" style="position:absolute;opacity:0;pointer-events:none;">{{ (values['GlobalChat ID'] || '').length }}</text>
      <text id="gc-qa-password-length" style="position:absolute;opacity:0;pointer-events:none;">{{ (values[screen === 3 ? '登录密码' : '设置密码'] || '').length }}</text>
      <text v-if="formError" role="alert" class="form-error">"""),
])
replace_in_page("chat-single.vue", [
    ('<view class="input-shell">', """<view class="input-shell"><text id="gc-qa-composer-length" style="position:absolute;opacity:0;pointer-events:none;">{{ draft.length }}</text>"""),
])
print("PASS: read-only Android input model length diagnostics")

# Read-only native artwork status and stable welcome navigation selectors.
replace_in_page("account-access.vue", [
    ('<view class="screen auth light" :class="[\'auth-\' + screen, { intro: screen < 3, \'credential-screen\': credentialScreen || screen !== 7 }]">', '''<view class="screen auth light" :class="['auth-' + screen, { intro: screen < 3, 'credential-screen': credentialScreen || screen !== 7 }]">
    <text id="gc-qa-globe-loaded" style="position:absolute;opacity:0;pointer-events:none;">{{ globeLoaded ? '1' : '0' }}</text>'''),
    ('class="primary" @click="open(3)">登录 GlobalChat', 'id="gc-qa-welcome-login" class="primary" @click="open(3)">登录 GlobalChat'),
    ('class="link" @click="open(5)">创建新账号', 'id="gc-qa-welcome-create" class="link" @click="open(5)">创建新账号'),
])
print("PASS: Android globe and welcome flow diagnostics configured")

# Stable group row locator for actual server-loaded groups.
replace_in_page("chat-groups.vue", [
    ('v-for="item in groupRows" :key="item.id" class="group-row"', """v-for="item in groupRows" :key="item.id" :id="'gc-qa-group-'+item.id" class="group-row" """.rstrip()),
])
