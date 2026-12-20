# Evidara Media Pipeline — plan

**Status:** P1 shipped (schema + license matrix + allowlist) · P2 keyless shipped (Wikimedia + Internet Archive, live) · P2-keyed scaffolded (YouTube + Podcast Index Worker endpoints + frontend adapters, off until the owner sets the keys) · P3 hub shipped · Credits/legal page shipped (#attribution) · Per-item notes + "add to Mind tree" shipped (on-device; a clip lands as a `note` node, never a study)
**Scope:** a holistic "Watch & listen" layer (video + audio) across strength & conditioning,
physiotherapy & rehab, sports medicine, sports / orthopaedic surgery, sports nutrition, recovery and
anatomy — pullable per topic and woven into the Study guide and PICOS map. Built on the existing stack
(static GitHub Pages frontend + free Cloudflare Worker backend). No Meridian; the AI stays separate.

## 0. The reframing that shapes everything
You **cannot** legally scrape-and-re-host "all video" from YouTube or most podcasts. YouTube's Terms
forbid bulk download and automated access outside its API; most podcast audio is copyrighted (the RSS
feed grants playback, not redistribution). So this is **not** a scraper that copies everything — it is a
**license-aware federated media index**:

- **Index** everything we are allowed to (metadata via each source's API / feed).
- **Embed or stream from the source** where that is the permitted mode (YouTube IFrame; podcast enclosure).
- **Download and re-host only genuinely open-licensed media** (CC BY / public domain), verified at the
  primary source — the same bar every data source in this project has had to clear.

This is lawful *and* better: always current, no takedowns, full attribution.

## 1. Sources & license matrix (the heart of it)

| Source | How we fetch | What we may do | Transcript |
|---|---|---|---|
| **YouTube** (standard) | Data API v3 (key, server-side) | index + **embed via official IFrame** + link | ✗ (API caption download is owner-only; scraping = ToS breach) |
| **YouTube** (CC-BY) | Data API (`license=creativeCommon`) | embed + link (re-host allowed, embed preferred) | ✗ same restriction |
| **Podcasts** | RSS / Podcast Index API (free) | index + link; optionally **stream the publisher's enclosure** (never re-host/cache) | ✓ only if feed ships `<podcast:transcript>` |
| **PMC open-access supplementary video** | Europe PMC / PMC OA API | **download + re-host** (CC BY) | from the article |
| **Wikimedia Commons** | Commons API | download + re-host (CC / PD) | file description |
| **Internet Archive** | IA API | per-item — re-host only PD/CC, verified | sometimes |
| **Zenodo / figshare / OSF** | their APIs | per-item CC, verified | sometimes |
| **Public-domain gov** (NIH, CDC) | direct | download + re-host | sometimes |

**Rule:** re-host **only** items verified CC/public-domain at the primary source; everything else is
embed or link. A license badge on every item.

## 2. Architecture (fits the current stack)
- **Frontend** — a `#media` hub (video + audio) reusing Evidara's cards/chips/filters: search, topic
  filter, source filter, **license filter**, a player (YouTube IFrame for video, `<audio>` for podcast
  enclosures), a transcript panel where available, attribution + license badge, and
  "➕ Add to Mind tree / Study guide".
- **Backend** — extend the Cloudflare Worker with per-source adapters that normalise to one record
  shape; **API keys stay server-side**; cache in Cloudflare KV to respect quotas. Curated allowlist of
  trusted channels/shows (committed JSON — see `data/media/allowlist.json`).
- **Ingest pipeline** — a scheduled job (Cloudflare Cron, free — or the `\crewai-lmstudio\` scheduled-task
  pattern that survives sessions): per curated-source × topic, pull new items → normalise →
  **license-tag** → write a **gzipped per-topic index** (same mechanism as the PICOS public library).
  CC/PD downloadables optionally fetched to **R2** (not the Pages repo — the site is near its 1 GB limit).

## 3. Normalised media record
See `js/media.js` for the live schema. Shape:

```js
{ id, source, kind:'video'|'audio', title, creator, published, duration, thumb,
  topics:[], url, embed, stream,                    // embed XOR stream XOR download
  license:{code,name,url,verified}, action:'embed'|'link'|'stream'|'download',
  transcript:{available, source, url|text}, attribution, provenance, at }
```

`normalizeRecord()` is conservative: it never sets `download`/`embed` unless the source **and** the
verified license allow it; an unverified license falls back to link/stream only.

## 4. Phases
- **P0 — Decisions (owner):** re-host vs index-only; where media files live; which sources in.
- **P1 — Schema + license matrix + starter allowlist.** ← *this step* (`js/media.js`, `data/media/allowlist.json`). No keys, no locked decisions.
- **P2 — Worker adapters:** YouTube + Podcast Index + PMC + Internet Archive + Wikimedia; normalise; KV cache; license tagging. (Needs YouTube + Podcast Index keys — owner's accounts.)
- **P3 — `#media` hub:** search, topic/source/license filters, player, transcript panel, badges, add-to-tree.
- **P4 — Ingest:** scheduled pull → gzipped per-topic index; optional CC/PD fetch to R2.
- **P5 — Integration:** a "📺 Watch & listen" section in the Study guide and PICOS per topic.
- **P6 — Hardening:** quota handling, cross-source dedupe, dead-link checks, license re-verification, empty/offline states.

## 5. Guardrails (non-negotiable)
- No bulk download / scraping of YouTube or any ToS-prohibiting source — embed + link only.
- Re-host only verified CC/PD media; license checked at the primary source, not a search summary.
- No paywalled redistribution. Transcripts only where the publisher supplies them.
- Any "ask about this video" uses **only** the publisher-provided transcript as the source
  (grounded, cited) — never generates medical claims, no Meridian. AI stays separate.
- Attribution + license badge on every item; keys server-side; no user personal data sent to source
  APIs; respect quotas (cache).

## 6. Open decisions (gate P0 / P2)
1. **Re-host or index-only?** Recommendation: index + embed/stream, re-host **only** CC/PD — to **R2**, not the Pages repo.
2. **Backend keys** — OK to obtain a **YouTube Data API** key and a **Podcast Index** key? (Owner's accounts; everything else is keyless.)
3. **Placement** — standalone `#media`, per-topic section in Study guide/PICOS, or both (recommend both).
4. **Podcast audio** — in-app streaming of the publisher's enclosure (convenient, mild grey area) vs link-only (safest)?
5. **Allowlist** — approve / edit the proposed starter list in `data/media/allowlist.json`.
