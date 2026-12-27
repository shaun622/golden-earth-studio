// Google Drive links for the studio planner. Folders and files must be shared as "Anyone with the link".
export type DriveMedia = { url: string; kind: "photo" | "video" };
export type DriveResult = { items: DriveMedia[]; folder: boolean; skipped: number; subfolders: number; error?: string };

const PRIVATE = `Google Drive won't let the planner see that. In Drive, right-click it, choose Share, and set General access to "Anyone with the link".`;
const PHOTO = /\.(jpe?g|png|webp|gif|heic|heif|tiff?)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm|avi)$/i;

export const folderId = (url: string) => /^https:\/\/drive\.google\.com\//.test(url)
  ? url.match(/\/folders\/([\w-]{15,})/)?.[1] || (url.includes("folderview") ? url.match(/[?&]id=([\w-]{15,})/)?.[1] : "") || "" : "";
export const fileId = (url: string) => /^https:\/\/(drive|docs)\.google\.com\//.test(url)
  ? url.match(/\/d\/([\w-]{20,})/)?.[1] || url.match(/[?&]id=([\w-]{20,})/)?.[1] || "" : "";

/** Reads the photos and videos out of Google's public folder listing. */
export function parseFolder(html: string) {
  const items: DriveMedia[] = [];
  let skipped = 0;
  let subfolders = 0;
  for (const entry of html.split('<div class="flip-entry"').slice(1)) {
    if (/\/folders\//.test(entry)) { subfolders += 1; continue; }
    const id = entry.match(/\/file\/d\/([\w-]{20,})/)?.[1];
    const type = entry.match(/\/16\/type\/(image|video)\//)?.[1];
    const name = entry.match(/flip-entry-title">([^<]*)/)?.[1]?.trim() || "";
    const kind = type === "image" || (!type && PHOTO.test(name)) ? "photo" : type === "video" || VIDEO.test(name) ? "video" : null;
    if (id && kind) items.push({ url: `https://drive.google.com/file/d/${id}/view`, kind });
    else skipped += 1;
  }
  return { items, skipped, subfolders };
}

/** Turns one pasted link into the photos and videos behind it, or explains why it can't. */
export async function resolveDrive(url: string, kind: "photo" | "video", fetcher: typeof fetch = fetch): Promise<DriveResult> {
  const none = { items: [], folder: false, skipped: 0, subfolders: 0 };
  const folder = folderId(url);
  if (folder) {
    const response = await fetcher(`https://drive.google.com/embeddedfolderview?id=${folder}`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!response) return { ...none, folder: true, error: "Google Drive didn't answer. Please try again." };
    const html = response.ok ? await response.text() : "";
    if (!html.includes("flip-")) return { ...none, folder: true, error: PRIVATE };
    const found = parseFolder(html);
    return { ...found, folder: true, error: found.items.length ? undefined : found.subfolders ? "That folder only has other folders in it. Open the one with the photos and paste its link." : "There are no photos or videos in that folder." };
  }
  const file = fileId(url);
  if (file) {
    // Drive answers with a picture only when the file is shared, so a private file is caught here and not as a blank square.
    const response = await fetcher(`https://drive.google.com/thumbnail?id=${file}&sz=w200`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!response) return { ...none, error: "Google Drive didn't answer. Please try again." };
    await response.body?.cancel();
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) return { ...none, error: PRIVATE };
    return { ...none, items: [{ url, kind }] };
  }
  if (/^https:\/\/(drive|docs|photos)\.google\.com\//.test(url)) return { ...none, error: "That link doesn't point to a Drive photo, video or folder." };
  return /^https:\/\//.test(url) ? { ...none, items: [{ url, kind }] } : { ...none, error: "Paste a Google Drive link that starts with https://" };
}
