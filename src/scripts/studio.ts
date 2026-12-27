// Planner: a private calendar with previews and approval.
type PostType = "grid" | "carousel" | "reel" | "story";
type Status = "draft" | "waiting" | "approved" | "changes" | "posted";
type Media = { url: string; kind: "photo" | "video" };
type Note = { at: number; by: string; kind: "comment" | "status"; text: string };
type Post = {
  id: string; type: PostType; publishAt: string; media: Media[]; cover: string; caption: string;
  collaborators: string; tags: string; credits: string; location: string; artwork: string;
  status: Status; notes: Note[]; createdBy: string; updatedAt: number;
};
type StudioEvent = { id: string; title: string; start: string; end: string; notes: string };
type LibraryItem = { id: string; url: string; kind: Media["kind"]; addedBy: string; addedAt: number };
type LivePost = { id: string; type: "grid" | "carousel" | "reel"; thumb: string; permalink: string; timestamp: string; caption: string };

const STATUS_LABEL: Record<Status, string> = { draft: "Draft", waiting: "Waiting for approval", approved: "Approved", changes: "Changes needed", posted: "Posted" };
const TYPE_LABEL: Record<PostType, string> = { grid: "Grid post", carousel: "Carousel", reel: "Reel", story: "Story" };
const ACCOUNT = "goldenearthstudio";

const root = document.querySelector<HTMLElement>("[data-studio]")!;
const $ = <T extends Element = HTMLElement>(selector: string, scope: Element = root) => scope.querySelector<T>(selector)!;
const $$ = <T extends Element = HTMLElement>(selector: string, scope: Element = root) => [...scope.querySelectorAll<T>(selector)];

const state = {
  me: { name: "" },
  people: [] as string[],
  posts: [] as Post[],
  events: [] as StudioEvent[],
  view: "calendar",
  month: startOfMonth(new Date()),
  filter: "all" as "all" | Status,
  editing: null as Post | null,
  editingEvent: null as StudioEvent | null,
  library: [] as LibraryItem[],
  draftMedia: [] as Media[],
  ig: { connected: false, username: "", posts: [] as LivePost[], error: "", snapshotAt: 0 },
};

// ---------- helpers ----------
function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
function startOfMonth(date: Date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function ymd(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function today() { return ymd(new Date()); }
function formatWhen(value: string) {
  const date = new Date(value);
  return date.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function formatTime(value: string) { return value.slice(11, 16); }
function formatDay(value: string) { return new Date(`${value}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); }
function handles(value: string) { return value.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean).map((item) => (item.startsWith("@") ? item : `@${item}`)); }

/** Google Drive share links become an image thumbnail or a video player; other https links are used as they are. */
function driveId(url: string) { return url.match(/\/d\/([\w-]{20,})/)?.[1] || url.match(/[?&]id=([\w-]{20,})/)?.[1] || ""; }
function imageSrc(url: string, width = 1080) { const id = driveId(url); return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w${width}` : url; }
function mediaHtml(item: Media, className = "") {
  const id = driveId(item.url);
  if (item.kind === "video") {
    return id
      ? `<iframe class="${className}" src="https://drive.google.com/file/d/${id}/preview" allow="autoplay" loading="lazy" title="Video preview"></iframe>`
      : `<video class="${className}" src="${escapeHtml(item.url)}" controls playsinline preload="metadata"></video>`;
  }
  return `<img class="${className}" src="${escapeHtml(imageSrc(item.url))}" alt="" loading="lazy" referrerpolicy="no-referrer" />`;
}
function thumbHtml(url: string, kind: Media["kind"], width = 300) {
  return `<img src="${escapeHtml(imageSrc(url, width))}" alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" />${kind === "video" ? `<span class="studio-tile-icon" aria-hidden="true">▶</span>` : ""}`;
}
function thumbOf(post: Post, width = 400) {
  const source = post.cover || post.media[0]?.url;
  return source ? imageSrc(source, width) : "";
}

async function api<T = Record<string, unknown>>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api/studio${path}`, {
    method: options.method || "GET",
    headers: options.body ? { "content-type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
  });
  const result = await response.json().catch(() => ({})) as T & { message?: string };
  if (response.status === 401 && path !== "/login") { showLogin(); throw new Error(result.message || "Please sign in."); }
  if (!response.ok) throw new Error(result.message || "Something went wrong. Please try again.");
  return result;
}

// ---------- sign in ----------
/** The page is called "Team login" until someone signs in, then "Planner". */
function setHeading(name: string) {
  $("[data-heading]").textContent = name;
  document.title = `${name} – Golden Earth Studio`;
}
function showLogin(message = "") {
  setHeading("Team login");
  $("[data-app]").hidden = true;
  $("[data-me]").hidden = true;
  $("[data-login]").hidden = false;
  $("[data-login-message]").textContent = message;
  $<HTMLInputElement>("[data-login-form] input").focus();
}

$("[data-login-form]").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  const message = $("[data-login-message]");
  message.textContent = "Checking…";
  try {
    await api("/login", { method: "POST", body: { password: new FormData(form).get("password") } });
    form.reset();
    message.textContent = "";
    await load();
  } catch (error) { message.textContent = (error as Error).message; }
});

$("[data-logout]").addEventListener("click", async () => {
  await api("/logout", { method: "POST", body: {} }).catch(() => {});
  showLogin("Signed out.");
});

async function load() {
  const data = await api<{ me: typeof state.me; people: string[]; posts: Post[]; events: StudioEvent[]; media: LibraryItem[] }>("/data");
  state.me = data.me;
  state.people = data.people || [];
  state.posts = data.posts;
  state.events = data.events;
  state.library = data.media || [];
  loadInstagram();
  $("[data-login]").hidden = true;
  $("[data-app]").hidden = false;
  setHeading("Planner");
  $("[data-me]").hidden = false;
  $("[data-me-name]").textContent = `Signed in as ${data.me.name}`;
  render();
  const linked = location.hash.match(/^#post-([\w-]+)/)?.[1];
  const post = linked && state.posts.find((item) => item.id === linked);
  if (post) openPost(post);
}

// Example text goes as soon as a box is clicked, and stays gone even if the box is left empty.
root.addEventListener("focusin", (event) => {
  const box = event.target as HTMLInputElement;
  if (!box.placeholder) return;
  if (!box.labels?.length && !box.hasAttribute("aria-label")) box.setAttribute("aria-label", box.placeholder);
  box.removeAttribute("placeholder");
});

// ---------- views ----------
function render() {
  $$("[data-view]").forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.view === state.view)));
  $$("[data-panel]").forEach((panel) => { panel.hidden = panel.dataset.panel !== state.view; });
  renderWaiting();
  if (state.view === "calendar") renderCalendar();
  if (state.view === "upcoming") renderList();
  renderScheduled();
  renderGrid();
  renderLibrary();
}

// Whoever adds a post, the other person approves it.
const isMine = (post: Post | null | undefined) => !post || post.createdBy === state.me.name;
const reviewerName = () => state.people.filter((name) => name !== state.me.name).join(" or ") || "the other person";

function renderWaiting() {
  const waitingPosts = state.posts.filter((post) => post.status === "waiting");
  const mine = waitingPosts.filter((post) => !isMine(post)).length;
  const sent = waitingPosts.length - mine;
  const changes = state.posts.filter((post) => post.status === "changes").length;
  const banner = $("[data-waiting]");
  const parts = [];
  if (mine) parts.push(`${mine} post${mine === 1 ? "" : "s"} waiting for your approval`);
  if (sent) parts.push(`${sent} waiting for ${reviewerName()}'s approval`);
  if (changes) parts.push(`${changes} need${changes === 1 ? "s" : ""} changes`);
  banner.hidden = !parts.length;
  banner.innerHTML = parts.length ? `<button type="button" class="studio-link" data-show-waiting>${escapeHtml(parts.join(" · "))}</button>` : "";
}

root.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("[data-show-waiting]")) {
    state.view = "upcoming";
    state.filter = state.posts.some((post) => post.status === "waiting") ? "waiting" : "changes";
    syncFilters();
    render();
  }
});

$$("[data-view]").forEach((tab) => tab.addEventListener("click", () => { state.view = tab.dataset.view!; render(); }));
$$("[data-month]").forEach((button) => button.addEventListener("click", () => {
  const step = Number(button.dataset.month);
  state.month = step === 0 ? startOfMonth(new Date()) : new Date(state.month.getFullYear(), state.month.getMonth() + step, 1);
  renderCalendar();
}));

function postChip(post: Post) {
  const thumb = thumbOf(post, 200);
  const movable = post.status !== "posted";
  return `<button type="button" class="studio-cal-post studio-chip--${post.status}" data-open-post="${post.id}"${movable ? ` draggable="true" data-drag="post:${post.id}"` : ""} title="${escapeHtml(`${formatTime(post.publishAt)} · ${TYPE_LABEL[post.type]} · ${STATUS_LABEL[post.status]}${post.caption ? `\n${post.caption.split("\n")[0]}` : ""}`)}">
    <span class="studio-cal-thumb">${thumb ? `<img src="${escapeHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" />` : `<em>${TYPE_LABEL[post.type]}</em>`}</span>
    <span class="studio-cal-time">${formatTime(post.publishAt)}</span></button>`;
}

function renderCalendar() {
  const month = state.month;
  $("[data-month-label]").textContent = month.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const first = new Date(month);
  first.setDate(1 - ((month.getDay() + 6) % 7));
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const day = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
    const key = ymd(day);
    if (i === 35 && day.getMonth() !== month.getMonth()) break;
    const events = state.events.filter((item) => item.start <= key && item.end >= key);
    const posts = state.posts.filter((post) => post.publishAt.slice(0, 10) === key).sort((a, b) => a.publishAt.localeCompare(b.publishAt));
    cells.push(`<div data-day="${key}" class="studio-day${day.getMonth() !== month.getMonth() ? " studio-day--other" : ""}${key === today() ? " studio-day--today" : ""}">
      <div class="studio-day-head"><span>${day.getDate()}</span>
        <span class="studio-day-add"><button type="button" data-add-post="${key}" aria-label="New post on ${formatDay(key)}">+ Post</button><button type="button" data-add-event="${key}" aria-label="New event on ${formatDay(key)}">+ Event</button></span></div>
      ${events.map((item) => `<button type="button" class="studio-chip studio-chip--event" data-open-event="${item.id}">${escapeHtml(item.title)}</button>`).join("")}
      <div class="studio-cal-posts">${posts.map(postChip).join("")}</div>
    </div>`);
  }
  $("[data-calendar]").innerHTML = cells.join("");
}

function syncFilters() { $$("[data-filter]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.filter === state.filter))); }
$$("[data-filter]").forEach((button) => button.addEventListener("click", () => { state.filter = button.dataset.filter as typeof state.filter; syncFilters(); renderList(); }));

function renderList() {
  const now = today();
  const posts = state.filter === "all"
    ? state.posts.filter((post) => post.publishAt.slice(0, 10) >= now).sort((a, b) => a.publishAt.localeCompare(b.publishAt))
    : state.posts.filter((post) => post.status === state.filter).sort((a, b) => (state.filter === "posted" ? b.publishAt.localeCompare(a.publishAt) : a.publishAt.localeCompare(b.publishAt)));
  const events = state.filter === "all" ? state.events.filter((item) => item.end >= now) : [];
  const rows = [
    ...posts.map((post) => ({ when: post.publishAt, html: `<li><button type="button" class="studio-row" data-open-post="${post.id}">
      <span class="studio-row-thumb">${thumbOf(post) ? `<img src="${escapeHtml(thumbOf(post, 200))}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}</span>
      <span class="studio-row-main"><strong>${formatWhen(post.publishAt)}</strong> · ${TYPE_LABEL[post.type]}<br /><span class="studio-row-caption">${escapeHtml(post.caption.split("\n")[0] || "No caption yet")}</span></span>
      <span class="studio-status studio-status--${post.status}">${STATUS_LABEL[post.status]}</span></button></li>` })),
    ...events.map((item) => ({ when: `${item.start}T00:00`, html: `<li><button type="button" class="studio-row studio-row--event" data-open-event="${item.id}">
      <span class="studio-row-thumb studio-row-thumb--event">Event</span>
      <span class="studio-row-main"><strong>${formatDay(item.start)}${item.end !== item.start ? ` – ${formatDay(item.end)}` : ""}</strong><br /><span class="studio-row-caption">${escapeHtml(item.title)}</span></span></button></li>` })),
  ].sort((a, b) => (state.filter === "posted" ? 0 : a.when.localeCompare(b.when)));
  $("[data-list]").innerHTML = rows.length ? rows.map((row) => row.html).join("") : `<li class="studio-empty">Nothing here yet.</li>`;
}

/** Planned grid posts, newest first: the order they'll sit at the top of the profile. */
function plannedGrid() {
  return state.posts.filter((post) => post.type !== "story" && post.status !== "posted").sort((a, b) => b.publishAt.localeCompare(a.publishAt));
}

/** The same posts in date order, soonest first, to shuffle while watching the grid. */
function renderScheduled() {
  const posts = plannedGrid().reverse();
  $("[data-scheduled]").innerHTML = posts.length ? posts.map((post, index) => {
    const thumb = thumbOf(post, 200);
    const when = new Date(post.publishAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return `<li class="studio-scheduled-item" draggable="true" data-drag="post:${post.id}" data-grid-post="${post.id}">
      <button type="button" class="studio-scheduled-open" data-open-post="${post.id}">
        <span class="studio-scheduled-thumb">${thumb ? `<img src="${escapeHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" />` : ""}</span>
        <span><strong>${when}</strong>${TYPE_LABEL[post.type]}<br />${STATUS_LABEL[post.status]}</span></button>
      <span class="studio-scheduled-move">
        ${index ? `<button type="button" data-shift="${post.id}" data-to="${posts[index - 1].id}" data-way="up" aria-label="Move the ${when} post earlier">↑</button>` : ""}
        ${index < posts.length - 1 ? `<button type="button" data-shift="${post.id}" data-to="${posts[index + 1].id}" data-way="down" aria-label="Move the ${when} post later">↓</button>` : ""}
      </span></li>`;
  }).join("") : `<li class="studio-empty">Nothing scheduled yet. Drag a photo here from Add photos.</li>`;
}

root.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-shift]");
  if (!button) return;
  const { shift, to, way } = button.dataset;
  const saved = reorder(shift!, to!);
  // The list has been redrawn: keep the keyboard on the post that moved.
  (root.querySelector<HTMLElement>(`[data-shift="${shift}"][data-way="${way}"]`) || root.querySelector<HTMLElement>(`[data-shift="${shift}"]`))?.focus();
  await saved;
});

const TILE_ICON = { grid: "", carousel: "❐", reel: "▶", story: "" };

function renderGrid() {
  const planned = plannedGrid().map((post) => {
    const thumb = thumbOf(post, 400);
    return `<button type="button" class="studio-tile" data-open-post="${post.id}" draggable="true" data-drag="post:${post.id}" data-grid-post="${post.id}" title="${escapeHtml(`${formatWhen(post.publishAt)} · ${STATUS_LABEL[post.status]}`)}">
      ${thumb ? `<img src="${escapeHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" />` : `<span class="studio-tile-empty">${TYPE_LABEL[post.type]}</span>`}
      ${TILE_ICON[post.type] ? `<span class="studio-tile-icon" aria-hidden="true">${TILE_ICON[post.type]}</span>` : ""}
      <span class="studio-tile-status studio-status--${post.status}" title="${STATUS_LABEL[post.status]}"></span></button>`;
  });
  // What is already on the profile: live from Instagram once connected, otherwise the posts marked as posted here.
  const live = state.ig.connected || state.ig.posts.length
    ? state.ig.posts.map((item) => `<a class="studio-tile studio-tile--live" href="${escapeHtml(item.permalink)}" target="_blank" rel="noopener" title="${escapeHtml(item.caption.split("\n")[0] || "On Instagram")}">
        ${item.thumb ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" />` : ""}
        ${TILE_ICON[item.type] ? `<span class="studio-tile-icon" aria-hidden="true">${TILE_ICON[item.type]}</span>` : ""}</a>`)
    : state.posts.filter((post) => post.type !== "story" && post.status === "posted").sort((a, b) => b.publishAt.localeCompare(a.publishAt)).slice(0, 30)
      .map((post) => `<button type="button" class="studio-tile studio-tile--live" data-open-post="${post.id}">${thumbOf(post) ? `<img src="${escapeHtml(thumbOf(post, 400))}" alt="" loading="lazy" referrerpolicy="no-referrer" draggable="false" />` : `<span class="studio-tile-empty">${TYPE_LABEL[post.type]}</span>`}</button>`);
  const tiles = [...planned, ...live];
  $("[data-grid]").innerHTML = tiles.length ? tiles.join("") : `<p class="studio-empty">Drag media here to plan your first post.</p>`;
  $("[data-ig-username]").textContent = state.ig.username || "goldenearthstudio";
  $("[data-ig-status]").innerHTML = state.ig.connected
    ? `<button type="button" class="studio-link" data-ig-open>${state.ig.error ? "Reconnect Instagram" : "Live from Instagram"}</button>`
    : `<button type="button" class="studio-link" data-ig-open>${state.ig.snapshotAt ? `Screenshot from ${new Date(state.ig.snapshotAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : "Show my Instagram grid"}</button>`;
}

// ---------- media library ----------
type AddedMedia = { media: LibraryItem[]; folder: boolean; items?: Media[]; repeats?: number; subfolders?: number; errors?: string[] };
function addedMessage(result: AddedMedia) {
  return [
    `Added ${result.media.length}.`,
    result.repeats ? `${result.repeats} ${result.repeats === 1 ? "was" : "were"} already here.` : "",
    result.subfolders ? "Folders inside that folder weren't opened: paste their links to add them." : "",
    ...(result.errors || []),
  ].filter(Boolean).join(" ");
}

function renderLibrary() {
  const used = new Set(state.posts.flatMap((post) => post.media.map((item) => item.url)));
  const items = state.library.slice().sort((a, b) => b.addedAt - a.addedAt);
  $("[data-library]").innerHTML = items.length ? items.map((item) => `<div class="studio-library-item${used.has(item.url) ? " is-used" : ""}">
      <button type="button" class="studio-library-thumb" draggable="true" data-drag="media:${item.id}" data-use-media="${item.id}" title="${used.has(item.url) ? "Used in a post. " : ""}Drag into the list, the grid or a day, or click to write a post">${thumbHtml(item.url, item.kind)}</button>
      <button type="button" class="studio-library-remove" data-remove-media="${item.id}" aria-label="Remove from media">✕</button>
    </div>`).join("") : `<p class="studio-empty">Paste Drive links above to build your library.</p>`;
}

$("[data-library-form]").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const links = String(data.get("links") || "").split(/\s+/).map((link) => link.trim()).filter((link) => /^https:\/\//.test(link));
  const message = $("[data-library-message]");
  if (!links.length) { message.textContent = "Paste at least one Google Drive link."; return; }
  message.textContent = "Adding…";
  try {
    const result = await api<AddedMedia>("/media", { method: "POST", body: { items: links.map((url) => ({ url, kind: "photo" })) } });
    state.library.push(...result.media);
    (form.elements.namedItem("links") as HTMLTextAreaElement).value = "";
    message.textContent = addedMessage(result);
    renderLibrary();
  } catch (error) { message.textContent = (error as Error).message; }
});

$("[data-library]").addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;
  const use = target.closest<HTMLElement>("[data-use-media]");
  const remove = target.closest<HTMLElement>("[data-remove-media]");
  if (use) {
    const item = state.library.find((entry) => entry.id === use.dataset.useMedia);
    if (item) openPost(null, nextSlot(), [{ url: item.url, kind: item.kind }]);
  }
  if (remove && confirm("Remove this from the media library? Posts that use it keep it.")) {
    await api(`/media/${remove.dataset.removeMedia}`, { method: "DELETE" }).catch(() => {});
    state.library = state.library.filter((entry) => entry.id !== remove.dataset.removeMedia);
    renderLibrary();
  }
});

/** The day after the latest planned post (or tomorrow), at 6pm: where a new post naturally goes. */
function nextSlot() {
  const latest = state.posts.filter((post) => post.status !== "posted").map((post) => post.publishAt.slice(0, 10)).sort().pop();
  const base = new Date(`${latest && latest >= today() ? latest : today()}T12:00`);
  base.setDate(base.getDate() + 1);
  return `${ymd(base)}T18:00`;
}

// ---------- drag and drop ----------
let dragging = "";
root.addEventListener("dragstart", (event) => {
  const source = (event.target as HTMLElement).closest<HTMLElement>("[data-drag]");
  if (!source) return;
  dragging = source.dataset.drag!;
  event.dataTransfer!.setData("text/plain", dragging);
  event.dataTransfer!.effectAllowed = "move";
  source.classList.add("is-dragging");
});
root.addEventListener("dragend", () => {
  dragging = "";
  $$(".is-dragging, .is-over").forEach((element) => element.classList.remove("is-dragging", "is-over"));
});

function dropTarget(event: DragEvent) {
  const element = event.target as HTMLElement;
  if (dragging.startsWith("strip:")) return element.closest<HTMLElement>("[data-strip-index]");
  return element.closest<HTMLElement>("[data-grid-post], [data-day], [data-grid], [data-scheduled]");
}
root.addEventListener("dragover", (event) => {
  if (!dragging) return;
  const target = dropTarget(event);
  if (!target) return;
  event.preventDefault();
  if (!target.classList.contains("is-over")) {
    $$(".is-over").forEach((element) => element.classList.remove("is-over"));
    target.classList.add("is-over");
  }
});
root.addEventListener("drop", async (event) => {
  const target = dropTarget(event);
  const [kind, id] = dragging.split(":");
  if (!target || !kind) return;
  event.preventDefault();
  target.classList.remove("is-over");
  if (kind === "strip") { moveStripItem(Number(id), Number(target.dataset.stripIndex)); return; }
  const media = kind === "media" ? state.library.find((item) => item.id === id) : null;
  const post = kind === "post" ? state.posts.find((item) => item.id === id) : null;
  if (media) {
    // Dropping a photo makes a draft straight away, so orders can be tried out before anything is written.
    const day = target.dataset.day;
    try {
      const result = await api<{ post: Post }>("/posts", { method: "POST", body: { type: media.kind === "video" ? "reel" : "grid", publishAt: day ? `${day}T18:00` : nextSlot(), media: [{ url: media.url, kind: media.kind }] } });
      state.posts.push(result.post);
      render();
      if (target.dataset.gridPost) await reorder(result.post.id, target.dataset.gridPost);
    } catch (error) { alert((error as Error).message); }
    return;
  }
  if (!post) return;
  if (target.dataset.day) {
    const publishAt = `${target.dataset.day}${post.publishAt.slice(10)}`;
    if (publishAt !== post.publishAt) await schedule([{ id: post.id, publishAt }]);
  } else if (target.dataset.gridPost && target.dataset.gridPost !== post.id) {
    await reorder(post.id, target.dataset.gridPost);
  }
});

/** Puts a post in another post's place: the dates stay where they are and the posts move between them. */
async function reorder(id: string, targetId: string) {
  const order = plannedGrid();
  const times = order.map((item) => item.publishAt);
  const from = order.findIndex((item) => item.id === id);
  const to = order.findIndex((item) => item.id === targetId);
  if (from < 0 || to < 0) return;
  order.splice(to, 0, order.splice(from, 1)[0]);
  await schedule(order.map((item, index) => ({ id: item.id, publishAt: times[index] })).filter((move) => state.posts.find((item) => item.id === move.id)!.publishAt !== move.publishAt));
}

async function schedule(moves: { id: string; publishAt: string }[]) {
  if (!moves.length) return;
  const before = state.posts.map((post) => ({ ...post }));
  state.posts = state.posts.map((post) => { const move = moves.find((item) => item.id === post.id); return move ? { ...post, publishAt: move.publishAt } : post; });
  render();
  try { await api("/schedule", { method: "POST", body: { moves } }); }
  catch (error) { state.posts = before; render(); alert((error as Error).message); }
}

// ---------- Instagram connection ----------
async function loadInstagram(refresh = false) {
  try {
    const result = await api<{ connected: boolean; username?: string; posts: LivePost[]; error?: string; snapshotAt?: number }>(`/instagram${refresh ? "?refresh" : ""}`);
    state.ig = { connected: result.connected, username: result.username || "", posts: result.posts || [], error: result.error || "", snapshotAt: result.snapshotAt || 0 };
  } catch { state.ig = { connected: false, username: "", posts: [], error: "", snapshotAt: 0 }; }
  renderGrid();
}

const igDialog = $<HTMLDialogElement>("[data-ig-dialog]");
const igForm = $<HTMLFormElement>("[data-ig-form]");
function openInstagram() {
  igForm.reset();
  const connected = state.ig.connected && !state.ig.error;
  $("[data-ig-connect]").hidden = connected;
  $("[data-ig-connected]").hidden = !connected;
  $("[data-ig-disconnect]").hidden = !state.ig.connected;
  $("[data-ig-submit]").hidden = connected;
  $("[data-ig-connected-text]").textContent = `Connected to @${state.ig.username}. The grid shows your latest ${state.ig.posts.length} posts and updates every 20 minutes.`;
  $("[data-ig-message]").textContent = state.ig.error;
  igDialog.showModal();
}
igForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("[data-ig-message]");
  message.textContent = "Connecting…";
  try {
    const result = await api<{ connected: boolean; username?: string; posts: LivePost[] }>("/instagram", { method: "POST", body: { token: new FormData(igForm).get("token") } });
    state.ig = { connected: true, username: result.username || "", posts: result.posts, error: "", snapshotAt: 0 };
    igDialog.close();
    renderGrid();
  } catch (error) { message.textContent = (error as Error).message; }
});
$("[data-ig-disconnect]").addEventListener("click", async () => {
  if (!confirm("Disconnect Instagram? The grid will stop showing your live posts.")) return;
  await api("/instagram", { method: "DELETE" }).catch(() => {});
  state.ig = { connected: false, username: "", posts: [], error: "", snapshotAt: 0 };
  igDialog.close();
  renderGrid();
});
root.addEventListener("click", (event) => { if ((event.target as HTMLElement).closest("[data-ig-open]")) openInstagram(); });

root.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-open-post],[data-open-event],[data-add-post],[data-add-event]");
  if (!target) return;
  if (target.dataset.openPost) openPost(state.posts.find((post) => post.id === target.dataset.openPost)!);
  if (target.dataset.openEvent) openEvent(state.events.find((item) => item.id === target.dataset.openEvent)!);
  if (target.dataset.addPost) openPost(null, `${target.dataset.addPost}T18:00`);
  if (target.dataset.addEvent) openEvent(null, target.dataset.addEvent);
});
$("[data-new-post]").addEventListener("click", () => openPost(null));
$("[data-new-event]").addEventListener("click", () => openEvent(null));

// ---------- pop-ups ----------
/** What a pop-up held when it opened, to tell whether there is anything to save when it closes. */
const opened = new Map<HTMLDialogElement, string>();
function contents(dialog: HTMLDialogElement) {
  const form = dialog.querySelector("form")!;
  return JSON.stringify([[...new FormData(form).entries()], dialog === postDialog ? [state.draftMedia, $<HTMLTextAreaElement>("[data-comment]").value] : null]);
}
async function leave(dialog: HTMLDialogElement) {
  if ("busy" in dialog.dataset) return;
  if (!opened.has(dialog) || contents(dialog) === opened.get(dialog)) { dialog.close(); return; }
  // Closing saves whatever was changed. If saving fails the pop-up stays open and says why.
  if (dialog === eventDialog) {
    if ((eventForm.elements.namedItem("title") as HTMLInputElement).value.trim()) eventForm.requestSubmit();
    else if (confirm("This event has no name, so it can't be saved. Close it anyway?")) dialog.close();
    return;
  }
  const message = $("[data-post-message]");
  dialog.dataset.busy = "";
  message.textContent = "Saving…";
  try {
    const post = await savePost();
    await sendTypedComment(post.id);
    message.textContent = "";
    dialog.close();
  } catch (error) { message.textContent = (error as Error).message; }
  finally { delete dialog.dataset.busy; }
}
$$<HTMLDialogElement>(".studio-dialog").forEach((dialog) => {
  // Only a press that starts and ends outside the box closes it, so selecting text and letting go outside doesn't.
  const outside = (event: MouseEvent) => {
    const box = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom);
  };
  let pressed = false;
  dialog.addEventListener("pointerdown", (event) => { pressed = outside(event); });
  dialog.addEventListener("click", (event) => { if (pressed && outside(event)) leave(dialog); pressed = false; });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); leave(dialog); });
});

// ---------- post editor ----------
const postDialog = $<HTMLDialogElement>("[data-post-dialog]");
const postForm = $<HTMLFormElement>("[data-post-form]");
const field = <T extends Element = HTMLInputElement>(name: string) => postForm.elements.namedItem(name) as unknown as T;

/** The editor's media strip: thumbnails you can drag to reorder, with ✕ to remove. */
function renderStrip() {
  $("[data-media-list]").innerHTML = state.draftMedia.map((item, index) => `<li class="studio-strip-item" draggable="true" data-drag="strip:${index}" data-strip-index="${index}">
    ${thumbHtml(item.url, item.kind, 200)}<span class="studio-strip-number">${index + 1}</span>
    <button type="button" class="studio-library-remove" data-strip-remove="${index}" aria-label="Remove">✕</button></li>`).join("");
  const used = new Set(state.draftMedia.map((item) => item.url));
  $("[data-picker-grid]").innerHTML = state.library.length
    ? state.library.slice().sort((a, b) => b.addedAt - a.addedAt).map((item) => `<button type="button" class="studio-library-thumb${used.has(item.url) ? " is-used" : ""}" data-pick="${item.id}">${thumbHtml(item.url, item.kind, 200)}</button>`).join("")
    : `<p class="studio-empty">Your media library is empty.</p>`;
}

function addDraftMedia(item: Media) {
  state.draftMedia.push(item);
  // Two or more images make a carousel.
  const type = postForm.elements.namedItem("type") as unknown as { value: string };
  if (state.draftMedia.length > 1 && type.value === "grid") type.value = "carousel";
  renderStrip();
  updateEditor();
}

function moveStripItem(from: number, to: number) {
  if (from === to || Number.isNaN(from) || Number.isNaN(to)) return;
  state.draftMedia.splice(to, 0, state.draftMedia.splice(from, 1)[0]);
  renderStrip();
  updateEditor();
}

function readMedia(): Media[] { return state.draftMedia.slice(); }

function readPost() {
  const data = new FormData(postForm);
  return {
    type: (data.get("type") || "grid") as PostType,
    publishAt: String(data.get("publishAt") || ""),
    media: readMedia(),
    cover: String(data.get("cover") || "").trim(),
    caption: String(data.get("caption") || ""),
    collaborators: String(data.get("collaborators") || ""),
    tags: String(data.get("tags") || ""),
    credits: String(data.get("credits") || ""),
    location: String(data.get("location") || ""),
    artwork: String(data.get("artwork") || ""),
  };
}

function defaultTime() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return `${ymd(date)}T18:00`;
}

function openPost(post: Post | null, publishAt = defaultTime(), media: Media[] = []) {
  state.editing = post;
  postForm.reset();
  $("[data-post-title]").textContent = post ? `${TYPE_LABEL[post.type]} · ${formatWhen(post.publishAt)}` : "New post";
  (postForm.elements.namedItem("type") as unknown as { value: string }).value = post?.type || "grid";
  field("publishAt").value = post?.publishAt || publishAt;
  for (const name of ["cover", "caption", "collaborators", "tags", "credits", "location", "artwork"] as const) {
    (postForm.elements.namedItem(name) as HTMLInputElement).value = post ? post[name] : "";
  }
  state.draftMedia = post ? post.media.map((item) => ({ ...item })) : media;
  $<HTMLInputElement>("[data-media-url]").value = "";
  $<HTMLInputElement>("[data-cover-url]").value = "";
  framePicker.open = false;
  $<HTMLDetailsElement>("[data-cover-photos]").open = false;
  $<HTMLDetailsElement>("[data-picker]").open = !post && !media.length && state.library.length > 0;
  renderStrip();
  $("[data-post-message]").textContent = "";
  $<HTMLTextAreaElement>("[data-comment]").value = "";
  $("[data-delete-post]").hidden = !post;
  $("[data-comment-box]").hidden = !post;
  if (post) history.replaceState(null, "", `#post-${post.id}`);
  updateEditor();
  if (!postDialog.open) postDialog.showModal();
  opened.set(postDialog, contents(postDialog));
  if (post?.type === "reel") recogniseVideo(post);
}

// ---------- reel cover ----------
const frameVideo = $<HTMLVideoElement>("[data-frame-video]");
const frameTime = $<HTMLInputElement>("[data-frame-time]");
const framePicker = $<HTMLDetailsElement>("[data-frame-picker]");
/** Drive's own player can't be read from, so the moment picker plays the file through the planner. */
function videoSrc(url: string) { const id = driveId(url); return id ? `/api/studio/video/${id}` : url; }

function renderCover(draft: ReturnType<typeof readPost>) {
  const own = draft.cover.startsWith("/api/studio/images/");
  const shown = draft.cover || draft.media[0]?.url;
  $("[data-cover-now]").innerHTML = shown ? `<img src="${escapeHtml(imageSrc(shown, 300))}" alt="" referrerpolicy="no-referrer" />
    <span>${own ? "A moment from the reel" : draft.cover ? "Your own photo" : "Chosen by Google Drive"}${draft.cover ? `<br /><button type="button" class="studio-link" data-clear-cover>Remove</button>` : ""}${own ? ` <a class="studio-link" href="${escapeHtml(draft.cover)}" download="reel-cover.jpg">Download for Instagram</a>` : ""}</span>` : "";
  $("[data-cover-grid]").innerHTML = state.library.filter((item) => item.kind === "photo").sort((a, b) => b.addedAt - a.addedAt)
    .map((item) => `<button type="button" class="studio-library-thumb" data-cover-pick="${item.id}" aria-label="Use this photo as the cover">${thumbHtml(item.url, "photo", 200)}</button>`).join("");
  framePicker.hidden = !draft.media.length;
  loadFrames();
}

function loadFrames() {
  const url = framePicker.open && postDialog.open ? state.draftMedia[0]?.url : "";
  const src = url ? videoSrc(url) : "";
  if ((frameVideo.getAttribute("src") || "") === src) return;
  frameTime.value = "0";
  $("[data-frame-message]").textContent = src ? "Loading the reel…" : "";
  if (src) frameVideo.src = src;
  else { frameVideo.removeAttribute("src"); frameVideo.load(); }
}
framePicker.addEventListener("toggle", loadFrames);
frameVideo.addEventListener("loadeddata", () => { frameTime.max = String(Math.max(0, frameVideo.duration - 0.05)); $("[data-frame-message]").textContent = "Drag the slider to find the right moment."; });
frameVideo.addEventListener("error", () => { if (frameVideo.getAttribute("src")) $("[data-frame-message]").textContent = "This video can't be opened here. Check it's shared as \"Anyone with the link\", or use a photo instead."; });
frameTime.addEventListener("input", () => { frameVideo.currentTime = Number(frameTime.value); });

function setCover(url: string) {
  field("cover").value = url;
  updateEditor();
}
$("[data-use-frame]").addEventListener("click", async (event) => {
  const button = event.currentTarget as HTMLButtonElement;
  const message = $("[data-frame-message]");
  if (frameVideo.readyState < 2 || frameVideo.seeking) { message.textContent = "Still loading that moment. Try again in a second."; return; }
  button.disabled = true;
  message.textContent = "Saving the cover…";
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1080 / frameVideo.videoWidth);
    canvas.width = Math.round(frameVideo.videoWidth * scale);
    canvas.height = Math.round(frameVideo.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(frameVideo, 0, 0, canvas.width, canvas.height);
    let data = "";
    for (const quality of [0.9, 0.8, 0.65, 0.5]) { data = canvas.toDataURL("image/jpeg", quality).split(",")[1]; if (data.length < 900_000) break; }
    const result = await api<{ url: string }>("/images", { method: "POST", body: { data } });
    setCover(result.url);
    message.textContent = "That's now the cover.";
  } catch (error) { message.textContent = (error as Error).message; }
  finally { button.disabled = false; }
});
$("[data-cover-field]").addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("[data-clear-cover]")) setCover("");
  const pick = target.closest<HTMLElement>("[data-cover-pick]");
  const item = pick && state.library.find((entry) => entry.id === pick.dataset.coverPick);
  if (item) setCover(item.url);
  if (target.closest("[data-add-cover]")) {
    const input = $<HTMLInputElement>("[data-cover-url]");
    const message = $("[data-post-message]");
    message.textContent = "Checking the link…";
    try {
      const result = await api<AddedMedia>("/media", { method: "POST", body: { check: true, items: [{ url: input.value.trim(), kind: "photo" }] } });
      if (result.folder) { state.library.push(...result.media); renderLibrary(); updateEditor(); message.textContent = "Those photos are in your media now. Choose the cover from them."; }
      else { setCover(result.items![0].url); message.textContent = ""; }
      input.value = "";
    } catch (error) { message.textContent = (error as Error).message; }
  }
});

/** Reels added before videos were recognised may still be marked as a photo: put that right when one is opened. */
async function recogniseVideo(post: Post) {
  const first = state.draftMedia[0];
  if (first?.kind !== "photo") return;
  const result = await api<AddedMedia>("/media", { method: "POST", body: { check: true, items: [first] } }).catch(() => null);
  if (result?.items?.[0]?.kind !== "video" || state.editing?.id !== post.id || state.draftMedia[0] !== first) return;
  const untouched = contents(postDialog) === opened.get(postDialog);
  state.draftMedia[0] = { ...first, kind: "video" };
  if (untouched) opened.set(postDialog, contents(postDialog));
  renderStrip();
  updateEditor();
}

function updateEditor() {
  const draft = readPost();
  const post = state.editing;
  $("[data-cover-field]").hidden = draft.type !== "reel";
  renderCover(draft);
  $("[data-caption-count]").textContent = `${draft.caption.length.toLocaleString("en-GB")} / 2,200`;
  const status = $("[data-post-status]");
  status.className = `studio-status${post ? ` studio-status--${post.status}` : ""}`;
  status.textContent = post ? STATUS_LABEL[post.status] : "";
  $("[data-preview]").innerHTML = previewHtml(draft);
  $("[data-notes]").innerHTML = (post?.notes || []).slice().reverse().map((note) => `<li class="studio-note studio-note--${note.kind}">
    <span class="studio-note-meta">${escapeHtml(note.by)} · ${new Date(note.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
    <span>${escapeHtml(note.text)}</span></li>`).join("") || `<li class="studio-empty">No comments yet.</li>`;
  renderActions();
}

function renderActions() {
  const post = state.editing;
  const actions: string[] = [];
  const status = post?.status;
  actions.push(`<button type="button" class="studio-button" data-action="save">${post ? "Save changes" : "Save draft"}</button>`);
  if (isMine(post) && (!post || status === "draft" || status === "changes")) actions.push(`<button type="button" class="studio-button" data-action="waiting">Send for approval</button>`);
  if (post && !isMine(post) && status !== "posted") {
    if (status !== "changes") actions.push(`<button type="button" class="studio-button" data-action="changes">Ask for changes</button>`);
    if (status !== "approved") actions.push(`<button type="button" class="studio-button" data-action="approved">Approve</button>`);
  }
  if (post && status === "approved") actions.push(`<button type="button" class="studio-button" data-action="posted">Mark as posted</button>`);
  // Redraw only on a real change, so a click that blurs a field still lands on its button.
  const html = actions.join("");
  const container = $("[data-post-actions]");
  if (container.dataset.html !== html) { container.innerHTML = html; container.dataset.html = html; }
}

function captionHtml(text: string) {
  return escapeHtml(text).replace(/(^|[\s(])([@#][\w.]+)/g, '$1<span class="ig-link">$2</span>').replace(/\n/g, "<br />");
}

function previewHtml(post: ReturnType<typeof readPost>) {
  const collaborators = handles(post.collaborators).map((item) => item.slice(1));
  const names = collaborators.length ? `${ACCOUNT} and ${collaborators.length === 1 ? collaborators[0] : `${collaborators.length} others`}` : ACCOUNT;
  const tall = post.type === "reel" || post.type === "story";
  const media = post.media.length ? post.media : [];
  const slides = media.length
    ? media.map((item, index) => `<div class="ig-slide" data-slide="${index}"${index ? " hidden" : ""}>${mediaHtml(item, "ig-media")}</div>`).join("")
    : `<div class="ig-slide ig-slide--empty">Add a Google Drive link to see the preview</div>`;
  const many = media.length > 1;
  const header = `<div class="ig-head"><span class="studio-avatar">GE</span><span><strong>${escapeHtml(names)}</strong>${post.location ? `<br /><small>${escapeHtml(post.location)}</small>` : ""}</span></div>`;
  const tags = handles(post.tags);
  const caption = post.caption || post.credits
    ? `<div class="ig-caption" data-caption><strong>${ACCOUNT}</strong> ${captionHtml(post.caption)}${post.credits ? `<br /><br />${captionHtml(post.credits)}` : ""}</div>${post.caption.length > 125 || post.caption.split("\n").length > 2 ? `<button type="button" class="ig-more" data-more>more</button>` : ""}`
    : "";
  if (post.type === "story") {
    return `<div class="ig ig--story">
      <div class="ig-progress">${(media.length ? media : [null]).map((_, index) => `<span${index === 0 ? ' class="is-active"' : ""}></span>`).join("")}</div>
      ${header}<div class="ig-frame ig-frame--tall">${slides}${many ? `<button type="button" class="ig-nav ig-nav--prev" data-slide-step="-1" aria-label="Previous">‹</button><button type="button" class="ig-nav ig-nav--next" data-slide-step="1" aria-label="Next">›</button>` : ""}</div>
      ${tags.length ? `<p class="ig-tags">${tags.map(escapeHtml).join(" ")}</p>` : ""}</div>`;
  }
  return `<div class="ig${tall ? " ig--reel" : ""}">${header}
    <div class="ig-frame${tall ? " ig-frame--tall" : ""}">${slides}
      ${many ? `<button type="button" class="ig-nav ig-nav--prev" data-slide-step="-1" aria-label="Previous">‹</button><button type="button" class="ig-nav ig-nav--next" data-slide-step="1" aria-label="Next">›</button><span class="ig-count" data-count>1/${media.length}</span>` : ""}
      ${tags.length ? `<span class="ig-tag-icon" title="${escapeHtml(tags.join(" "))}">👤</span>` : ""}
    </div>
    <div class="ig-actions" aria-hidden="true"><span>♡</span><span>💬</span><span>➤</span>${many ? `<span class="ig-dots">${media.map((_, index) => `<i${index === 0 ? ' class="is-active"' : ""}></i>`).join("")}</span>` : ""}<span class="ig-save">⌑</span></div>
    ${caption}
    ${tags.length ? `<p class="ig-tags">Tagged: ${tags.map(escapeHtml).join(" ")}</p>` : ""}
    ${post.type === "reel" && post.cover ? `<div class="ig-cover"><span class="studio-field-label">Reel cover on the grid</span><img src="${escapeHtml(imageSrc(post.cover, 400))}" alt="" referrerpolicy="no-referrer" /></div>` : ""}
  </div>`;
}

const preview = $("[data-preview]");
preview.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("[data-more]")) {
    preview.querySelector("[data-caption]")!.classList.add("is-open");
    target.remove();
  }
  const step = target.closest<HTMLElement>("[data-slide-step]");
  if (step) {
    const slides = [...preview.querySelectorAll<HTMLElement>("[data-slide]")];
    const current = slides.findIndex((slide) => !slide.hidden);
    const next = (current + Number(step.dataset.slideStep) + slides.length) % slides.length;
    slides.forEach((slide, index) => { slide.hidden = index !== next; });
    preview.querySelectorAll(".ig-dots i, .ig-progress span").forEach((dot, index) => dot.classList.toggle("is-active", index === next));
    const count = preview.querySelector("[data-count]");
    if (count) count.textContent = `${next + 1}/${slides.length}`;
  }
});

postForm.addEventListener("input", (event) => {
  // Rebuilding the preview reloads videos, so only do it when something shown in it changes.
  if ((event.target as HTMLElement).closest("[data-comment-box], .studio-media-add, .studio-cover")) return;
  updateEditor();
});
postForm.addEventListener("change", (event) => { if (!(event.target as HTMLElement).closest(".studio-cover")) updateEditor(); });
$("[data-add-media]").addEventListener("click", async () => {
  const input = $<HTMLInputElement>("[data-media-url]");
  const url = input.value.trim();
  if (!/^https:\/\//.test(url)) { $("[data-post-message]").textContent = "Paste a Google Drive link that starts with https://"; input.focus(); return; }
  const message = $("[data-post-message]");
  message.textContent = "Checking the link…";
  try {
    const result = await api<AddedMedia>("/media", { method: "POST", body: { check: true, items: [{ url, kind: "photo" }] } });
    input.value = "";
    if (!result.folder) { result.items!.forEach(addDraftMedia); message.textContent = ""; return; }
    // A folder goes into the media library, so the right photos can be picked from it.
    state.library.push(...result.media);
    renderLibrary();
    renderStrip();
    $<HTMLDetailsElement>("[data-picker]").open = true;
    message.textContent = `${addedMessage(result)} Choose the ones for this post below.`;
  } catch (error) { message.textContent = (error as Error).message; }
});
$("[data-media-url]").addEventListener("keydown", (event) => { if ((event as KeyboardEvent).key === "Enter") { event.preventDefault(); $("[data-add-media]").click(); } });
$("[data-media-list]").addEventListener("click", (event) => {
  const remove = (event.target as HTMLElement).closest<HTMLElement>("[data-strip-remove]");
  if (!remove) return;
  state.draftMedia.splice(Number(remove.dataset.stripRemove), 1);
  renderStrip();
  updateEditor();
});
$("[data-picker-grid]").addEventListener("click", (event) => {
  const pick = (event.target as HTMLElement).closest<HTMLElement>("[data-pick]");
  const item = pick && state.library.find((entry) => entry.id === pick.dataset.pick);
  if (item) addDraftMedia({ url: item.url, kind: item.kind });
});

function storePost(post: Post) {
  state.posts = [...state.posts.filter((item) => item.id !== post.id), post];
  state.editing = post;
  $("[data-delete-post]").hidden = false;
  $("[data-comment-box]").hidden = false;
  $("[data-post-title]").textContent = `${TYPE_LABEL[post.type]} · ${formatWhen(post.publishAt)}`;
  history.replaceState(null, "", `#post-${post.id}`);
  updateEditor();
  render();
}

async function sendTypedComment(id: string) {
  const comment = $<HTMLTextAreaElement>("[data-comment]");
  if (!comment.value.trim()) return;
  storePost((await api<{ post: Post }>(`/posts/${id}/comment`, { method: "POST", body: { text: comment.value } })).post);
  comment.value = "";
}

async function savePost() {
  const body = readPost();
  if (!body.publishAt) throw new Error("Please choose a date and time.");
  const result = await api<{ post: Post }>(state.editing ? `/posts/${state.editing.id}` : "/posts", { method: state.editing ? "PUT" : "POST", body });
  storePost(result.post);
  return result.post;
}

$("[data-post-actions]").addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-action]");
  if (!button) return;
  const action = button.dataset.action as "save" | Status;
  const message = $("[data-post-message]");
  const comment = $<HTMLTextAreaElement>("[data-comment]");
  if (action === "changes" && !comment.value.trim()) {
    message.textContent = "Write what needs changing in the comment box, then press Ask for changes.";
    $("[data-comment-box]").hidden = false;
    comment.focus();
    return;
  }
  button.disabled = true;
  postDialog.dataset.busy = "";
  message.textContent = "Saving…";
  try {
    let post = state.editing;
    // The approver's buttons act on the post as it is; the person who added it saves their edits first.
    if (action === "save" || action === "waiting" || isMine(post) || !post) post = await savePost();
    else if (JSON.stringify(readPost()) !== JSON.stringify({ type: post.type, publishAt: post.publishAt, media: post.media, cover: post.cover, caption: post.caption, collaborators: post.collaborators, tags: post.tags, credits: post.credits, location: post.location, artwork: post.artwork })) post = await savePost();
    if (action !== "save") {
      const result = await api<{ post: Post }>(`/posts/${post!.id}/status`, { method: "POST", body: { status: action, text: action === "changes" ? comment.value : "" } });
      if (action === "changes") comment.value = "";
      storePost(result.post);
    }
    // A comment that was typed but not sent goes along, because the pop-up is about to close.
    await sendTypedComment(post!.id);
    message.textContent = "";
    postDialog.close();
  } catch (error) { message.textContent = (error as Error).message; }
  finally { button.disabled = false; delete postDialog.dataset.busy; }
});

$("[data-add-comment]").addEventListener("click", async () => {
  const comment = $<HTMLTextAreaElement>("[data-comment]");
  if (!state.editing || !comment.value.trim()) return;
  try {
    const result = await api<{ post: Post }>(`/posts/${state.editing.id}/comment`, { method: "POST", body: { text: comment.value } });
    comment.value = "";
    storePost(result.post);
  } catch (error) { $("[data-post-message]").textContent = (error as Error).message; }
});

$("[data-delete-post]").addEventListener("click", async () => {
  if (!state.editing || !confirm("Delete this post from the planner? This can't be undone.")) return;
  try {
    await api(`/posts/${state.editing.id}`, { method: "DELETE" });
    state.posts = state.posts.filter((post) => post.id !== state.editing!.id);
    postDialog.close();
    render();
  } catch (error) { $("[data-post-message]").textContent = (error as Error).message; }
});

// ---------- events ----------
const eventDialog = $<HTMLDialogElement>("[data-event-dialog]");
const eventForm = $<HTMLFormElement>("[data-event-form]");

function openEvent(item: StudioEvent | null, start = today()) {
  state.editingEvent = item;
  eventForm.reset();
  $("[data-event-title]").textContent = item ? "Edit event" : "New event";
  (eventForm.elements.namedItem("title") as HTMLInputElement).value = item?.title || "";
  (eventForm.elements.namedItem("start") as HTMLInputElement).value = item?.start || start;
  (eventForm.elements.namedItem("end") as HTMLInputElement).value = item?.end || "";
  (eventForm.elements.namedItem("notes") as HTMLTextAreaElement).value = item?.notes || "";
  $("[data-delete-event]").hidden = !item;
  $("[data-event-message]").textContent = "";
  eventDialog.showModal();
  opened.set(eventDialog, contents(eventDialog));
}

eventForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(eventForm).entries());
  try {
    const result = await api<{ event: StudioEvent }>(state.editingEvent ? `/events/${state.editingEvent.id}` : "/events", { method: state.editingEvent ? "PUT" : "POST", body: data });
    state.events = [...state.events.filter((item) => item.id !== result.event.id), result.event];
    eventDialog.close();
    render();
  } catch (error) { $("[data-event-message]").textContent = (error as Error).message; }
});

$("[data-delete-event]").addEventListener("click", async () => {
  if (!state.editingEvent || !confirm("Delete this event?")) return;
  await api(`/events/${state.editingEvent.id}`, { method: "DELETE" });
  state.events = state.events.filter((item) => item.id !== state.editingEvent!.id);
  eventDialog.close();
  render();
});

$$("[data-close]").forEach((button) => button.addEventListener("click", () => leave(button.closest("dialog")!)));
postDialog.addEventListener("close", () => {
  state.editing = null;
  framePicker.open = false;
  loadFrames();
  $("[data-preview]").innerHTML = "";
  history.replaceState(null, "", location.pathname);
});

load().catch(() => showLogin());
