# PHASE 2 REPORT — DRAFT (DO NOT POST)

**Status: DRAFT 2026-11-30. NOT POSTED. Do not post until the live M2 run
fills in the bracketed numbers (M2-REPORT.md §5) and Lyso taps the post.**

**Where to post:** forum.nym.com → Nym Squad League → Phase 2: Reporting
→ New Topic. Category: Phase 2: Reporting. Tags: `build-with-nym`.
**Thread to link:** Phase 1 proposal —
https://forum.nym.com/t/agentmix-a-private-traffic-router-leak-audit-for-ai-agents-build-with-nym/2842

---

## Post title

**AgentMix v0.2.0 — Milestone 2: leak audit + release (Build with Nym)**

## Post body — copy from here

**Grant:** Build with Nym — Milestone 2 of 2 (5,000 NYM; 10,000 NYM total with Milestone 1)
**Project status:** Shipped — v0.2.0
**Repo:** https://github.com/agungvg/agentmix *(link to be confirmed at publish time — repo goes public with the release)*
**Payout address:** `n19aj8lcjeejms7d8na88jx036rmxy502q4rw7c0`
**Forum username:** `agungvg`

### What shipped in Milestone 2

- **`mixagent audit`** — a sealed-namespace leak audit. Six probes
  (no-fallback, sealed-namespace, dns-leak, ip-leak, webrtc-stun,
  optional llm-via-tunnel), JSON + Markdown report, `leaked: 0` as the
  pass condition. Fail-closed: any leak, or any probe that could not run,
  fails the audit — it is reported, never hidden.
- **Rotation proof** — every `llm` call now reports the exit IP it used,
  so a 3-call `--rotate per-call` run proves itself from its own output.
- **Latency table** — direct vs mixnet, 10 runs each, in the README.
- **Release** — v0.2.0, MIT, changelog + release notes in the repo.

### Live proof (mainnet mixnet, InstaBox host)

- **Audit:** `leaked: [PENDING — fill from examples/live-m2-audit.md]`
- **Rotation (3 calls, `--rotate per-call`):** exit IPs
  `[PENDING — fill from examples/live-m2-rotate-{1,2,3}.txt]`
  — [PENDING: N distinct exits]
- **Latency:** [PENDING — fill from examples/live-m2-latency.txt]
- **M1 proof (already live):** one Gemini call via the mixnet returned
  200 (`PONG`, gemini-3-flash-preview), exit IP `15.204.253.244` ≠
  direct `34.215.243.36`; gateway gw-us-01.nym.aethergate.org, provider
  nym-exit.us-node2.oceanus.li.

Live logs in the repo: `examples/live-m2-audit.{json,md}`,
`examples/live-m2-rotate-{1,2,3}.txt`, `examples/live-m2-latency.txt`.

### Honest notes

- WebRTC/STUN is reported as N/A in the audit: AgentMix is a headless
  Node CLI — it opens no WebRTC peer connection and sends no STUN packet,
  so there is nothing to probe. I say so instead of pretending.
- Mixnet TTFB for a trivial fetch varies ~1.9–3.7 s run to run (M1
  numbers). The IPR tunnel stall (nymtech/nym#7400) is real; every call
  retries once on a fresh identity, then fails loudly. No failure was
  hidden: M0 recorded fetches that took 55–300 s or never returned on the
  docs-example provider / random testnet gateway.
- The sealed-namespace technique is the same one apeir's `nymleak` uses
  (credited in the README). AgentMix is a router + rotator + presets for
  agents; the audit is one feature, not the product — that distinction
  from nymleak stands as stated in the proposal.

### Milestone 2 acceptance

- [ ] Audit on the M1 call reports `leaked: 0` — [PENDING live run]
- [ ] 3-call rotation run exits from ≥2 different exits — [PENDING live run]
- [ ] Public release published — [PENDING Lyso's tap]

Thank you for reading. Feedback welcome — especially on the audit method
and which provider presets to add next.

---

## End of post body

## Posting checklist (for the poster — do NOT post until all are true)

- [ ] Live M2 run done; all [PENDING] placeholders above filled with real numbers.
- [ ] Repo public on GitHub (agungvg/agentmix), MIT, v0.2.0 tag + release live.
- [ ] Lyso has tapped the post (separate tap from the release tap).
- [ ] No seed phrase / password anywhere. The Nyx address + username are public by design; the seed never leaves Lyso's phone.
