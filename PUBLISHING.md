# Publishing checklist — free routes only

Nothing here has been published from the local review pass. Publishing needs
Lyso's explicit tap for each public action.

## 1. Push code + docs

Repository: <https://github.com/agungvg/agentmix>

Before pushing:

```sh
npm ci
npm run typecheck
npm run build
npm test
npm pack --dry-run
git status --short
```

Do not commit `node_modules/`, `dist/`, logs, provider keys, or wallet/seed
material. `dist/` is built by `prepack` and by CI.

## 2. CI workflow (known gap)

Local file: `.github/workflows/ci.yml`

It is **not in the public repo yet**. The GitHub PAT used for the first
publish had `repo` scope but not `workflow` scope, and GitHub returned 404
for workflow-file writes.

Fix paths, either one:

1. **GitHub web UI (no new token):** open the repo → **Actions** → **New
   workflow** → **set up a workflow yourself** → name it `ci.yml` → paste the
   local file contents → commit. Then open **Actions** and verify the Node
   20/22/24 matrix passes.
2. **PAT with `workflow` scope:** Lyso creates/updates the token himself in
   GitHub settings, stores it through the secure connector flow (never paste
   it in chat), then the agent pushes `.github/workflows/ci.yml` with the
   rest of the changes and verifies the Actions run.

Do not claim CI is live until an Actions run is visible and green.

## 3. Website — GitHub Pages (free)

Static site: `docs/index.html` (+ `docs/.nojekyll`).

After the code push:

1. Repo → **Settings** → **Pages**.
2. **Build and deployment** → Source: **Deploy from a branch**.
3. Branch: `main`, folder: `/docs`. Save.
4. Wait for the Pages URL, then verify it loads on phone and desktop:
   expected shape `https://agungvg.github.io/agentmix/`.

No paid plan is required for a public repo. The page is static evidence and
documentation only — it does not host a proxy, hold keys, or run a tunnel.

## 4. Website — Vercel alternative (free tier)

If Pages is not used, import the GitHub repo in Vercel and set the root
directory/output to `docs` as a static site. Do not add paid add-ons,
analytics, or server functions. Verify the production URL after deploy.

## 5. Forum follow-up

After code + CI + website are live and verified, post one short follow-up in
the Phase 1 thread linking the repo, green CI run, and website. Do not post
before those links actually work.
