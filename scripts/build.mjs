import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

const FORBIDDEN = [
  /\/workspace/i,
  /stats_lock/i,
  /privacy_now/,
  /Chase publishes/,
  /\bEXCLUDED\b/,
  /not used/i,
  /webfetch/i,
  /saved:/i,
  /confirm before upload/i,
  /short_sources/i,
  /Oddsboard/i,
  /Moneyball/i,
  /\bPPDA\b/,
];

const NUMBER_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\d+/g;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const FONTS = [
  ["@fontsource/montserrat/files/montserrat-latin-800-normal.woff2", "montserrat-latin-800-normal.woff2"],
  ["@fontsource/montserrat/files/montserrat-latin-800-italic.woff2", "montserrat-latin-800-italic.woff2"],
  ["@fontsource/montserrat/files/montserrat-latin-900-normal.woff2", "montserrat-latin-900-normal.woff2"],
  ["@fontsource/source-sans-3/files/source-sans-3-latin-400-normal.woff2", "source-sans-3-latin-400-normal.woff2"],
  ["@fontsource/source-sans-3/files/source-sans-3-latin-600-normal.woff2", "source-sans-3-latin-600-normal.woff2"],
];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function assertSafeTheme(theme) {
  for (const value of Object.values(theme)) {
    if (/[;{}]|expression|url\(/i.test(String(value))) {
      throw new Error(`Unsafe theme value: ${value}`);
    }
  }
}

function assertMeasurementId(id) {
  if (!/^G-[A-Z0-9]+$/.test(id)) {
    throw new Error(`analytics.measurementId must look like G-XXXX, got ${id}`);
  }
}

function walkStrings(value, key, out) {
  if (typeof value === "string") {
    if (key !== "url") out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    if (key === "auditSources") return;
    for (const item of value) walkStrings(item, key, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, child] of Object.entries(value)) walkStrings(child, childKey, out);
  }
}

function sourceHasNumber(source, token) {
  const normalized = token.replaceAll(",", "");
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^0-9])${escaped}(?:[^0-9]|$)`).test(source);
}

function auditPage(key, page) {
  const texts = [];
  walkStrings(page, "", texts);
  const blob = texts.join("\n");
  const forbiddenHit = FORBIDDEN.find((pattern) => pattern.test(blob));
  if (forbiddenHit) {
    throw new Error(`${key} contains internal wording matching ${forbiddenHit}`);
  }
  const stems = page.auditSources?.length ? page.auditSources : [key];
  let corpus = "";
  for (const stem of stems) {
    for (const suffix of ["_stats_lock.txt", "_description.txt"]) {
      const file = path.join(root, "content/source", `${stem}${suffix}`);
      if (!fs.existsSync(file)) throw new Error(`Missing source file ${file}`);
      corpus += `\n${fs.readFileSync(file, "utf8")}`;
    }
  }
  corpus = corpus.replaceAll(",", "");
  const failures = [];
  for (const text of texts) {
    for (const token of text.match(NUMBER_RE) || []) {
      if (!sourceHasNumber(corpus, token)) {
        failures.push(`  ${token} in ${JSON.stringify(text).slice(0, 220)}`);
      }
    }
  }
  if (failures.length) {
    throw new Error(`${key} uses numbers that are not in the locked stats or description:\n${failures.join("\n")}`);
  }
}

function linkify(text) {
  const re = /https?:\/\/[^\s)]+/g;
  let html = "";
  let last = 0;
  for (const match of text.matchAll(re)) {
    html += esc(text.slice(last, match.index));
    const url = match[0];
    html += `<a href="${esc(url)}" rel="noopener noreferrer" target="_blank">${esc(url)}</a>`;
    last = match.index + url.length;
  }
  return html + esc(text.slice(last));
}

function externalLink({ href, className = "", youtubeTarget = "", html }) {
  const cls = className ? ` class="${className}"` : "";
  const ga = youtubeTarget ? ` data-youtube-target="${esc(youtubeTarget)}"` : "";
  return `<a${cls} href="${esc(href)}"${ga} rel="noopener noreferrer" target="_blank">${html}</a>`;
}

function assertNetworkUrl(url) {
  if (typeof url !== "string" || !/^https:\/\/[a-z0-9.-]+(?:\/[^\s]*)?$/i.test(url)) {
    throw new Error(`networkUrl must be an https URL, got ${url}`);
  }
}

function networkLink(site, { className = "", placement, label = "", html }) {
  const cls = className ? ` class="${className}"` : "";
  const named = label ? ` aria-label="${esc(label)}" title="${esc(label)}"` : "";
  return `<a${cls} href="${esc(site.networkUrl)}"${named} data-network-link="${esc(placement)}" rel="noopener noreferrer" target="_blank">${html}</a>`;
}

const playIcon = `<svg class="icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>`;

function renderTable(table) {
  const highlight = new Set(table.highlight || []);
  const head = table.columns.map((column) => `<th scope="col">${esc(column)}</th>`).join("");
  const body = table.rows
    .map((row) => {
      const marked = row.some((cell) => highlight.has(cell));
      const cells = row.map((cell) => `<td>${esc(cell)}</td>`).join("");
      return `<tr${marked ? ` class="is-highlight"` : ""}>${cells}</tr>`;
    })
    .join("");
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody><caption>${esc(table.caption || "")}</caption></table></div>`;
}

function renderCard(video, index) {
  const loading = index < 2 ? "eager" : "lazy";
  const badge = video.type === "short" ? "Short" : "Long";
  return `<a class="card" href="${esc(video.path)}" data-type="${esc(video.type)}">
    <div class="thumb">
      <img class="thumb-bg" src="${esc(video.thumb.src)}" alt="" width="${video.thumb.width}" height="${video.thumb.height}" loading="${loading}" decoding="async">
      <img class="thumb-fg" src="${esc(video.thumb.src)}" alt="" width="${video.thumb.width}" height="${video.thumb.height}" loading="${loading}" decoding="async">
      <span class="badge">${badge}</span>
    </div>
    <div class="card-body">
      <p class="kicker">${esc(video.page.kicker)}</p>
      <h3>${esc(video.title)}</h3>
      <p class="summary">${esc(video.page.summary)}</p>
      <p class="when"><time datetime="${esc(video.date)}">${esc(video.page.when)}</time></p>
    </div>
  </a>`;
}

function renderSections(page) {
  return page.sections
    .map((section) => {
      const paragraphs = (section.paragraphs || []).map((paragraph) => `<p>${esc(paragraph)}</p>`).join("");
      const list = section.list?.length
        ? `<ul class="facts">${section.list.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`
        : "";
      const table = section.table ? renderTable(section.table) : "";
      return `<section class="block" id="${esc(section.id)}"><h2>${esc(section.heading)}</h2><div class="prose">${paragraphs}</div>${list}${table}</section>`;
    })
    .join("");
}

function renderSources(sources) {
  return `<ol class="sources">${sources
    .map((source) => {
      const title = source.url
        ? externalLink({ href: source.url, html: esc(source.title) })
        : esc(source.title);
      const date = source.date ? ` <span class="source-date">${esc(source.date)}</span>` : "";
      return `<li><span class="source-pub">${esc(source.publisher)}</span>${title}${date}</li>`;
    })
    .join("")}</ol>`;
}

function jsonLd(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;
}

function organization(site, logoUrl) {
  return {
    "@type": "Organization",
    "@id": `${site.url}/#organization`,
    name: site.name,
    url: `${site.url}/`,
    logo: logoUrl,
    sameAs: [site.channelUrl],
  };
}

function gtagHead(measurementId) {
  return `<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=${measurementId}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', '${measurementId}');
</script>`;
}

function clickScript() {
  return `<script>
document.addEventListener("click", function (event) {
  if (typeof gtag !== "function") return;
  var youtube = event.target.closest("[data-youtube-target]");
  if (youtube) {
    gtag("event", "youtube_click", {
      youtube_target: youtube.getAttribute("data-youtube-target"),
      transport_type: "beacon"
    });
  }
  var network = event.target.closest("[data-network-link]");
  if (network) {
    gtag("event", "network_click", {
      link_url: network.getAttribute("href"),
      link_placement: network.getAttribute("data-network-link"),
      transport_type: "beacon"
    });
  }
});
</script>`;
}

function layout({ site, measurementId, title, description, canonical, path: pagePath, image, ogType, json, robots, body, preload = "" }) {
  const subscribe = `${site.channelUrl}?sub_confirmation=1`;
  const home = pagePath === "/";
  const brand = `<a class="brand" href="/"><img src="/assets/logo.jpg" alt="${esc(site.name)}" width="${site.logo.width}" height="${site.logo.height}"></a>`;
  const lockup = home ? `<h1 class="brand-lockup">${brand}</h1>` : `<div class="brand-lockup">${brand}</div>`;
  const aboutCurrent = pagePath === "/about/" ? ` aria-current="page"` : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${esc(site.theme.bg)}">
<meta name="robots" content="${robots}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(image.url)}">
<meta property="og:image:width" content="${image.width}">
<meta property="og:image:height" content="${image.height}">
<meta property="og:image:alt" content="${esc(image.alt)}">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image.url)}">
<link rel="icon" href="/assets/favicon-32.png" type="image/png" sizes="32x32">
<link rel="icon" href="/assets/favicon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/montserrat-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
${preload}
<link rel="stylesheet" href="/assets/site.css">
${gtagHead(measurementId)}
${jsonLd(json)}
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header class="site-header">
  <div class="wrap inner">
    ${lockup}
    <nav class="nav" aria-label="Primary">
      <a href="/#breakdowns">Breakdowns</a>
      <a href="/about/"${aboutCurrent}>About</a>
      ${networkLink(site, { className: "nav-network", placement: "header", label: `All sports at ${site.network}`, html: "All Sports" })}
      ${externalLink({ href: subscribe, className: "btn", youtubeTarget: "subscribe", html: `${playIcon} Subscribe` })}
    </nav>
  </div>
  <div class="header-rule"></div>
</header>
<main id="content">
${body}
</main>
<footer class="site-footer">
  <div class="wrap footer-top">
    <div>
      <p class="footer-name">Soccer in the <em>numbers</em></p>
      <p>${esc(site.tagline)}</p>
    </div>
    <nav class="footer-nav" aria-label="Footer">
      <a href="/">Home</a>
      <a href="/about/">About</a>
      <a href="/#breakdowns">Breakdowns</a>
      ${externalLink({ href: site.channelUrl, youtubeTarget: "channel", html: "YouTube" })}
      ${externalLink({ href: subscribe, youtubeTarget: "subscribe", html: "Subscribe" })}
    </nav>
  </div>
  <div class="wrap network-line">
    ${networkLink(site, { placement: "footer", html: `Part of the ${esc(site.network)} network` })}
  </div>
  <div class="wrap disclosures">
    <p>${esc(site.disclosures.ai)}</p>
    <p>${esc(site.disclosures.independence)}</p>
    <p>Probabilities on this site are model estimates, not betting advice.</p>
    <p>© ${new Date().getFullYear()} ${esc(site.name)}.</p>
  </div>
</footer>
${clickScript()}
</body>
</html>
`;
}

function renderHome(site, videos, measurementId, ogImage) {
  const counts = {
    all: videos.length,
    short: videos.filter((video) => video.type === "short").length,
    long: videos.filter((video) => video.type === "long").length,
  };
  const subscribe = `${site.channelUrl}?sub_confirmation=1`;
  const body = `<section class="hero">
  <div class="hero-frame">
    <img src="/assets/banner.jpg" alt="" width="${site.banner.width}" height="${site.banner.height}" fetchpriority="high">
    <div class="hero-shade"></div>
  </div>
  <div class="wrap hero-panel">
    <p class="eyebrow"><span>Matchups</span><span>Stats</span><span>Trends</span><span>Analysis</span></p>
    <p class="lede">${esc(site.description)}</p>
    <div class="hero-actions">
      ${externalLink({ href: subscribe, className: "btn", youtubeTarget: "subscribe", html: `${playIcon} Subscribe on YouTube` })}
      <a class="btn btn-ghost" href="#breakdowns">Latest breakdowns</a>
    </div>
  </div>
</section>
<div class="wrap filter" id="breakdowns">
  <div class="section-head">
    <div>
      <h2>Latest breakdowns</h2>
      <p>Newest first. ${counts.all} on the site.</p>
    </div>
    <div class="segmented" role="group" aria-label="Filter by length">
      <label class="seg"><input type="radio" name="kind" value="all" checked> All ${counts.all}</label>
      <label class="seg"><input type="radio" name="kind" value="short"> Shorts ${counts.short}</label>
      <label class="seg"><input type="radio" name="kind" value="long"> Long ${counts.long}</label>
    </div>
  </div>
  <div class="cards">
    ${videos.map(renderCard).join("")}
  </div>
  <p class="filter-empty empty-short">No Shorts yet.</p>
  <p class="filter-empty empty-long">No long breakdowns yet.</p>
</div>`;
  const json = {
    "@context": "https://schema.org",
    "@graph": [
      organization(site, `${site.url}/assets/logo.jpg`),
      {
        "@type": "WebSite",
        "@id": `${site.url}/#website`,
        url: `${site.url}/`,
        name: site.name,
        description: site.description,
        publisher: { "@id": `${site.url}/#organization` },
      },
      {
        "@type": "CollectionPage",
        "@id": `${site.url}/#page`,
        url: `${site.url}/`,
        name: site.name,
        description: site.description,
        isPartOf: { "@id": `${site.url}/#website` },
        mainEntity: {
          "@type": "ItemList",
          itemListElement: videos.map((video, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: video.title,
            url: `${site.url}${video.path}`,
          })),
        },
      },
    ],
  };
  return layout({
    site,
    measurementId,
    title: `${site.name} | Data-driven soccer previews`,
    description: site.description,
    canonical: `${site.url}/`,
    path: "/",
    image: { ...ogImage, alt: site.name },
    ogType: "website",
    json,
    robots: "index,follow",
    preload: `<link rel="preload" as="image" href="/assets/banner.jpg">`,
    body,
  });
}

function renderAbout(site, measurementId, ogImage) {
  const subscribe = `${site.channelUrl}?sub_confirmation=1`;
  const body = `<article class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span aria-hidden="true">/</span> <span>About</span></nav>
  <header class="piece-head">
    <p class="kicker">The channel</p>
    <h1>About Soccer in the <em class="wordmark-em">numbers</em></h1>
  </header>
  <div class="about-grid">
    <section>
      <h2>What this is</h2>
      <p>${esc(site.name)} is a faceless YouTube channel of data-driven soccer match previews and reviews. This site keeps each breakdown: the video, the key numbers, a short written version, and the sources behind them.</p>
    </section>
    <section>
      <h2>What it covers</h2>
      <p>${esc(site.coverage)}</p>
    </section>
    <section>
      <h2>How the numbers are locked</h2>
      <p>Every figure is copied from a locked stat sheet. The sheet only includes numbers read from a named public source, such as FBref, Opta Analyst, MLSsoccer.com, UEFA, ESPN, or an official club site. If a number is not in that sheet, it does not go on the page. Pages cite those sources.</p>
    </section>
    <section>
      <h2>${esc(site.network)}</h2>
      <p>This is the soccer site in a network planned under sportsinthenumbers.com. The design system is shared, so a sister site for another sport can reuse the layout and change the theme, the brand images, and the content.</p>
    </section>
  </div>
  <div class="cta-band">
    <p>New breakdowns are published on YouTube first.</p>
    ${externalLink({ href: subscribe, className: "btn", youtubeTarget: "subscribe", html: `${playIcon} Subscribe` })}
  </div>
</article>`;
  const json = {
    "@context": "https://schema.org",
    "@graph": [
      organization(site, `${site.url}/assets/logo.jpg`),
      {
        "@type": "AboutPage",
        "@id": `${site.url}/about/#page`,
        url: `${site.url}/about/`,
        name: `About ${site.name}`,
        description: site.description,
        isPartOf: { "@id": `${site.url}/#website` },
        publisher: { "@id": `${site.url}/#organization` },
      },
    ],
  };
  return layout({
    site,
    measurementId,
    title: `About | ${site.name}`,
    description: `${site.name} publishes data-driven soccer previews and reviews. Every number is locked to a public source.`,
    canonical: `${site.url}/about/`,
    path: "/about/",
    image: { ...ogImage, alt: site.name },
    ogType: "website",
    json,
    robots: "index,follow",
    body,
  });
}

function renderVideo(site, video, others, measurementId) {
  const page = video.page;
  const pageUrl = `${site.url}${video.path}`;
  const thumbUrl = `${site.url}${video.thumb.src}`;
  const typeLabel = video.type === "short" ? "Short" : "Long breakdown";
  const watch = page.watch ? ` · ${esc(page.watch)}` : "";
  const chapters = page.chapters?.length
    ? `<section class="block" id="chapters"><h2>Chapters</h2><ol class="chapters">${page.chapters
        .map((chapter) => {
          const inner = `<time>${esc(chapter.time)}</time><span>${esc(chapter.title)}</span>`;
          return `<li>${chapter.href ? `<a href="${esc(chapter.href)}">${inner}</a>` : inner}</li>`;
        })
        .join("")}</ol></section>`
    : "";
  const callout = page.callout
    ? `<aside class="callout" id="pick"><p class="kicker">${esc(page.callout.kicker)}</p><p class="callout-value">${esc(page.callout.value)}</p><p>${esc(page.callout.detail)}</p></aside>`
    : "";
  const credits = page.photoCredits?.length
    ? `<section class="block"><h2>Photo credits</h2><ul class="credits">${page.photoCredits.map((line) => `<li>${linkify(line)}</li>`).join("")}</ul></section>`
    : "";
  const related = others.length
    ? `<section class="block"><h2>More breakdowns</h2><div class="cards">${others.map((item, index) => renderCard(item, index + 2)).join("")}</div></section>`
    : "";
  const subscribe = `${site.channelUrl}?sub_confirmation=1`;
  const body = `<article class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span aria-hidden="true">/</span> <span>${esc(video.title)}</span></nav>
  <header class="piece-head">
    <p class="kicker">${typeLabel} · ${esc(page.kicker)}</p>
    <h1>${esc(video.title)}</h1>
    <p class="meta"><time datetime="${esc(video.date)}">${esc(formatDate(video.date))}</time> · ${esc(page.kickoff)} · ${esc(page.venue)}${watch}</p>
    ${page.lockedNote ? `<p class="locked-note">${esc(page.lockedNote)}</p>` : ""}
  </header>
  <div class="embed-wrap">
    <div class="embed" data-ratio="${video.type === "short" ? "short" : "long"}">
      <iframe src="https://www.youtube-nocookie.com/embed/${esc(video.videoId)}" title="${esc(video.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>
    </div>
    <p class="watch-row">${externalLink({ href: video.url, className: "btn", youtubeTarget: video.key, html: `${playIcon} Watch on YouTube` })}</p>
  </div>
  <section class="block" id="numbers">
    <h2>Key numbers</h2>
    <div class="stats">
      ${page.stats
        .map(
          (stat) => `<article class="stat"><p class="stat-value">${esc(stat.value)}</p><h3 class="stat-label">${esc(stat.label)}</h3><p class="stat-detail">${esc(stat.detail)}</p><p class="stat-source">${esc(stat.source)}</p></article>`,
        )
        .join("")}
    </div>
  </section>
  ${renderSections(page)}
  ${callout}
  ${chapters}
  ${page.signoff ? `<p class="signoff" id="signoff">${esc(page.signoff)}</p>` : ""}
  <div class="cta-band">
    <p>Watch the breakdown, and leave a score prediction on YouTube.</p>
    ${externalLink({ href: subscribe, className: "btn", youtubeTarget: "subscribe", html: `${playIcon} Subscribe` })}
  </div>
  <section class="block" id="sources"><h2>Sources</h2>${renderSources(page.sources)}</section>
  ${credits}
  ${related}
</article>`;
  const json = {
    "@context": "https://schema.org",
    "@graph": [
      organization(site, `${site.url}/assets/logo.jpg`),
      {
        "@type": "VideoObject",
        "@id": `${pageUrl}#video`,
        name: video.title,
        description: page.summary,
        thumbnailUrl: thumbUrl,
        uploadDate: video.date,
        embedUrl: `https://www.youtube-nocookie.com/embed/${video.videoId}`,
        url: video.url,
        publisher: { "@id": `${site.url}/#organization` },
      },
      {
        "@type": "Article",
        "@id": `${pageUrl}#article`,
        headline: video.title,
        description: page.summary,
        datePublished: video.date,
        dateModified: video.date,
        image: [thumbUrl],
        author: { "@id": `${site.url}/#organization` },
        publisher: { "@id": `${site.url}/#organization` },
        mainEntityOfPage: pageUrl,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${site.url}/` },
          { "@type": "ListItem", position: 2, name: video.title, item: pageUrl },
        ],
      },
    ],
  };
  return layout({
    site,
    measurementId,
    title: `${video.title} | ${site.name}`,
    description: page.summary,
    canonical: pageUrl,
    path: video.path,
    image: { url: thumbUrl, width: video.thumb.width, height: video.thumb.height, alt: video.title },
    ogType: "video.other",
    json,
    robots: "index,follow",
    body,
  });
}

function renderNotFound(site, measurementId, ogImage) {
  const subscribe = `${site.channelUrl}?sub_confirmation=1`;
  const body = `<section class="wrap page-404">
  <p class="kicker">404</p>
  <h1>That page is not on the pitch.</h1>
  <p class="lede">The link does not match a breakdown. Head back to the latest numbers.</p>
  <div class="hero-actions">
    <a class="btn" href="/">Back home</a>
    ${externalLink({ href: subscribe, className: "btn btn-ghost", youtubeTarget: "subscribe", html: "Subscribe" })}
  </div>
</section>`;
  return layout({
    site,
    measurementId,
    title: `Page not found | ${site.name}`,
    description: `That page is not on ${site.name}.`,
    canonical: `${site.url}/404.html`,
    path: "/404.html",
    image: { ...ogImage, alt: site.name },
    ogType: "website",
    json: { "@context": "https://schema.org", "@graph": [organization(site, `${site.url}/assets/logo.jpg`)] },
    robots: "noindex,follow",
    body,
  });
}

function loadVideos(site) {
  const catalog = readJson(path.join(root, "content/videos.json"));
  if (!Array.isArray(catalog) || catalog.length === 0) throw new Error("content/videos.json must be a non-empty array");
  const seen = new Set();
  const videos = catalog.map((entry, index) => {
    const { key, videoId, title, url, date, type } = entry;
    if (!key || !videoId || !title || !url || !date || !type) throw new Error(`Video entry ${index} is missing a field`);
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(key)) throw new Error(`Unsafe video key: ${key}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${key} date must be YYYY-MM-DD`);
    if (type !== "short" && type !== "long") throw new Error(`${key} type must be short or long`);
    if (!url.startsWith("https://www.youtube.com/")) throw new Error(`${key} url must be a YouTube link`);
    if (seen.has(key)) throw new Error(`Duplicate video key ${key}`);
    seen.add(key);
    const pageFile = path.join(root, "content/videos", `${key}.json`);
    const mediaFile = path.join(root, "content/media", `${key}.jpg`);
    if (!fs.existsSync(pageFile)) throw new Error(`Missing ${pageFile}`);
    if (!fs.existsSync(mediaFile)) throw new Error(`Missing ${mediaFile}`);
    const page = readJson(pageFile);
    for (const field of ["kicker", "summary", "when", "kickoff", "venue"]) {
      if (!page[field]) throw new Error(`${key} is missing ${field}`);
    }
    if (!Array.isArray(page.stats) || page.stats.length === 0) throw new Error(`${key} needs stats`);
    if (!Array.isArray(page.sections) || page.sections.length === 0) throw new Error(`${key} needs sections`);
    if (!Array.isArray(page.sources) || page.sources.length === 0) throw new Error(`${key} needs sources`);
    for (const stat of page.stats) {
      for (const field of ["value", "label", "detail", "source"]) {
        if (!stat[field]) throw new Error(`${key} has a stat missing ${field}`);
      }
    }
    for (const source of page.sources) {
      if (!source.publisher || !source.title) throw new Error(`${key} has a source missing publisher or title`);
      if (source.url && !source.url.startsWith("https://")) throw new Error(`${key} source URL must be https`);
    }
    auditPage(key, page);
    return { key, videoId, title, url, date, type, index, page, path: `/breakdowns/${key}/`, mediaFile };
  });
  videos.sort((a, b) => (a.date === b.date ? b.index - a.index : a.date < b.date ? 1 : -1));
  return videos;
}

async function writeImages(site, videos) {
  const logoFile = path.join(root, "content/brand/logo.jpg");
  const bannerFile = path.join(root, "content/brand/banner.jpg");
  if (!fs.existsSync(logoFile)) throw new Error("Missing content/brand/logo.jpg");
  if (!fs.existsSync(bannerFile)) throw new Error("Missing content/brand/banner.jpg");
  fs.mkdirSync(path.join(dist, "assets/fonts"), { recursive: true });
  fs.mkdirSync(path.join(dist, "assets/thumbs"), { recursive: true });

  let logo = sharp(logoFile).rotate();
  if (site.logoCrop) logo = logo.extract(site.logoCrop);
  const logoBuf = await logo.jpeg({ quality: 90 }).toBuffer();
  const logoMeta = await sharp(logoBuf).metadata();
  await sharp(logoBuf).toFile(path.join(dist, "assets/logo.jpg"));
  for (const [size, name] of [
    [32, "favicon-32.png"],
    [192, "favicon-192.png"],
    [180, "apple-touch-icon.png"],
    [512, "favicon-512.png"],
  ]) {
    await sharp(logoBuf)
      .resize(size, size, { fit: "contain", background: "#000000" })
      .png()
      .toFile(path.join(dist, "assets", name));
  }
  const fitted = await sharp(logoBuf).resize({ width: 860, height: 540, fit: "inside" }).toBuffer();
  await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#000000" } })
    .composite([{ input: fitted, gravity: "centre" }])
    .jpeg({ quality: 88 })
    .toFile(path.join(dist, "assets/og.jpg"));

  const bannerBuf = await sharp(bannerFile).rotate().resize({ width: 1920, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const bannerMeta = await sharp(bannerBuf).metadata();
  await sharp(bannerBuf).toFile(path.join(dist, "assets/banner.jpg"));

  for (const video of videos) {
    const buf = await sharp(video.mediaFile).rotate().resize({ width: 1280, withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer();
    const meta = await sharp(buf).metadata();
    const src = `/assets/thumbs/${video.key}.jpg`;
    await sharp(buf).toFile(path.join(dist, src));
    video.thumb = { src, width: meta.width, height: meta.height };
  }
  return {
    logo: { width: logoMeta.width, height: logoMeta.height },
    banner: { width: bannerMeta.width, height: bannerMeta.height },
  };
}

function writeCss(theme) {
  const fontCss = `@font-face{font-family:"Montserrat";font-style:normal;font-weight:800;font-display:swap;src:url("/assets/fonts/montserrat-latin-800-normal.woff2") format("woff2");}
@font-face{font-family:"Montserrat";font-style:italic;font-weight:800;font-display:swap;src:url("/assets/fonts/montserrat-latin-800-italic.woff2") format("woff2");}
@font-face{font-family:"Montserrat";font-style:normal;font-weight:900;font-display:swap;src:url("/assets/fonts/montserrat-latin-900-normal.woff2") format("woff2");}
@font-face{font-family:"Source Sans 3";font-style:normal;font-weight:400;font-display:swap;src:url("/assets/fonts/source-sans-3-latin-400-normal.woff2") format("woff2");}
@font-face{font-family:"Source Sans 3";font-style:normal;font-weight:600;font-display:swap;src:url("/assets/fonts/source-sans-3-latin-600-normal.woff2") format("woff2");}
:root{
${Object.entries(theme).map(([key, value]) => `  --${key}: ${value};`).join("\n")}
  color-scheme: dark;
}
`;
  const system = fs.readFileSync(path.join(root, "design/system.css"), "utf8");
  fs.writeFileSync(path.join(dist, "assets/site.css"), `${fontCss}\n${system}`);
  for (const [from, name] of FONTS) {
    fs.copyFileSync(path.join(root, "node_modules", from), path.join(dist, "assets/fonts", name));
  }
}

function writeText(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function checkNetworkLinks(html, site, file, errors) {
  const rel = path.relative(dist, file);
  const anchors = [...html.matchAll(/<a\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => tag.includes(`href="${site.networkUrl}"`));
  if (anchors.length < 2) {
    errors.push(`${rel} needs a header and a footer link to ${site.networkUrl}`);
  }
  const placements = new Set();
  for (const tag of anchors) {
    if (!tag.includes('rel="noopener noreferrer"') || !tag.includes('target="_blank"')) {
      errors.push(`${rel} network link is missing rel="noopener noreferrer" or target="_blank"`);
    }
    const placement = tag.match(/data-network-link="([^"]+)"/);
    if (placement) placements.add(placement[1]);
  }
  if (!placements.has("header") || !placements.has("footer")) {
    errors.push(`${rel} needs network links in the header and the footer`);
  }
  if (!html.includes(">All Sports<")) errors.push(`${rel} is missing the All Sports header link`);
  if (!html.includes(`Part of the ${site.network} network`)) {
    errors.push(`${rel} is missing the footer network credit`);
  }
}

function checkOutput(site, measurementId) {
  const htmlFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) htmlFiles.push(full);
    }
  }
  walk(dist);
  const errors = [];
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, "utf8");
    const hit = FORBIDDEN.find((pattern) => pattern.test(html));
    if (hit) errors.push(`${file} contains internal wording ${hit}`);
    if (!html.includes(measurementId) || !html.includes("googletagmanager.com/gtag/js") || !html.includes("youtube_click")) {
      errors.push(`${file} is missing Google Analytics`);
    }
    if (!html.includes('data-youtube-target="subscribe"')) errors.push(`${file} is missing a Subscribe tracking hook`);
    checkNetworkLinks(html, site, file, errors);
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
    for (const match of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const raw = match[1];
      if (raw.startsWith("https://") || raw.startsWith("http://") || raw.startsWith("mailto:")) continue;
      const hashAt = raw.indexOf("#");
      const pathPart = hashAt === -1 ? raw : raw.slice(0, hashAt);
      const hash = hashAt === -1 ? "" : raw.slice(hashAt + 1);
      if (!pathPart) {
        if (hash && !ids.has(hash)) errors.push(`${path.relative(dist, file)} missing #${hash}`);
        continue;
      }
      if (!pathPart.startsWith("/")) {
        errors.push(`${path.relative(dist, file)} has a non-root link ${raw}`);
        continue;
      }
      const clean = decodeURIComponent(pathPart.split("?")[0]);
      const disk = path.join(dist, clean);
      const ok =
        (clean === "/" && fs.existsSync(path.join(dist, "index.html"))) ||
        (fs.existsSync(disk) && fs.statSync(disk).isFile()) ||
        fs.existsSync(path.join(disk, "index.html")) ||
        (clean.endsWith("/") && fs.existsSync(path.join(dist, clean, "index.html")));
      if (!ok) errors.push(`${path.relative(dist, file)} broken link ${raw}`);
      if (hash && (clean === "/" || clean.endsWith("/"))) {
        const indexFile = clean === "/" ? path.join(dist, "index.html") : path.join(dist, clean, "index.html");
        if (fs.existsSync(indexFile) && !fs.readFileSync(indexFile, "utf8").includes(`id="${hash}"`)) {
          errors.push(`${path.relative(dist, file)} broken hash ${raw}`);
        }
      }
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return htmlFiles.length;
}

async function main() {
  const site = readJson(path.join(root, "site.config.json"));
  assertSafeTheme(site.theme);
  assertNetworkUrl(site.networkUrl);
  const measurementId = site.analytics?.measurementId;
  if (!measurementId) throw new Error("site.config.json needs analytics.measurementId");
  assertMeasurementId(measurementId);
  const videos = loadVideos(site);
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist, { recursive: true });
  const images = await writeImages(site, videos);
  site.logo = images.logo;
  site.banner = images.banner;
  writeCss(site.theme);
  const ogImage = { url: `${site.url}/assets/og.jpg`, width: 1200, height: 630 };
  writeText(path.join(dist, "index.html"), renderHome(site, videos, measurementId, ogImage));
  writeText(path.join(dist, "about/index.html"), renderAbout(site, measurementId, ogImage));
  writeText(path.join(dist, "404.html"), renderNotFound(site, measurementId, ogImage));
  for (const video of videos) {
    const others = videos.filter((item) => item.key !== video.key).slice(0, 3);
    writeText(path.join(dist, "breakdowns", video.key, "index.html"), renderVideo(site, video, others, measurementId));
    const html = fs.readFileSync(path.join(dist, "breakdowns", video.key, "index.html"), "utf8");
    if (!html.includes(`data-youtube-target="${video.key}"`)) {
      throw new Error(`${video.key} page does not track its YouTube link`);
    }
  }
  const newest = videos[0].date;
  const urls = [
    ["/", newest],
    ["/about/", newest],
    ...videos.map((video) => [video.path, video.date]),
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([loc, lastmod]) => `  <url><loc>${site.url}${loc}</loc><lastmod>${lastmod}</lastmod></url>`).join("\n")}
</urlset>
`;
  writeText(path.join(dist, "sitemap.xml"), sitemap);
  writeText(path.join(dist, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);
  writeText(path.join(dist, "CNAME"), `${site.domain}\n`);
  const pages = checkOutput(site, measurementId);
  console.log(`Built ${pages} pages for ${site.domain}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
