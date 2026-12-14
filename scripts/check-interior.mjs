import assert from "node:assert/strict";
import fs from "node:fs";
import { hiddenArtworkRoutes, assertHiddenArtworksRedirect } from "./hidden-artworks.mjs";

const read = (file) => fs.readFileSync(file, "utf8");
const source = (id) => JSON.parse(read(`docs/reference/content/${id}.json`));
const data = JSON.parse(read("src/data/interior.generated.json"));
const collective = JSON.parse(read("src/data/collective.generated.json"));
const manifest = JSON.parse(read("src/data/asset-manifest.json"));
const remote = (local) => manifest.find((asset) => asset.localPath === local)?.remote;
const normalize = (text) => text.replace(/<[^>]*>/g, "").replace(/&#x([a-f\d]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, "");
// The Collective page is hidden for now (src/pages/_collective.astro, redirected to the homepage);
// its parity checks resume when the page is restored.
const collectiveHidden = !fs.existsSync("dist/collective/index.html");
const pages = Object.fromEntries(["gallery", "our-mission", ...(collectiveHidden ? [] : ["collective"])].map((slug) => [slug, read(`dist/${slug}/index.html`)]));
if (collectiveHidden) {
  assert.ok(read("public/_redirects").includes("/collective/ / 302"), "Hidden Collective page needs a redirect");
  for (const page of ["dist/index.html", "dist/gallery/index.html"]) assert.ok(!read(page).includes('href="/collective/"'), `Link to hidden Collective page: ${page}`);
}
for (const [id, slug] of [[424, "collective"], [600, "our-mission"]].filter(([, slug]) => pages[slug])) {
  const blocks = [...source(id).referenceHtml.matchAll(/<(h[1-6]|p)\b[^>]*>([\s\S]*?)<\/\1>/g)];
  for (const block of blocks) assert.ok(normalize(pages[slug]).includes(normalize(block[2])), `${slug}: missing original copy ${normalize(block[2]).slice(0, 80)}`);
  const background = data[slug === "collective" ? "collective" : "mission"].background;
  assert.ok(read(`docs/reference/styles/post-${id}.css`).includes(remote(background)), `${slug}: wrong background`);
  assert.ok(pages[slug].includes(background), `${slug}: background not rendered`);
  const mobileBackground = data[slug === "collective" ? "collective" : "mission"].mobileBackground;
  assert.ok(read(`docs/reference/styles/post-${id}.css`).includes(remote(mobileBackground)) && pages[slug].includes(mobileBackground), `${slug}: missing mobile background`);
}
assert.equal(collective.length, 9);
for (const item of collectiveHidden ? [] : collective) {
  assert.equal(remote(item.image), item.originalUrl);
  assert.ok(pages.collective.includes(`src="${item.image}"`));
  assert.ok(pages.collective.includes(`width="${item.width}" height="${item.height}"`));
  assert.ok(pages.collective.includes(item.creator));
}
const sourceCards = [...source(333).referenceHtml.matchAll(/<a href="([^"]+)">\s*<img\b[^>]*src="([^"]+)"[^>]*>[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/g)];
assert.ok(normalize(pages.gallery).includes(normalize(source(333).headings[0])));
const cards = [...data.gallery.artists, ...data.gallery.artworks];
const renderedCards = [...pages.gallery.matchAll(/<article class="reference-catalogue-card"(?: data-sold)?>([\s\S]*?)<\/article>/g)];
assert.equal(data.gallery.artists.length, 15);
assert.equal(data.gallery.artworks.length, 87);
assert.equal(cards.length, 102);
assert.equal(renderedCards.length, 102 - hiddenArtworkRoutes.size);
assertHiddenArtworksRedirect();
const expectedHovers = [...new Map([...read("docs/reference/styles/post-333.css").matchAll(/\/\* Start custom CSS for image, class: \.elementor-element-([^ ]+)[\s\S]*?background-image:\s*url\('([^']+)'\)/g)].map((m) => [m[1], m[2]])).values()];
// The Figma change deliberately appends four artists and changes Adam's medium.
// All original URLs/hovers remain covered, matched by stable destination.
// Jihyun's seated portrait from the existing home assets matches the Figma frame.
for (const [index, original] of sourceCards.entries()) {
  const href = new URL(original[1]).pathname;
  if (hiddenArtworkRoutes.has(href)) continue;
  const card = cards.find((item) => item.href === href);
  assert.ok(card, `Missing original card ${href}`);
  // Deliberate label changes from the WordPress source: Adam's medium, Alexandra's GES#1 rename,
  // Zahed's surname spelling, a distinct name for Jacob's second Ginger Jar, a lowercase "an" in Arran's title
  // and the 2026 numbering of Jihyun's Teoju series.
  const relabelled = {
    "/gallery/adam-weismann/": "Adam Weismann | Clay",
    "/gallery/alexandra-yan-wong/untitled-2025/": "Untitled (GES#1) by Alexandra Yan Wong",
    "/gallery/zahed-tajeddin/bulls-matter/": "Bull's Matter by Zahed Tajeddin",
    "/gallery/jacob-chan/ginger-jar-2/": "Ginger Jar II by Jacob Chan",
    "/gallery/arran-gregory/the-universe-was-an-egg-which-cracked/": "The Universe Was an Egg Which Cracked by Arran Gregory",
    "/gallery/jihyun-kim/teoju/": "Teoju 1 by Jihyun Kim",
    "/gallery/jihyun-kim/small-teoju/": "Mini Teoju 1 by Jihyun Kim",
  };
  const expectedLabel = relabelled[href] ?? original[3];
  assert.equal(normalize(card.label), normalize(expectedLabel));
  if (href === "/gallery/jihyun-kim/") {
    assert.equal(card.image, "/assets/images/jihyun-kim.webp");
    assert.ok(fs.existsSync(`dist${card.image}`));
  } else assert.equal(remote(card.image), original[2]);
  assert.equal(remote(card.hoverImage), expectedHovers[index]);
  const rendered = renderedCards.find((item) => item[1].includes(`href="${href}"`))?.[1];
  assert.ok(rendered, `Original card not rendered ${href}`);
  assert.ok(normalize(rendered).includes(normalize(card.label)));
  assert.ok(rendered.includes(`href="${card.href}"`) && rendered.includes(`src="${card.image}"`) && rendered.includes(`src="${card.hoverImage}"`));
  assert.ok(fs.existsSync(`dist${card.href}index.html`), `Broken catalogue route ${card.href}`);
}
for (const card of data.gallery.artists.slice(8)) {
  const rendered = renderedCards.find((item) => item[1].includes(`href="${card.href}"`))?.[1];
  assert.ok(rendered && normalize(rendered).includes(normalize(card.label)));
  assert.ok(rendered.includes(`data-media-slot="${card.image.slot}"`) && rendered.includes(`data-media-slot="${card.hoverImage.slot}"`));
  assert.ok(fs.existsSync(`dist${card.href}index.html`), `Broken new artist route ${card.href}`);
}
for (const copy of data.gallery.commission) assert.ok(normalize(pages.gallery).includes(normalize(copy)));
for (const [slug, forbidden] of [["collective", "<h1>The Collective</h1>"], ["collective", "contact-general-main"], ["gallery", "<h1>Gallery</h1>"], ["our-mission", "page-kicker"], ["our-mission", "mission-statement"]]) if (pages[slug]) assert.ok(!pages[slug].includes(forbidden));
// The original two founder portraits were replaced by one photograph of both founders.
assert.ok(pages["our-mission"].includes('src="/assets/pages/our-mission/founders.webp"'), "Missing founders photograph");
console.log((collectiveHidden ? "Collective page hidden and redirected. " : "") + "Interior parity passed: original Collective/Mission copy, 9 Collective images, retained Gallery URLs/hovers with explicit Jihyun Figma portrait override, 4 added artist cards, founders photograph, original backgrounds and commission copy.");
