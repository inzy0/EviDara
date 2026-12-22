# Evidara backend (API)

One Cloudflare Worker on the **free plan**. It provides:

- **Accounts:** Google sign-in (the ID token is checked with Google and must match your client ID), sessions, and roles (member, verified member, admin).
- **Profiles:** unique Evidara IDs, issued and kept unique by the server.
- **Verification:** requests with private proof documents that only admins can open, and an admin approve/reject flow.
- **Publishing:** submit, admin review, publish. The Evidara track gets `EVD-YYYY-NNNNN` Article IDs. Images move to file storage.
- **Discussion threads:** anyone can read; verified members can post; replies supported; patient-identifier screen on the server.
- **Social:** likes with counts and a "Top liked" list, follows, and library sync across devices.
- **Shared videos per article:** verified uploaders, streamed with range requests, up to 95 MB each.
- **AI illustrations:** FLUX.1 schnell on Workers AI, with per-user, per-network and site-wide daily limits.

| Resource | Cloudflare product | Free allowance (checked 2026-11-27) |
|---|---|---|
| API | Workers | 100,000 requests/day |
| Database | D1 | 5 GB, 5M rows read/day, 100k rows written/day |
| Files (images, videos, documents) | R2 | 10 GB-month, free egress |
| AI images | Workers AI | 10,000 neurons/day |

## Tested

- `api_test.mjs` drives every endpoint on Cloudflare's local runtime (wrangler 4.20.0): 60/60 pass.
- A full browser test runs the real site against the local backend: sign-in, server ID, verification with a document, admin approval, publishing a completed study through the form, Article ID, discussion, likes and Top liked, shared video upload, AI images, library sync, and an anonymous visitor seeing the published study in the feed, reels, podcasts and People.

## Go live (about 20 minutes, free)

You need: a free Cloudflare account, a Google Cloud project (free) and Node.js.

1. **Google sign-in client.** In Google Cloud Console → APIs & Services → Credentials, create an *OAuth client ID* of type *Web application*. Under *Authorised JavaScript origins*, add `https://inzy0.github.io`. Copy the client ID.
2. **Cloudflare.** Run `npm i -g wrangler`, then `wrangler login`. In this `worker/` folder:
   ```
   wrangler d1 create evidara              # paste the printed database_id into wrangler.toml
   wrangler r2 bucket create evidara-files
   wrangler d1 execute evidara --remote --file=schema.sql
   wrangler secret put ADMIN_EMAILS        # your admin email(s), comma-separated
   ```
   In `wrangler.toml`, set `GOOGLE_CLIENT_ID` to the client ID from step 1.
3. **Deploy:** run `wrangler deploy`. It prints the API URL, e.g. `https://evidara-api.<you>.workers.dev`.
4. **Connect the site.** In `js/config.js`, set `apiUrl` to that URL and `googleClientId` to the client ID, then commit. The site switches to live mode, with accounts, verification, shared discussion, likes, videos and AI for everyone.
5. Sign in with your admin email. The **Admin portal** opens with live counts.

## Watch & listen (`#media`) — built-in YouTube

The `#media` hub is a **built-in, free, education-first YouTube learning hub**. Everything plays in YouTube's own privacy player (youtube-nocookie) — embed-and-link only, nothing downloaded or re-hosted. It works in three tiers, each needing less than the last:

- **Tier 1 — in-built playback, works today with NO backend and NO key.** Press "Play in Evidara" on any curated channel and its latest uploads play right inside the hub. This uses the channel's public **uploads playlist** (`UU…`, derived from its verified `UC…` id) embedded in the privacy player — no API key, no Worker, no owner action. Live on GitHub Pages now.
- **Tier 2 — individual, noteable videos: needs only a Worker deploy (still NO API key).** The Worker's `GET /media/ytfeed?channel=UC…` reads the channel's public RSS feed and returns its recent videos, so each appears as a card the reader can play in-site, note into a Mind tree, and run "Find the research" on. Deploy the Worker (below) and this lights up — no Google key required.
- **Tier 3 — free-text YouTube search across all of YouTube: optional, needs the API key.** Only this tier needs `YOUTUBE_API_KEY`; the hub is fully usable without it.

`js/config.js` already points `apiUrl` at the Worker, so there is **no frontend or config change** for any tier — the only variables are a Worker deploy (Tier 2) and the key (Tier 3).

The client half is verified independent of the key (request is built from `CONFIG.apiUrl`, live `items[]` render correctly, YouTube is never re-hosted even when CC, and all off/empty/error paths degrade cleanly with no page errors).

### YouTube Data API v3 — `GET /media/youtube`

The key is free, created in **your own** Google account, and stored only as a Worker secret — it never touches the browser bundle or the repo. The endpoint answers `{ "items": [], "disabled": true }` until the key is set. Query params: `q` (search term), `topics`, `max`, `order`; optional `cc=1` (Creative-Commons videos only) and `channel=<id>` (one channel's recent uploads, used by the curated-channel cards). `safeSearch=strict` always. Used under the [YouTube API Services Terms](https://developers.google.com/youtube/terms/api-services-terms-of-service).

1. **Create the key (your Google Cloud account).** console.cloud.google.com → create/select a project → *APIs & Services → Library* → enable **YouTube Data API v3** → *Credentials → Create credentials → API key*. Copy it. (Recommended: *Restrict key* → restrict to YouTube Data API v3.)
2. **Store it + deploy (your Cloudflare account).** From a terminal where you can open a browser, in this `worker/` folder:
   ```
   npm i -g wrangler        # if not already installed
   wrangler login           # opens a browser; authenticates YOUR Cloudflare account
   wrangler secret put YOUTUBE_API_KEY   # paste the key when prompted — goes straight to Cloudflare
   wrangler deploy          # ships /media/youtube
   ```
3. **Done.** No code change — the endpoint lights up on the next request (results edge-cache 30 min) and the hub is live for all visitors. `MEDIA_PER_IP` (default 2000/day per network) caps use.

### Podcasts — `GET /media/podcasts` (optional, not shown in the hub yet)

The podcast adapter and attribution exist, but the current hub is YouTube-only, so this stays off until a later open-media stage. To enable the endpoint anyway: free developer key + secret from api.podcastindex.org, then
```
wrangler secret put PODCASTINDEX_KEY
wrangler secret put PODCASTINDEX_SECRET
wrangler deploy
```
Show-level results that link to the publisher's own page; no audio is re-hosted.

### Shared channel curation — `GET` / `PUT /media/channels`

The Podcasts page "Channels" section (channels split into admin-defined **divisions**, with admin badges) can be curated once and shown to **every** visitor, instead of living only in each person's browser.

- `GET /media/channels` — **public.** Returns `{ channels: [...] | null, categories: [...] | null, updatedAt }`. `null` means nothing has been saved yet, so the site uses its built-in seed list and the four default divisions. (Back-compat: rows written by the earlier version stored a bare channels array; the GET unwraps either shape.)
- `PUT /media/channels` — **admin only** (owner or any admin). Body `{ channels: [...], categories: [{id,name},...] }`; the worker validates each channel to the keyless embed model (Spotify ids, YouTube `UC…` ids, the Evidara tile; badges sanitised), validates each division id as a slug and caps the set (always guaranteeing the `general` fallback), snaps each channel's division to a known id, and stores `{channels, categories}` as one JSON row in an `app_settings` table (auto-created).

Divisions are fully admin-controlled from the page: the four seeded ones (Sports, Physiotherapy, Healthcare, More) can be renamed, reordered and removed, and new ones added — so Spotify shows can be split into any domains the owner wants.

A Spotify **show** channel may also carry an optional `feed` (a public podcast RSS URL). It pins the feed used by the in-site episode list (see below); leave it empty for auto-matching.

### In-site podcast episodes — `GET /media/podrss` (keyless)

Spotify's embed only shows a show's *latest* episode. To browse and play the **whole back catalogue in-site**, we match a show to its public podcast RSS feed and play each episode's own audio enclosure (full length, no login, no ads injected by us). Keyless end to end:

- `GET /media/podrss?feed=<rss-url>` — fetches + parses that RSS feed (feeds usually lack CORS, so the Worker proxies) and returns `{ show: {title,image,feedUrl,itunesId}, episodes: [{title,date,duration,audio,type,image,link,desc}], count }`. Rate-limited per network, edge-cached an hour. Only episodes with a playable audio enclosure are returned.
- `GET /media/podrss?q=<show-name>` — same, but first resolves the feed via Apple's free iTunes Search API server-side. **Apple rate-limits (429) the shared Cloudflare egress IP**, so this is a *fallback*: the browser normally resolves the feed itself (iTunes sends `Access-Control-Allow-Origin: *`, and the visitor's own IP isn't throttled) and calls `?feed=` here. An admin can also pin an exact feed per show (the channel `feed` field above) to correct a wrong name-match.

No key, no secret — ships with `wrangler deploy`.

### Add any podcast — Apple Podcasts, RSS, or another app — `GET /media/podresolve` (keyless)

A channel can now be a **generic `podcast`** (type `podcast`, identified by its RSS `feed`), not just a Spotify embed. The owner pastes an **Apple Podcasts link**, a **direct RSS feed URL**, **another app's share link** (Pocket Casts, Overcast, Castbox, Amazon/Google), or just the **show name**, and it becomes a card that plays the episode's own audio in-site (via `/media/podrss`). Resolution is keyless:

- Apple links and plain names resolve in the **browser** via Apple's iTunes Search/Lookup (CORS, un-throttled visitor IP).
- `GET /media/podresolve?url=<page>` is the fallback for pages the browser can't read (no CORS): the Worker fetches the page server-side and returns `{ feed, title, image, source }` by extracting an RSS `<link>`, an Apple id (→ iTunes lookup), or a visible feed URL. Rate-limited, edge-cached a day.

The `PUT /media/channels` validator accepts the `podcast` type (requires an `https` `feed`; stores `image` + `source`).

The frontend already uses it: on load it reads the shared list (falling back to the local/seed list if the route or server isn't reachable), an admin's add/remove/re-badge/re-order/drag/division change saves back automatically, and if the shared list is still empty the admin's own device seeds it once. **It needs only a `wrangler deploy`** (no key, no secret, no schema step — the table is created on first write):
```
cd worker
wrangler deploy
```
If the route is ever unreachable the site silently keeps the per-browser list — nothing breaks.

## Daily research brief (`#briefs`) — auto-generated, cited sports-science digest

One cited digest per day, grounded in **real Europe PMC studies** — never AI-invented facts. A **Cron Trigger** (`[triggers] crons = ["0 2 * * *"]` in `wrangler.toml`, 02:00 UTC / 07:30 IST) fires the Worker's `scheduled` handler, which builds that day's brief. **107 topics** across sixteen divisions — sports physiotherapy, sports performance, technique & learning, sports medicine & surgery, biomechanics, sports technology, nutrition & supplements, sports psychology, sport-specific drills, para-sport & adaptive, individual sports (golf, weightlifting, gymnastics, rowing, climbing, distance running, track & field, combat sports), extreme & action sports (surfing, skateboarding, mountain biking, BMX, parkour, freediving, equestrian, motorsport), winter sports (alpine/cross-country skiing, snowboarding, ice hockey, figure/speed skating), team & field sports (rugby, volleyball, cricket, field hockey, baseball, handball), racquet & precision sports (badminton, squash, table tennis, archery/shooting), and endurance & multisport (triathlon, ultra-endurance) — rotate ~4 days each, then reshuffle (a ~428-day cycle). Add topics by appending to `BRIEF_TOPICS` (each: `div`, `slug`, `title`, `q` Europe PMC query, `kw` keyword guard). Everything runs on the free plan (D1 + Workers AI + R2); no owner machine, no paid keys.

How a brief is built (`generateBrief` → `briefs` D1 table):
- Picks the day's topic (`briefPlan`), queries **Europe PMC** ranked by relevance within a recent window, and keeps only papers that pass a per-topic **keyword guard** (so a loosely-matching but off-topic study never lands in the digest). Each paper's "finding" is **quoted** from its own abstract (HTML stripped, conclusion/results preferred) — not paraphrased.
- `"Evidara's take"` is a short, clearly-labelled editorial note from a **free open-weight AI** (Workers AI `gpt-oss`), grounded only in those abstracts. Best-effort; a brief publishes without it.
- A hero image comes from free Workers AI **FLUX.1 schnell** (→ R2 under `pub/briefs/<slug>.jpg`), with a monthly-byte budget guard (`BRIEF_IMG_MONTHLY`, default 60 MB/mo — well under the owner's 500 MB ceiling). Best-effort.
- Never publishes an empty/thin brief: fewer than 2 real sourced findings → it skips that day.

Routes:
- `GET /briefs?limit=N` — public JSON list (newest first) for the site surface.
- `GET /brief/<slug>` — **server-side-rendered, indexable HTML** article (canonical, Open Graph, Twitter card, JSON-LD `Article` + citations). `?format=json` returns the data.
- `GET /sitemap.xml` — the briefs' static URLs for search engines.
- `POST /brief/run` — generate / refresh (body `{date?, force?}`). Needs an admin `moderate` session **or** `?key=<BRIEF_KEY>` (optional secret for a manual/cron trigger).
- `DELETE /brief/<slug>` — soft-delete (admin `moderate`); the site's owner review queue uses this.

Needs only `wrangler deploy` (the `briefs` table is created on first use). The cron is registered by the deploy. No schema step. Optional: `wrangler secret put BRIEF_KEY` to allow keyed manual triggers.

## Notes

- `DEV_LOGIN` and `MOCK_AI` are for local testing only. Never set them in production.
- Admin emails are a secret, so they never appear in the public repository.
- Before launch, read Black Forest Labs' terms for FLUX.1 schnell, which Cloudflare links from its model page.
- Moderation: admins can delete any comment or video. Rejected posts go back to the author with your note.
