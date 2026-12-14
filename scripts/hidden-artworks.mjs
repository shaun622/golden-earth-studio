import fs from "node:fs";

// Artworks marked `hidden: true` are temporarily off the site: no page, card, search entry or sitemap
// URL, and their address redirects to the artist. Audits skip them until the flag is removed.
export const hiddenArtworkRoutes = new Set(
  fs.readdirSync("src/content/artworks", { recursive: true })
    .filter((file) => String(file).endsWith(".md"))
    .map((file) => fs.readFileSync(`src/content/artworks/${file}`, "utf8"))
    .filter((text) => /^hidden: true$/m.test(text))
    .map((text) => `/gallery/${text.match(/^id: "([^"]+)"/m)[1]}/`),
);

export function assertHiddenArtworksRedirect() {
  const redirects = fs.readFileSync("public/_redirects", "utf8");
  for (const route of hiddenArtworkRoutes) {
    if (fs.existsSync(`dist${route}index.html`)) throw new Error(`Hidden artwork still has a page: ${route}`);
    if (!redirects.includes(`${route} `)) throw new Error(`Hidden artwork needs a redirect: ${route}`);
  }
}
