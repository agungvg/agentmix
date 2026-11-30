# examples/

Live proof logs land here. Each file is the verbatim stdout of a real
mixnet run (commands in `../scripts/live-m1.sh` and `../M1-REPORT.md`).

- `live-m1-check.txt` — `mixagent check`: direct IP (3 samples) vs exit IP.
- `live-m1-fetch.txt` — `mixagent fetch https://checkip.amazonaws.com`.
- `live-m1-llm.txt` — `mixagent llm`: one real LLM completion via the mixnet.

M0's proof (the fetch that passed the M0 criterion) is in
`../m0/M0-REPORT.md` §12: exit `15.204.253.244` ≠ direct `34.215.243.36`,
TTFB 1.989 s, 2026-11-30 ~08:25 WIB.
