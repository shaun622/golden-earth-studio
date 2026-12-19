import type { APIRoute } from "astro";
export const GET: APIRoute = ({ site }) => new Response(`User-agent: *\nAllow: /\nDisallow: /studio/\nSitemap: ${new URL("/sitemap.xml", site || "https://goldenearthstudio.co.uk").href}\n`, { headers: { "content-type": "text/plain; charset=utf-8" } });
