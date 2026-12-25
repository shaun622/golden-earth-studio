import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { mediaSource } from "../data/media";
import { artworkDescription } from "../data/seo";

// RSS feed of every artwork on show, for Pinterest's "auto-publish from RSS": each artwork becomes a Pin
// that links back to its page, and new artworks are pinned automatically when they're added to the site.
const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

export const GET: APIRoute = async ({ site }) => {
  const base = site || new URL("https://goldenearthstudio.co.uk");
  const artworks = (await getCollection("artworks")).filter((entry) => !entry.data.hidden).map((entry) => entry.data);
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
    <title>Golden Earth Studio – Artworks</title>
    <link>${base.href}</link>
    <atom:link href="${new URL("/pinterest.xml", base).href}" rel="self" type="application/rss+xml" />
    <description>Fine art and functional ware made from local, reclaimed materials.</description>
    <language>en-gb</language>
${items.join("\n")}
  </channel>
</rss>
`;
  return new Response(body, { headers: { "content-type": "application/rss+xml; charset=utf-8" } });
};
