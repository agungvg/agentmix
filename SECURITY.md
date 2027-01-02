# Security model

AgentMix is a local CLI/library. It is not a hosted proxy and it does not
hold provider keys, wallets, or user traffic.

## Guarantees it tries to keep

- **Fail closed.** If the Nym SOCKS5 tunnel is down, calls fail. There is no
  clearnet fallback path in `src/socks.ts`.
- **Remote DNS.** Hostnames are passed to SOCKS5 CONNECT and resolved by the
  exit provider, not by local DNS on the fetch path.
- **No unknown tunnel trust.** If a listener already occupies the SOCKS5
  port, AgentMix refuses it unless the operator passes `--reuse-tunnel` for a
  `nym-socks5-client` they started themselves.
- **Keys stay in env.** Provider keys are read from the caller's environment,
  sent only to that provider over the tunnel, and redacted from errors.
- **Bounded responses.** HTTP responses are capped (default 10 MiB) and
  SOCKS5 handshake buffering is capped (64 KiB), so a hostile or broken
  endpoint cannot exhaust memory by streaming forever.
- **No secret env inheritance.** `mixagent run` strips secret-looking env
  vars (API keys, tokens, passwords) from the child; `--pass-env NAME`
  opts one back in explicitly. Parent proxy vars never shadow the tunnel.
- **Binary pin (opt-in).** Set `MIXAGENT_NYM_BIN_SHA256` and the
  `nym-socks5-client` binary must match that sha256 or AgentMix refuses
  to run it. Unset means unpinned, never claimed as verified.
- **Direct probes are opt-in.** Direct-IP sampling and nym-api feed
  lookups reveal the direct IP to those endpoints, so they need
  `--direct-probe`. Without it, check shows only the exit IP and the
  audit's ip-leak probe is honestly inconclusive.
- **Gateway is loopback-only, authenticated, and target-locked.**
  `mixagent serve` listens on 127.0.0.1 only, requires a strong local
  token (>=32 chars, 401 without it, auth failures rate-limited 429),
  checks Host, rejects traversal/absolute-form/`@evil` paths, strips
  client credential headers (`x-api-key`/`authorization`/cookie — the
  local token never forwards upstream), and asserts the forwarded target
  origin equals the configured upstream origin before injecting the
  upstream key.

## Honest limits

- `mixagent run` only routes tools that honour `ALL_PROXY`. A tool that
  ignores it can bypass the tunnel; `mixagent audit` exists to check what a
  command really does.
- The audit proves the tested paths on the tested host. It does not prove
  anonymity against a global passive adversary, and it does not cover
  browser WebRTC/STUN because this CLI has no browser or UDP peer path.
- Exit IP evidence proves egress changed for that call. It does not prove
  every later call used the same exit; rotation output carries per-call
  exit evidence for that reason.
- Gateway/provider defaults are pinned to a proven combo instead of random
  selection. Operators can override them, and existing identities are
  verified against the requested route before reuse.

## Reporting

Open a GitHub issue for non-sensitive bugs. Do not paste provider keys,
seeds, or private wallet material into issues, logs, or reports.
