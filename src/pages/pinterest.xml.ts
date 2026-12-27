import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { pinterestFeed } from "../data/pinterest";

// Every artwork on show, for a single "all artworks" Pinterest board. The per-type boards are in /pinterest/.
export const GET: APIRoute = async ({ site }) => {
  const artworks = (await getCollection("artworks")).filter((entry) => !entry.data.hidden).map((entry) => entry.data);
  return pinterestFeed(site || new URL("https://goldenearthstudio.co.uk"), artworks, "/pinterest.xml", "Artworks", "Fine art and functional ware made from local, reclaimed materials.");
};
