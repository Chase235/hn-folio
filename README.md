# HN Folio

A Chrome extension that replaces Hacker News with a terminal-chic sidebar + canvas reader. Pure content script — no build step, no backend.

## Screenshots

> _Add screenshots here — drop PNGs in a `screenshots/` folder and reference them inline._

```
![Light mode feed](screenshots/light-feed.png)
![Dark mode detail](screenshots/dark-detail.png)
```

## What it does

- **Sidebar + canvas layout.** Story index on the left (top / new / best / ask / show / jobs), detail view on the right.
- **Detail view** shows title, meta, a prominent CTA to open the original article (new tab), the story body (for Ask/Show HN), a reply form if logged in, and the full comment tree.
- **Dark mode** with segmented toggle (`LIGHT ↔ DARK`), sliding pill animation, persisted to localStorage.
- **Technical terminal aesthetic.** JetBrains Mono for labels, ranks, meta. Space Grotesk for titles. Inter for body copy. Bracket syntax (`~/ story / 38123456`, `// threads`). Blinking cursor. ASCII empty state.
- **Login-aware.** Detects the HN session cookie via the original DOM before wiping. If logged in, shows an inline reply form that posts to HN's `/comment` endpoint (scrapes the HMAC token first for CSRF). Falls back to opening HN directly if the inline post fails.

## Install (unpacked)

1. Open `chrome://extensions`
2. Toggle **Developer mode** on
3. Click **Load unpacked** → select this folder
4. Visit `https://news.ycombinator.com` — original UI is replaced

To iterate: click the refresh icon on the extension card, then reload the HN tab.

## Architecture

CSS-only restyling wasn't enough for a sidebar + canvas layout, so this version takes over the tab:

1. Content script runs at `document_start`, hides `<html>` with `visibility: hidden`
2. On `DOMContentLoaded`, detect logged-in user from HN's original `.pagetop`
3. Wipe `document.body`, inject our shell
4. Fetch stories + comments from HN's public Firebase API (`hacker-news.firebaseio.com/v0`)
5. Intercept clicks, use `history.pushState` to mimic HN's URL scheme (`/item?id=X`) — so back/forward and links-in-new-tab still work
6. For replies: same-origin POST to `/comment` with scraped HMAC, cookies forwarded automatically

## Design tokens

All tokens defined as CSS custom properties at the top of `content.css`. Swap them to retheme:

| Token | Light | Dark |
|---|---|---|
| Background | `#E5F1FA` | `#212128` |
| Text | `#212128` | `#E5F1FA` |
| Accent (blueprint) | `#5A7FB5` | `#8A96A8` |
| Divider | `rgba(33,33,40,0.15)` | `rgba(229,241,250,0.15)` |

HN's orange (`#ff6600`) is preserved as a sparing accent — active indicators, hover states, error badges.

## Known limitations

- Comment fetching is recursive and capped at depth 8 — deep threads truncate
- No collapse/expand for threads yet
- No upvoting yet (requires scraping per-story `auth` tokens)
- Reply form posts directly to HN but doesn't render the new comment optimistically — it refetches the thread
- Only hijacks feed + item paths; `/login`, `/forgot`, `/submit`, `/user`, `/vote`, `/reply` render natively so HN's own flows still work

## Files

- `manifest.json` — MV3, matches `news.ycombinator.com/*`, host_permissions for Firebase API
- `content.css` — all styling, design tokens, layout, component styles
- `content.js` — routing, data fetching, rendering, event handling, reply submission

## Roadmap

- Collapse/expand threads (click user row to toggle)
- Upvote arrows (scrape auth tokens, POST to `/vote`)
- Story search (client-side filter over loaded feed)
- Keyboard nav (`j/k` stories, `enter` open, `esc` back)
- Optimistic comment rendering on reply
- "Open in new tab" behavior for sidebar stories (⌘-click)

## License

MIT — see [LICENSE](LICENSE). Fork it, retheme it, make it yours.
