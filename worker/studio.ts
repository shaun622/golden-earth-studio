import { resolveDrive, streamVideo } from "./drive";
import { DurableObject } from "cloudflare:workers";

/*
 * Private planner for the studio team (/team-login/).
 * Everything is stored in one SQLite-backed Durable Object (free plan, no extra setup).
 * Each person signs in with their own password. STUDIO_USERS lists them as
 * "Name|email|salt|hash" separated by ";", where hash is PBKDF2-SHA256 (100,000 rounds) of the password,
 * so the public repository never holds a password. Whoever adds a post, the other person approves it or asks for changes.
 * The email is used only to tell the other person when a post needs approval or has been approved.
 */

export const POST_TYPES = ["grid", "carousel", "reel", "story"] as const;
export const STATUSES = ["draft", "waiting", "approved", "changes", "posted"] as const;
export type PostType = typeof POST_TYPES[number];
export type Status = typeof STATUSES[number];
export type Media = { url: string; kind: "photo" | "video" };
export type Note = { at: number; by: string; kind: "comment" | "status"; text: string };
export type Post = {
  id: string; type: PostType; publishAt: string; media: Media[]; cover: string; caption: string;
  collaborators: string; tags: string; credits: string; location: string; artwork: string;
  status: Status; notes: Note[]; createdBy: string; updatedAt: number;
};
export type StudioEvent = { id: string; title: string; start: string; end: string; notes: string; updatedAt: number };
export type LibraryItem = { id: string; url: string; kind: "photo" | "video"; addedBy: string; addedAt: number };
export type LivePost = { id: string; type: "grid" | "carousel" | "reel"; thumb: string; permalink: string; timestamp: string; caption: string };

const SESSION_DAYS = 60;
const MAX_FAILURES = 10; // wrong passwords in 15 minutes before sign-in pauses
const jsonHeaders = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...jsonHeaders, ...headers } });
const fail = (status: number, message: string) => json({ ok: false, message }, status);

type User = { name: string; email: string; salt: string; hash: string };
export function parseUsers(value: string | undefined): User[] {
  return (value || "").split(";").map((entry) => entry.trim().split("|")).filter((parts) => parts.length === 4)
    .map(([name, email, salt, hash]) => ({ name, email: email.toLowerCase(), salt, hash }));
}

export async function hashPassword(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100_000 }, key, 256);
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class StudioStore extends DurableObject<Env> {
  sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS failures (at INTEGER);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT, expires INTEGER);
      CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);`);
  }

  /** True while sign-in is paused after too many wrong passwords. */
  isLocked() {
    const since = Date.now() - 15 * 60_000;
    this.sql.exec("DELETE FROM failures WHERE at < ?", since);
    return (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM failures").one().n) >= MAX_FAILURES;
  }

  recordFailure() { this.sql.exec("INSERT INTO failures (at) VALUES (?)", Date.now()); }

  async startSession(name: string): Promise<string> {
    const token = randomToken();
    this.sql.exec("INSERT INTO sessions (hash, email, expires) VALUES (?, ?, ?)", await sha256(token), name, Date.now() + SESSION_DAYS * 86_400_000);
    this.sql.exec("DELETE FROM sessions WHERE expires < ?", Date.now());
    return token;
  }

  async session(token: string): Promise<string | null> {
    const row = this.sql.exec<{ email: string; expires: number }>("SELECT email, expires FROM sessions WHERE hash = ?", await sha256(token)).toArray()[0];
    return row && row.expires > Date.now() ? row.email : null;
  }

  async endSession(token: string) {
    this.sql.exec("DELETE FROM sessions WHERE hash = ?", await sha256(token));
  }

  all() {
    const posts = this.sql.exec<{ data: string }>("SELECT data FROM posts").toArray().map((row) => JSON.parse(row.data) as Post);
    const events = this.sql.exec<{ data: string }>("SELECT data FROM events").toArray().map((row) => JSON.parse(row.data) as StudioEvent);
    const media = this.sql.exec<{ data: string }>("SELECT data FROM media").toArray().map((row) => JSON.parse(row.data) as LibraryItem);
    return { posts, events, media };
  }

  putMedia(item: LibraryItem) {
    this.sql.exec("INSERT OR REPLACE INTO media (id, data) VALUES (?, ?)", item.id, JSON.stringify(item));
    return item;
  }

  deleteMedia(id: string) { this.sql.exec("DELETE FROM media WHERE id = ?", id); }

  getSetting(key: string): string | null {
    return this.sql.exec<{ value: string }>("SELECT value FROM settings WHERE key = ?", key).toArray()[0]?.value ?? null;
  }

  setSetting(key: string, value: string | null) {
    if (value === null) this.sql.exec("DELETE FROM settings WHERE key = ?", key);
    else this.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", key, value);
  }

  /** Moves posts to new times without touching their approval. Posted posts stay where they are. */
  schedule(moves: { id: string; publishAt: string }[]) {
    const moved: Post[] = [];
    for (const move of moves) {
      const post = this.getPost(move.id);
      if (!post || post.status === "posted") continue;
      post.publishAt = move.publishAt;
      post.updatedAt = Date.now();
      moved.push(this.putPost(post));
    }
    return moved;
  }

  getPost(id: string): Post | null {
    const row = this.sql.exec<{ data: string }>("SELECT data FROM posts WHERE id = ?", id).toArray()[0];
    return row ? JSON.parse(row.data) as Post : null;
  }

  putPost(post: Post) {
    this.sql.exec("INSERT OR REPLACE INTO posts (id, data) VALUES (?, ?)", post.id, JSON.stringify(post));
    return post;
  }

  deletePost(id: string) { this.sql.exec("DELETE FROM posts WHERE id = ?", id); }

  /** Reel covers taken from a video, kept as base64 JPEGs. */
  getImage(id: string) { return this.sql.exec<{ data: string }>("SELECT data FROM images WHERE id = ?", id).toArray()[0]?.data ?? null; }
  putImage(id: string, data: string) { this.sql.exec("INSERT INTO images (id, data) VALUES (?, ?)", id, data); }
  deleteImage(id: string) { this.sql.exec("DELETE FROM images WHERE id = ?", id); }

  putEvent(event: StudioEvent) {
    this.sql.exec("INSERT OR REPLACE INTO events (id, data) VALUES (?, ?)", event.id, JSON.stringify(event));
    return event;
  }

  deleteEvent(id: string) { this.sql.exec("DELETE FROM events WHERE id = ?", id); }
}

const store = (env: Env) => env.STUDIO.get(env.STUDIO.idFromName("golden-earth-studio")) as unknown as DurableObjectStub<StudioStore>;

function cookie(request: Request, name: string) {
  return (request.headers.get("cookie") || "").split(/;\s*/).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || "";
}

function sessionCookie(request: Request, token: string, maxAge: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `ges_studio=${token}; Path=/api/studio; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

async function sendMail(env: Env, to: string[], subject: string, body: string, link?: string) {
  if (!env.RESEND_API_KEY) {
    console.log(JSON.stringify({ event: "studio_email_skipped", to, subject, body }));
    return true;
  }
  const html = `<div style="font:16px/1.6 Georgia,serif;color:#595952;max-width:520px">${body.split("\n").map((line) => `<p>${line.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p>`).join("")}${link ? `<p><a href="${link}" style="color:#595952">Open the studio planner</a></p>` : ""}<p style="font-size:13px;color:#8a887f">Golden Earth Studio</p></div>`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.CONTACT_FROM, to, subject, text: `${body}${link ? `\n\n${link}` : ""}`, html }),
  }).catch(() => null);
  return Boolean(response?.ok);
}

const coverImage = (cover = "") => cover.match(/^\/api\/studio\/images\/([a-f0-9-]{36})$/)?.[1] || "";

function cleanSnapshot(value: unknown): LivePost[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 30).flatMap((item, index) => {
    const { thumb, permalink } = (item || {}) as Partial<LivePost>;
    if (typeof thumb !== "string" || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(thumb)) return [];
    if (typeof permalink !== "string" || !/^https:\/\/www\.instagram\.com\/[\w./-]{1,120}$/.test(permalink)) return [];
    return [{ id: `snap-${index}`, type: "grid" as const, thumb, permalink, timestamp: "", caption: "" }];
  });
}

function cleanMedia(value: unknown): Media[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((item) => {
    const url = text((item as Media)?.url, 600);
    if (!/^https:\/\//.test(url)) return [];
    return [{ url, kind: (item as Media).kind === "video" ? "video" : "photo" }];
  });
}

// ---------- Instagram (read-only: the profile's latest posts, for the grid preview) ----------
async function igFetch(pathAndQuery: string): Promise<Record<string, any> | null> {
  const response = await fetch(`https://graph.instagram.com/${pathAndQuery}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!response?.ok) return null;
  return response.json().catch(() => null) as Promise<Record<string, any> | null>;
}

/** The latest posts from the connected Instagram account, cached for 20 minutes. The token never leaves the server. */
async function liveGrid(db: DurableObjectStub<StudioStore>, force = false): Promise<{ connected: boolean; username?: string; posts: LivePost[]; error?: string; snapshotAt?: number }> {
  const saved = await db.getSetting("ig_token");
  if (!saved) {
    // Until the account is connected, a saved screenshot of the profile can stand in for the live posts.
    const snapshot = await db.getSetting("ig_snapshot");
    if (!snapshot) return { connected: false, posts: [] };
    const { at, posts } = JSON.parse(snapshot) as { at: number; posts: LivePost[] };
    return { connected: false, posts, snapshotAt: at };
  }
  const account = JSON.parse(saved) as { token: string; refreshedAt: number; username: string };
  const cached = await db.getSetting("ig_cache");
  if (cached && !force) {
    const cache = JSON.parse(cached) as { at: number; posts: LivePost[] };
    if (Date.now() - cache.at < 20 * 60_000) return { connected: true, username: account.username, posts: cache.posts };
  }
  // Long-lived tokens last 60 days; renewing weekly keeps the connection alive with no one having to do anything.
  if (Date.now() - account.refreshedAt > 7 * 86_400_000) {
    const renewed = await igFetch(`refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(account.token)}`);
    if (renewed?.access_token) {
      account.token = renewed.access_token;
      account.refreshedAt = Date.now();
      await db.setSetting("ig_token", JSON.stringify(account));
    }
  }
  const result = await igFetch(`me/media?fields=id,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,caption&limit=30&access_token=${encodeURIComponent(account.token)}`);
  if (!result?.data) return { connected: true, username: account.username, posts: [], error: "Instagram didn't answer. The connection may need renewing." };
  const posts: LivePost[] = (result.data as Record<string, string>[]).map((item) => ({
    id: item.id,
    type: item.media_type === "CAROUSEL_ALBUM" ? "carousel" : item.media_product_type === "REELS" || item.media_type === "VIDEO" ? "reel" : "grid",
    thumb: item.thumbnail_url || item.media_url || "",
    permalink: item.permalink || "",
    timestamp: item.timestamp || "",
    caption: (item.caption || "").slice(0, 300),
  }));
  await db.setSetting("ig_cache", JSON.stringify({ at: Date.now(), posts }));
  return { connected: true, username: account.username, posts };
}

const statusLabel: Record<Status, string> = { draft: "Draft", waiting: "Waiting for approval", approved: "Approved", changes: "Changes needed", posted: "Posted" };

function describe(post: Post) {
  const when = new Date(post.publishAt).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  const first = post.caption.split("\n")[0].slice(0, 80) || "(no caption yet)";
  return `${post.type[0].toUpperCase()}${post.type.slice(1)} for ${when}: "${first}"`;
}

async function readBody(request: Request, limit = 64 * 1024) {
  if ((request.headers.get("content-type") || "").split(";")[0] !== "application/json") throw new Error("json");
  const body = await request.text();
  if (body.length > limit) throw new Error("size");
  return JSON.parse(body) as Record<string, unknown>;
}

export async function handleStudio(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/studio/, "") || "/";
  const users = parseUsers(env.STUDIO_USERS);
  if (!users.length || !env.STUDIO) return fail(503, "The planner is not set up yet.");
  if (request.method !== "GET") {
    const origin = request.headers.get("origin");
    if (!origin || origin !== url.origin) return fail(403, "Please use the planner page.");
  }
  let body: Record<string, unknown> = {};
  if (request.method === "POST" || request.method === "PUT") {
    try { body = await readBody(request, path === "/images" || (path === "/instagram" && request.method === "PUT") ? 1024 * 1024 : undefined); } catch { return fail(400, "The request could not be read."); }
  }
  const db = store(env);

  if (path === "/login" && request.method === "POST") {
    if (await db.isLocked()) return fail(429, "Too many wrong passwords. Please wait 15 minutes and try again.");
    const password = text(body.password, 200);
    let match: User | undefined;
    // Check every user so the time taken doesn't reveal anything.
    for (const user of users) if (sameText(await hashPassword(password, user.salt), user.hash)) match = user;
    if (!match) {
      await db.recordFailure();
      return fail(401, "That password didn't work.");
    }
    const token = await db.startSession(match.name);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(request, token, SESSION_DAYS * 86_400) });
  }

  const token = cookie(request, "ges_studio");
  const name = token ? await db.session(token) : null;
  const me = users.find((user) => user.name === name);
  if (!me) return fail(401, "Please sign in.");
  const email = me.name;
  const otherEmails = users.filter((user) => user !== me).map((user) => user.email).filter(Boolean);
  const reviewerEmails = (post: Post) => users.filter((user) => user.name !== post.createdBy).map((user) => user.email).filter(Boolean);

  if (path === "/logout" && request.method === "POST") {
    await db.endSession(token);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(request, "", 0) });
  }
  if (path === "/data" && request.method === "GET") {
    return json({ ok: true, me: { name: me.name }, people: users.map((user) => user.name), ...(await db.all()) });
  }

  const postMatch = path.match(/^\/posts(?:\/([a-z0-9-]{8,40}))?(\/status|\/comment)?$/);
  if (postMatch) {
    const [, id, action] = postMatch;
    const existing = id ? await db.getPost(id) : null;
    if (id && !existing) return fail(404, "That post no longer exists.");
    const link = `${url.origin}/team-login/#post-${id || ""}`;

    if (request.method === "DELETE" && existing && !action) {
      await db.deletePost(existing.id);
      if (coverImage(existing.cover)) await db.deleteImage(coverImage(existing.cover));
      return json({ ok: true });
    }
    if (request.method === "POST" && action === "/comment" && existing) {
      const note = text(body.text, 2000);
      if (!note) return fail(400, "Please write a comment.");
      existing.notes.push({ at: Date.now(), by: email, kind: "comment", text: note });
      existing.updatedAt = Date.now();
      return json({ ok: true, post: await db.putPost(existing) });
    }
    if (request.method === "POST" && action === "/status" && existing) {
      const next = body.status as Status;
      if (!STATUSES.includes(next)) return fail(400, "Unknown status.");
      if ((next === "approved" || next === "changes") && existing.createdBy === me.name) return fail(403, "You added this post, so someone else needs to approve it.");
      if (next === "waiting" && existing.createdBy !== me.name) return fail(403, `Only ${existing.createdBy} can send this post for approval.`);
      const note = text(body.text, 2000);
      if (next === "changes" && !note) return fail(400, "Please say what needs changing.");
      existing.status = next;
      existing.notes.push({ at: Date.now(), by: email, kind: "status", text: note ? `${statusLabel[next]}: ${note}` : statusLabel[next] });
      existing.updatedAt = Date.now();
      await db.putPost(existing);
      const others = otherEmails;
      if (next === "waiting") {
        const to = reviewerEmails(existing);
        if (to.length) await sendMail(env, to, "A post is waiting for your approval", `${describe(existing)}\nPlease have a look and approve it or ask for changes.`, link);
      } else if ((next === "approved" || next === "changes") && others.length) {
        await sendMail(env, others, next === "approved" ? "Post approved" : "Changes needed on a post", `${describe(existing)}\n${next === "approved" ? "It has been approved." : `Changes needed: ${note}`}`, link);
      }
      return json({ ok: true, post: existing });
    }
    if ((request.method === "POST" && !id) || (request.method === "PUT" && existing && !action)) {
      const type = POST_TYPES.includes(body.type as PostType) ? body.type as PostType : "grid";
      const publishAt = text(body.publishAt, 30);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(publishAt)) return fail(400, "Please choose a date and time.");
      const post: Post = {
        id: existing?.id || crypto.randomUUID(), type, publishAt, media: cleanMedia(body.media), cover: text(body.cover, 600),
        caption: text(body.caption, 2200), collaborators: text(body.collaborators, 300), tags: text(body.tags, 500),
        credits: text(body.credits, 300), location: text(body.location, 120), artwork: text(body.artwork, 200),
        status: existing?.status || "draft", notes: existing?.notes || [], createdBy: existing?.createdBy || email, updatedAt: Date.now(),
      };
      // An approved post that is edited goes back for approval, so nothing changes unseen.
      // Moving the date doesn't count: approval is about what the post shows and says.
      const changed = existing && JSON.stringify({ ...existing, notes: 0, updatedAt: 0, status: 0, publishAt: 0 }) !== JSON.stringify({ ...post, notes: 0, updatedAt: 0, status: 0, publishAt: 0 });
      if (changed && existing!.status === "approved" && existing!.createdBy === me.name) {
        post.status = "waiting";
        post.notes.push({ at: Date.now(), by: email, kind: "status", text: "Edited after approval, so it's waiting for approval again" });
        const to = reviewerEmails(post);
        if (to.length) await sendMail(env, to, "An approved post was changed", `${describe(post)}\nIt was edited after approval and is waiting for approval again.`, `${url.origin}/team-login/#post-${post.id}`);
      }
      const saved = await db.putPost(post);
      const oldCover = coverImage(existing?.cover);
      if (oldCover && oldCover !== coverImage(post.cover)) await db.deleteImage(oldCover);
      return json({ ok: true, post: saved });
    }
  }

  const videoMatch = path.match(/^\/video\/([\w-]{20,80})$/);
  if (videoMatch && request.method === "GET") {
    return (await streamVideo(videoMatch[1], request.headers.get("range"))) || fail(404, "That video can't be opened.");
  }

  const imageMatch = path.match(/^\/images(?:\/([a-f0-9-]{36}))?$/);
  if (imageMatch) {
    if (request.method === "GET" && imageMatch[1]) {
      const data = await db.getImage(imageMatch[1]);
      if (!data) return fail(404, "That cover no longer exists.");
      return new Response(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
    }
    if (request.method === "POST" && !imageMatch[1]) {
      // Only JPEG data is kept: its base64 always starts with /9j/.
      const data = typeof body.data === "string" ? body.data : "";
      if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data)) return fail(400, "That picture could not be saved.");
      const imageId = crypto.randomUUID();
      await db.putImage(imageId, data);
      return json({ ok: true, url: `/api/studio/images/${imageId}` });
    }
  }

  if (path === "/schedule" && request.method === "POST") {
    const moves = (Array.isArray(body.moves) ? body.moves : []).slice(0, 60).map((move) => ({ id: text((move as { id: unknown }).id, 40), publishAt: text((move as { publishAt: unknown }).publishAt, 16) }))
      .filter((move) => move.id && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(move.publishAt));
    return json({ ok: true, posts: await db.schedule(moves) });
  }

  const mediaMatch = path.match(/^\/media(?:\/([a-z0-9-]{8,40}))?$/);
  if (mediaMatch) {
    const id = mediaMatch[1];
    if (request.method === "DELETE" && id) {
      await db.deleteMedia(id);
      return json({ ok: true });
    }
    if (request.method === "POST" && !id) {
      const links = cleanMedia(body.items);
      if (!links.length) return fail(400, "Please paste a Google Drive link.");
      // A folder link adds every photo and video in it. "check" looks a link up without adding single files to the library.
      const results = await Promise.all(links.map((item) => resolveDrive(item.url, item.kind)));
      const errors = [...new Set(results.flatMap((result) => result.error ? [result.error] : []))];
      const folder = results.some((result) => result.folder);
      if (!results.some((result) => result.items.length)) return fail(400, errors[0] || "Nothing to add.");
      if (body.check === true && !folder) return json({ ok: true, media: [], folder: false, items: results.flatMap((result) => result.items) });
      const known = new Set((await db.all()).media.map((item) => item.url));
      const added: LibraryItem[] = [];
      let repeats = 0;
      for (const item of results.flatMap((result) => result.items)) {
        if (known.has(item.url)) { repeats += 1; continue; }
        known.add(item.url);
        added.push(await db.putMedia({ id: crypto.randomUUID(), ...item, addedBy: email, addedAt: Date.now() }));
      }
      return json({ ok: true, media: added, folder, repeats, errors, subfolders: results.reduce((sum, result) => sum + result.subfolders, 0) });
    }
  }

  if (path === "/instagram") {
    if (request.method === "GET") return json({ ok: true, ...(await liveGrid(db, url.searchParams.has("refresh"))) });
    if (request.method === "DELETE") {
      await db.setSetting("ig_token", null);
      await db.setSetting("ig_cache", null);
      return json({ ok: true, connected: false, posts: [] });
    }
    // A screenshot of the profile, cut into tiles, for when the account isn't connected.
    if (request.method === "PUT") {
      const posts = cleanSnapshot(body.posts);
      if (!posts.length) return fail(400, "That screenshot couldn't be read.");
      await db.setSetting("ig_snapshot", JSON.stringify({ at: Date.now(), posts }));
      return json({ ok: true, ...(await liveGrid(db)) });
    }
    if (request.method === "POST") {
      const igToken = text(body.token, 600);
      if (!/^[\w-]{40,}$/.test(igToken)) return fail(400, "That doesn't look like an Instagram access token.");
      const account = await igFetch(`me?fields=username&access_token=${encodeURIComponent(igToken)}`);
      if (!account?.username) return fail(400, "Instagram didn't accept that token. Please generate a new one and try again.");
      await db.setSetting("ig_token", JSON.stringify({ token: igToken, refreshedAt: Date.now(), username: account.username }));
      await db.setSetting("ig_cache", null);
      return json({ ok: true, ...(await liveGrid(db, true)) });
    }
  }

  const eventMatch = path.match(/^\/events(?:\/([a-z0-9-]{8,40}))?$/);
  if (eventMatch) {
    const id = eventMatch[1];
    if (request.method === "DELETE" && id) {
      await db.deleteEvent(id);
      return json({ ok: true });
    }
    if ((request.method === "POST" && !id) || (request.method === "PUT" && id)) {
      const title = text(body.title, 160);
      const start = text(body.start, 10);
      const end = text(body.end, 10) || start;
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return fail(400, "Please give the event a name and dates.");
      return json({ ok: true, event: await db.putEvent({ id: id || crypto.randomUUID(), title, start, end, notes: text(body.notes, 2000), updatedAt: Date.now() }) });
    }
  }
  return fail(404, "Not found.");
}
