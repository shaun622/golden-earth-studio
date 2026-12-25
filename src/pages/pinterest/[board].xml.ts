import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { boards, pinterestFeed, type BoardKey } from "../../data/pinterest";

export function getStaticPaths() {
  return Object.keys(boards).map((board) => ({ params: { board } }));
}

export const GET: APIRoute = async ({ params, site }) => {
  const board = boards[params.board as BoardKey];
  const artworks = (await getCollection("artworks")).filter((entry) => !entry.data.hidden).map((entry) => entry.data).filter(board.includes);
  return pinterestFeed(site || new URL("https://goldenearthstudio.co.uk"), artworks, `/pinterest/${params.board}.xml`, board.title, board.description);
};
