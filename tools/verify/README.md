# Client-side verification (`tools/verify`)

Headless-Chromium checks that drive the **real** site modules (`js/*.js`) and assert behaviour,
independent of any backend key. Used to prove the client half of a feature is correct before the
owner deploys the Worker / sets a key.

- `cdp.mjs` — a tiny DevTools-protocol driver (launches its own headless Chromium, `evaluate()` /
  `navigate()` helpers, collects uncaught page errors, auto-accepts dialogs). Node 18+, no deps.
- `media_verify.mjs` — the full suite for the **"Watch & listen" (`#media`)** tasking and its ties
  into Mind trees and the study guide (25 checks).

## Run

Start a static server at the **site root** first (any will do), then point the suite at it:

```bash
# from E:/medresearch/site
python -m http.server 8791            # or any static server at the repo root
BASE_URL=http://localhost:8791 CHROME="<path to chrome/chromium>" node tools/verify/media_verify.mjs
```

Exit code `0` = all checks passed; `1` = at least one failed (CI-friendly). Each check prints
`PASS`/`FAIL` with the observed values.

### Env

| var | default | meaning |
|---|---|---|
| `BASE_URL` | `http://localhost:8791` | where the static server serves the site root |
| `CHROME` | a local Playwright Chromium path | Chromium/Chrome binary |
| `CDP_PORT` | `9393` | remote-debugging port |
| `PROFILE` | a fresh temp dir | user-data-dir |

## What `media_verify.mjs` covers

| # | Shipped task | What it asserts |
|---|---|---|
| 7 | YouTube-only hub | request is built from `CONFIG.apiUrl` → `/media/youtube` with the right params; a live `items[]` response normalizes to `youtube` / youtube-nocookie embed and is **never re-hostable (even CC)**; disabled/error/network-throw all return 0 records without crashing; a card + player render correctly; a live `run()` fills the grid; the key-off state shows the fallback + YouTube link-out |
| 2 | Curated channels | every YouTube entry in `data/media/allowlist.json` is grouped sport/learning, has a resolved `UC…` channel id, and is `idVerified`; the hub renders the cards in two groups |
| 6 | One merged store | re-noting a clip upserts a single node and edits in place; a clip note lives in `evd:trees` with **no legacy `evd:media:notes` key**; `clipSaved` reflects the store and remove clears it |
| 3,5 | Notes in the study guide | the "Your notes & saved clips" section (`#g-notes`) renders a saved clip; the jump-to-notes `guidescroll` hint is consumed |
| 4,5 | Study-guides hub chip | a scanned topic's card shows a clickable "📝 N note(s)" button; clicking it opens that topic's guide at the notes section |
| 8 | Attribution page | the "Watch & listen" group lists YouTube first as **Live** and the open-media sources as not-live |

Plus a final check that **no uncaught page errors** occurred across the whole run.

> These run fully offline — the Worker is stubbed in-page, so a live key/deploy is **not** required.
> The suite seeds its own localStorage / IndexedDB fixtures and resets between groups.
