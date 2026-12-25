// Search engine helpers: page descriptions and schema.org structured data (JSON-LD) for Google.
import type { CollectionEntry } from "astro:content";
import { mediaSource } from "./media";

export const SITE = "https://goldenearthstudio.co.uk";
export const TAGLINE = "Conscious art gallery in London representing fine art and functional ware made from local, reclaimed materials. Bespoke artworks for interiors by commission.";

const absolute = (path: string | undefined) => (path ? new URL(path, SITE).href : undefined);

export const organization = {
  "@type": "ArtGallery",
  "@id": `${SITE}/#organization`,
  name: "Golden Earth Studio",
  url: `${SITE}/`,
  logo: `${SITE}/favicon-192.png`,
  image: `${SITE}/assets/images/hero-fallback.webp`,
  description: TAGLINE,
  email: "info@goldenearthstudio.co.uk",
  areaServed: "GB",
  sameAs: ["https://www.instagram.com/goldenearthstudio/", "https://uk.pinterest.com/goldenearthstudio/", "https://www.linkedin.com/company/golden-earth-studio/"],
};

export const website = {
  "@type": "WebSite",
  "@id": `${SITE}/#website`,
  name: "Golden Earth Studio",
  url: `${SITE}/`,
  publisher: { "@id": `${SITE}/#organization` },
};

type Artwork = CollectionEntry<"artworks">["data"];
type Artist = CollectionEntry<"artists">["data"];
type Article = CollectionEntry<"journal">["data"];

/** A price Google can read, e.g. "£2,200" → "2200". Prices like "Available upon request" have none. */
export function numericPrice(price: string | null | undefined) {
  const match = price?.replace(/,/g, "").match(/£\s*(\d+(?:\.\d{1,2})?)/);
  return match ? match[1] : null;
}

/**
 * Most artworks were imported with the same stock sentence ("Enquire with Golden Earth Studio about…"),
 * so those get a description written from the artwork itself. Hand-written descriptions are kept.
 */
export function artworkDescription(artwork: Artwork) {
  if (!/Enquire with Golden Earth Studio about/.test(artwork.seoDescription)) return artwork.seoDescription;
  const name = `${artwork.title}${artwork.year ? `, ${artwork.year}` : ""} by ${artwork.artistName}`;
  const material = artwork.materials ? ` in ${artwork.materials}` : "";
  const price = numericPrice(artwork.price);
  const availability = artwork.sold
    ? "Sold. Ask about similar works"
    : price ? `${artwork.price}, available to buy` : "Price on request";
  return `${name}${material}. ${availability} at Golden Earth Studio, a conscious gallery of fine art and functional ware made from local, reclaimed materials.`;
}

export function artworkSchema(artwork: Artwork) {
  const url = `${SITE}/gallery/${artwork.id}/`;
  const price = numericPrice(artwork.price);
  const images = [mediaSource(artwork.mainImage), ...artwork.gallery.map((item) => mediaSource(item.src))].filter(Boolean).map((src) => absolute(src as string));
  const product: Record<string, unknown> = {
    "@type": ["Product", "VisualArtwork"],
    "@id": `${url}#artwork`,
    name: artwork.title,
    url,
    image: images,
    description: artworkDescription(artwork),
    creator: { "@type": "Person", name: artwork.artistName, url: `${SITE}/gallery/${artwork.artistSlug}/` },
    brand: { "@type": "Brand", name: artwork.artistName },
    ...(artwork.materials ? { artMedium: artwork.materials, material: artwork.materials } : {}),
    ...(artwork.tileMedium ? { artform: artwork.tileMedium, category: artwork.tileMedium } : {}),
    ...(artwork.year ? { dateCreated: String(artwork.year) } : {}),
    ...(artwork.dimensions ? { size: artwork.dimensions } : {}),
  };
  // Google only shows a price with an offer, so works priced "on request" are listed without one.
  if (price) {
    product.offers = {
      "@type": "Offer",
      url,
      price,
      priceCurrency: "GBP",
      availability: artwork.sold ? "https://schema.org/SoldOut" : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@id": `${SITE}/#organization` },
    };
  }
  const breadcrumbs = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Gallery", item: `${SITE}/gallery/` },
      { "@type": "ListItem", position: 2, name: artwork.artistName, item: `${SITE}/gallery/${artwork.artistSlug}/` },
      { "@type": "ListItem", position: 3, name: artwork.title, item: url },
    ],
  };
  return [product, breadcrumbs];
}

export function artistSchema(artist: Artist, works: Artwork[]) {
  const url = `${SITE}/gallery/${artist.slug}/`;
  return [{
    "@type": "ProfilePage",
    url,
    mainEntity: {
      "@type": "Person",
      "@id": `${url}#artist`,
      name: artist.name,
      url,
      image: absolute(mediaSource(artist.portrait)),
      description: artist.seoDescription,
      knowsAbout: artist.discipline,
      affiliation: { "@id": `${SITE}/#organization` },
      ...(works.length ? { subjectOf: works.map((work) => ({ "@type": "VisualArtwork", name: work.title, url: `${SITE}/gallery/${work.id}/` })) } : {}),
    },
  }, {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Gallery", item: `${SITE}/gallery/` },
      { "@type": "ListItem", position: 2, name: artist.name, item: url },
    ],
  }];
}

export function articleSchema(article: Article) {
  return [{
    "@type": "Article",
    headline: article.articleTitle,
    description: article.seoDescription,
    url: `${SITE}/journal/${article.slug}/`,
    ...(article.coverImage ? { image: absolute(article.coverImage) } : {}),
    author: { "@id": `${SITE}/#organization` },
    publisher: { "@id": `${SITE}/#organization` },
  }];
}
