# examples/

Live proof logs from real mixnet runs. These are recorded evidence from
2026-11-30, not a claim that a tunnel is live right now.

## Milestone 1 — router + rotation

- `live-m1-check.txt` — `mixagent check`: direct IP (3 samples) vs exit IP.
- `live-m1-fetch.txt` — `mixagent fetch https://checkip.amazonaws.com`.
- `live-m1-llm.txt` — `mixagent llm`: one real Gemini completion via the
  mixnet, HTTP 200, exit IP different from direct IP.

## Milestone 2 — audit + release

- `live-m2-audit.json` / `live-m2-audit.md` / `live-m2-audit.txt` — sealed
  namespace leak audit, `leaked: 0`.
- `live-m2-rotate-1.txt`, `live-m2-rotate-2.txt` — rotation calls via
  Oceanus us-node2, exit `15.204.253.244`.
- `live-m2-rotate-3-check.txt` — second distinct exit via us-node3,
  `40.160.137.75`.
- `live-m2-rotate-3-fixed.txt`, `live-m2-rotate-3-node1.txt`,
  `live-m2-rotate-3.txt` — honest failed attempts kept in the record
  (Gemini HTTP 403 on the second exit; us-node1 absent from the feed).
- `live-m2-latency.txt` — direct vs mixnet, 10 runs each, 20/20 succeeded.
- `live-m2-run.log` — full M2 live-run log.

Commands: `../scripts/live-m1.sh`, `../scripts/live-m2.sh`.
Reports: `../M1-REPORT.md`, `../M2-REPORT.md`.
