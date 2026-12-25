import type { CollectionEntry } from "astro:content";
import { mediaSource } from "./media";
import { artworkDescription } from "./seo";

// Pinterest boards. Pinterest's "auto-publish from RSS" sends one feed to one board, so each board has its own feed
// at /pinterest/<board>.xml (and /pinterest.xml has every artwork). A work can sit on more than one board,
// e.g. a tea bowl is both Ceramics and Tableware.
type Artwork = CollectionEntry<"artworks">["data"];

const TABLEWARE = /\b(sake|mug|tea bowl|bowl|plate|cup|chawan|guinomi|chopsticks|cutlery|jug|lotus set)\b/i;

export const boards = {
  ceramics: {
    title: "Ceramics",
    description: "Ceramics made from local, reclaimed clay.",
    includes: (work: Artwork) => ["jacob-chan", "james-galbraith-kirkpatrick", "lucia-ocejo", "jihyun-kim", "shiro-shimizu"].includes(work.artistSlug),
  },
  tableware: {
    title: "Tableware",
    description: "Functional ware for the table, made from local, reclaimed materials.",
    includes: (work: Artwork) => TABLEWARE.test(work.title) && !/wall panel/i.test(work.title),
  },
  paintings: {
    title: "Paintings and wall works",
    description: "Paintings and wall works made with London construction clay.",
    includes: (work: Artwork) => work.tileMedium === "Painting" || work.artistSlug === "adam-weismann" || /wall panel/i.test(work.title),
  },
  sculpture: {
    title: "Sculpture",
    description: "Sculpture made from local, reclaimed materials.",
    includes: (work: Artwork) => ["zahed-tajeddin", "arran-gregory", "edie-evans", "jo-pearl"].includes(work.artistSlug)
      || (work.artistSlug === "grace-rose-watts" && work.tileMedium !== "Painting"),
  },
} as const;

export type BoardKey = keyof typeof boards;

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

export function pinterestFeed(base: URL, artworks: Artwork[], feedPath: string, title: string, description: string) {
  const items = artworks.flatMap((artwork) => {
    const image = mediaSource(artwork.cardImage || artwork.mainImage);
    if (!image) return [];
    const url = new URL(`/gallery/${artwork.id}/`, base).href;
    const imageUrl = new URL(image, base).href;
    const type = image.endsWith(".webp") ? "image/webp" : image.endsWith(".png") ? "image/png" : "image/jpeg";
    return [`    <item>
      <title>${escape(`${artwork.title} by ${artwork.artistName}`)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <description>${escape(artworkDescription(artwork))}</description>
      <enclosure url="${imageUrl}" type="${type}" length="0" />
      <media:content url="${imageUrl}" medium="image" type="${type}" />
    </item>`];
  });
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escape(`Golden Earth Studio – ${title}`)}</title>
    <link>${base.href}</link>
    <atom:link href="${new URL(feedPath, base).href}" rel="self" type="application/rss+xml" />
    <description>${escape(description)}</description>
    <language>en-gb</language>
${items.join("\n")}
  </channel>
</rss>
`;
  return new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8" } });
}
