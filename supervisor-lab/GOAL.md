# Boss's task: deliver a correct chat inbox utility
Implement the required behavior in inbox.py without changing test_inbox.py:
- Count unread messages per conversation (only unread incoming messages).
- Return conversations ordered by most recent timestamp descending; break timestamp ties alphabetically by ID.
- Empty input returns an empty list; reject negative timestamps and invalid message directions with ValueError.
- Input must not be mutated.
- Add any extra regression tests in a new file.
Run from repository root: python -m unittest discover -s supervisor-lab -v.
The supervisor should inspect baseline failure, assign implementation, assign independent review/testing, act on any findings, rerun tests, and deliver RESULT.md with factual evidence. Use actual subagents only if available. Do not invent delegation or test results. No extra user interaction for routine decisions. This tests one finite Codex task, not permanent background automation.
