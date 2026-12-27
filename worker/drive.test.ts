import assert from "node:assert/strict";
import test from "node:test";
import { folderId, parseFolder, resolveDrive } from "./drive.ts";

const id = (letter: string) => letter.repeat(28);
const entry = (letter: string, type: string, name: string) => `<div class="flip-entry" id="entry-${id(letter)}"><a href="https://drive.google.com/file/d/${id(letter)}/view?usp=drive_web"><img src="https://drive-thirdparty.googleusercontent.com/16/type/${type}" alt=""/><div class="flip-entry-title">${name}</div></a></div>`;
const listing = entry("a", "image/jpeg", "one.jpg") + entry("b", "video/quicktime", "two.mov") + entry("c", "application/pdf", "notes.pdf")
  + `<div class="flip-entry" id="x"><a href="https://drive.google.com/drive/folders/${id("d")}"><div class="flip-entry-title">More</div></a></div>`;
const reply = (body: string, status = 200, type = "text/html") => (async () => new Response(body, { status, headers: { "content-type": type } })) as unknown as typeof fetch;

test("folder links are recognised with and without an account number", () => {
  assert.equal(folderId(`https://drive.google.com/drive/folders/${id("d")}?usp=sharing`), id("d"));
  assert.equal(folderId(`https://drive.google.com/drive/u/0/folders/${id("d")}`), id("d"));
  assert.equal(folderId(`https://drive.google.com/file/d/${id("a")}/view`), "");
  assert.equal(folderId(`https://example.com/folders/${id("d")}`), "");
});
test("a folder gives its photos and videos and leaves the rest", () => {
  const found = parseFolder(listing);
  assert.deepEqual(found.items.map((item) => item.kind), ["photo", "video"]);
  assert.equal(found.skipped, 1); assert.equal(found.subfolders, 1);
});
test("private folders and files explain how to share them", async () => {
  assert.match((await resolveDrive(`https://drive.google.com/drive/folders/${id("d")}`, "photo", reply("no", 404))).error!, /Anyone with the link/);
  assert.match((await resolveDrive(`https://drive.google.com/file/d/${id("a")}/view`, "photo", reply("sign in"))).error!, /Anyone with the link/);
});
test("a shared file is added", async () => {
  const result = await resolveDrive(`https://drive.google.com/file/d/${id("a")}/view`, "video", reply("x", 200, "image/png"));
  assert.equal(result.error, undefined); assert.equal(result.items[0].kind, "video");
});
