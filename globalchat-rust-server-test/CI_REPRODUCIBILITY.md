# Isolated Rust Server CI Reproducibility

This file records the first CI verification request for the **trade3403/wechat**
repository, on the isolated `codex/globalchat-rust-server-test-20261122` branch.

The branch contains the experimental `globalchat-rust-server-test` project.
The workflow is `.github/workflows/server-test.yml`; a push changing this
folder is intended to trigger its standard Rust server test job.

## Expected checks

- Rust toolchain setup, `cargo fmt --all -- --check`
- `cargo test` and `cargo clippy --all-targets -- -D warnings`
- HTTP message and account API smoke tests
- WebRTC audio/video, TURN, NAT routing, network handoff, signaling recovery
- Multi-device sync and cursor recovery

Optional high-load checks are only executed when manually dispatched with
`capacity=true`; their absence does not indicate they have passed.

## Scope

This is a **test-only** Rust backend. The server intentionally listens only on
loopback, reports `client_integrated: false`, and is **not** a production
backend. No Flutter client, Matrix/Tuwunel integration, TLS or E2EE acceptance
is implied by passing this workflow.

CI outcome must be read from the Actions run belonging to **trade3403/wechat**;
a successful run on a different repository is not sufficient evidence.
