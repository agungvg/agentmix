# Contributing

AgentMix is small on purpose: route agent HTTP traffic through the Nym
mixnet, fail closed, and prove it.

## Develop

```sh
npm ci
npm run typecheck
npm run build
npm test
```

Live mixnet tests are opt-in (`npm run test:live`) and need the official
`nym-socks5-client` binary plus a provider key in your own environment.
Never commit keys, seeds, wallet material, `node_modules/`, `dist/`, or logs.

## Evidence rules

- Do not claim a live run that did not happen.
- Keep failed attempts in `examples/` when they explain a caveat.
- A leak-audit pass means `leaked: 0` with every gating probe conclusive.
- If a probe cannot run, report it as inconclusive — never as a pass.
