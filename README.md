# Soccer In The Numbers

Static site for the [Soccer In The Numbers](https://www.youtube.com/channel/UC2pdjD7HDV27K5sRl4hFGRA) YouTube channel. It publishes at [soccer.sportsinthenumbers.com](https://soccer.sportsinthenumbers.com).

The channel is faceless and data-driven: match previews and reviews for MLS and the biggest international games. Every number on the site is copied from a locked stat sheet and cited to a public source. Pages do not invent stats.

## Develop

```bash
npm install
npm run build
npm run preview
```

`npm run build` writes the site to `dist/`. It fails if a published number is not in that video's stats lock or YouTube description, or if a page contains internal notes (file paths, production wording, excluded claims). `npm run preview` serves `dist/` at `http://127.0.0.1:4173`.

## Add a video

The site is generated. Adding a breakdown is one catalog entry plus that video's data file, then a rebuild.

1. Add an object to `content/videos.json`:

```json
{
  "key": "2026-12-20_example",
  "videoId": "xxxxxxxxxxx",
  "title": "Public video title",
  "url": "https://www.youtube.com/watch?v=xxxxxxxxxxx",
  "date": "2026-12-20",
  "type": "short"
}
```

`type` is `short` or `long`. `date` is `YYYY-MM-DD`. The home page lists videos newest first. Same-day entries keep file order, with later entries treated as newer.

2. Add `content/videos/<key>.json`. This is the page. Use only numbers and claims from the stats lock and the public description. Do not copy internal notes, file paths, production notes, or anything marked excluded. Shape:

```json
{
  "kicker": "Competition · round",
  "summary": "One or two sentences for the card and the meta description.",
  "when": "Sat Dec 20 · 4:00 PM PT",
  "kickoff": "Sat Dec 20, 2026, 4:00 PM PT",
  "venue": "Stadium, City",
  "lockedNote": "Key numbers locked Dec 19, 2026. Team news can change before kickoff.",
  "signoff": "The question you ask viewers to answer in the comments.",
  "stats": [
    { "value": "2-1", "label": "What the number is", "detail": "The sentence behind it.", "source": "Opta Analyst" }
  ],
  "sections": [
    { "id": "form", "heading": "Form", "paragraphs": ["Short breakdown drawn from the lock."] }
  ],
  "sources": [
    { "publisher": "Opta Analyst", "title": "Article title", "date": "Dec 19, 2026", "url": "https://example.com/story" }
  ]
}
```

Optional fields: `watch` (a broadcaster), `list` and `table` on a section, `callout`, `chapters`, `photoCredits`, and `auditSources` (other keys whose lock and description also count, used when a long video extends a Short).

3. Add the 1280×720 thumbnail as `content/media/<key>.jpg`. A vertical Short thumbnail is fine. The card frames it without cropping the type off.
4. Add the audit copies `content/source/<key>_stats_lock.txt` and `content/source/<key>_description.txt`. These files are not published. The build checks every number on the page against them.
5. Run `npm run build`.

Home, the breakdown page, the sitemap, and the Open Graph tags update from that entry. Google Analytics is already in the shared layout, and the new page's YouTube link is tracked with the video key.

## Brand

`content/brand/logo.jpg` is the official channel avatar. The build trims the black margin (see `logoCrop` in `site.config.json`) and uses it for the header, the favicon set, the apple touch icon, and the default Open Graph image. `content/brand/banner.jpg` is the live channel banner and the home hero. Do not redraw the logo or shift its colors.

The palette is sampled from that logo and set in `site.config.json`:

| Token | Hex | Use |
| --- | --- | --- |
| bg | `#000000` | Page background |
| surface | `#001d35` | Cards and panels |
| accent | `#009cfb` | Electric blue, the ball |
| highlight | `#00bffe` | Cyan, the word NUMBERS |
| glow | `#07f1ff` | Top of the ball gradient |
| text | `#ffffff` | Body text |

Headings use Montserrat at 800 and 900. Italic 800 is reserved for accents, the same job the italic NUMBERS word does in the logo.

## Design system

`design/system.css` and `scripts/build.mjs` are sport-agnostic. A sister site (nba, nfl, and the rest of sportsinthenumbers.com) can copy this repo, then change `site.config.json`, the brand images, and the content folder. Colors are CSS variables. The home grid, video pages, About page, sitemap, and robots file are all generated.

## Analytics

Google Analytics 4 is on every page. The measurement ID lives in one place: `analytics.measurementId` in `site.config.json` (currently `G-KB3T75MGP6`). The shared layout prints the standard gtag.js snippet into `<head>`, so a new page gets it with no extra markup.

Clicks on YouTube and Subscribe links send a `youtube_click` event. The parameter is `youtube_target`:

- `subscribe` on Subscribe links
- the video key, such as `2026-12-12_che_mci`, on a Watch on YouTube link
- `channel` on the footer link to the channel home

## Deploy

GitHub Actions (`.github/workflows/pages.yml`) builds `dist/` and deploys it to GitHub Pages on every push to `main`. In the repo settings, set Pages → Build and deployment → Source to **GitHub Actions**.

`CNAME` at the repo root, and again inside `dist/`, is `soccer.sportsinthenumbers.com`. Point the DNS CNAME for `soccer` at the GitHub Pages host.

## What a page includes

Each breakdown page embeds the YouTube video through `youtube-nocookie.com`, shows the key numbers as stat cards, a short written breakdown, the sources, and Subscribe links. The home page is a hero plus a newest-first grid with an All / Shorts / Long filter that works without JavaScript. About, `sitemap.xml`, `robots.txt`, Open Graph, Twitter cards, and schema.org `VideoObject` and `Article` markup are generated.

The footer states that the videos use AI narration and AI visuals, and that this is an independent fan analysis site, not affiliated with any league or club.
