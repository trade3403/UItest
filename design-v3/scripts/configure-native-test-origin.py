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
    ('<text v-if="item.body">{{ item.body }}</text>', '<text v-if="item.body" :id="\'gc-qa-message-\'+item.server_msg_id">{{ item.body }}</text>'),
])
print("PASS: stable selectors attached to actual Android QA controls")
