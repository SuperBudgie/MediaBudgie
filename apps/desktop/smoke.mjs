import { _electron as electron } from "playwright-core";
import executablePath from "electron";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { Workspace, ContentService } from "../../dist/packages/core/src/index.js";

const tmp = await mkdtemp(path.join(tmpdir(), "mb-ui-"));
const root = path.join(tmp, "workspace");
const workspace = await Workspace.create(root, "Field Notes");
const content = new ContentService(workspace);
const original = await content.create({ type: "article", title: "First", body: "An opening." });
let app;
try {
  app = await electron.launch({
    executablePath,
    args: [
      ...(process.platform === "linux" && !process.env.DISPLAY
        ? ["--ozone-platform=headless", "--disable-gpu"]
        : []),
      "--user-data-dir=" + path.join(tmp, "profile"),
      ".",
      "--workspace=" + root,
    ],
    timeout: 20000,
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.waitForSelector("article p");
  assert.equal(await page.locator("#contacts").isVisible(), false);
  assert.equal(await page.textContent("#workspace"), "workspace");
  await page.waitForSelector("nav [aria-label=private]");
  await page.selectOption("#visibility", "public");
  await page.waitForSelector("nav [aria-label=public]");
  await page.selectOption("#mode", "edit");
  await page.fill("#body", "## A walk\n\n你好");
  await page.waitForSelector("#output h2:has-text('A walk')");
  await page.click("#expand");
  await page.waitForSelector("body.expanded");
  await page.keyboard.press("Escape");
  await page.click("#sidebar");
  assert.equal(await page.locator("aside").isVisible(), false);
  await page.click("#sidebar");
  await page.click("[popovertarget=files]");
  await page.waitForSelector("#openFolder");
  await page.keyboard.press("Escape");
  await page.click("#theme");
  await page.waitForSelector("dialog b:has-text('default')");
  await page.click("#dismiss");
  await page.click("#panel");
  await page.fill("#author", "Field Notes");
  await page.waitForFunction(() =>
    document.querySelector("#state").textContent.includes("Saved locally"),
  );
  const saved = await content.read(original.id);
  assert.equal(saved.properties.visibility, "public");
  assert.equal(saved.body, "## A walk\n\n你好");
  assert.equal(saved.properties.author, "Field Notes");
  await page.click("#publish");
  await page.waitForSelector("#site");
  await page.waitForSelector("#output h2");
  await page.click("#manage");
  for (const name of ["WeChat", "Writer", "S3"]) {
    await page.getByText("＋ Install " + name, { exact: true }).click();
    await page.waitForSelector("dialog b:has-text('" + name + "')");
  }
  await page.click("#dismiss");
  await page.selectOption("#destination", "superbudgie.wechat/preview");
  await page.waitForSelector("#output p:has-text('你好')");
  await page.click("#contacts button:has-text('Writer')");
  await page.click("button:has-text('Start chat')");
  await page.waitForSelector("#prompt");
  await page.click("#publish");
  await page.click("#returnChat");
  await page.waitForSelector("#prompt");
  await page.click("#leave");
  await page.click("#add");
  await page.fill("dialog input", "测试");
  await page.click("dialog .primary");
  await page.waitForSelector("#body");
  await page.fill("#body", "New private draft");
  await page.click("nav button:has-text('First')");
  await page.waitForFunction(() => document.querySelector("#title").textContent === "First");
  const created = (await content.tree()).find((item) => item.title === "测试");
  assert.equal((await content.read(created.id)).body, "New private draft");
  await content.update(original.id, { revision: saved.revision, body: "Outside edit" });
  await page.fill("#body", "Unsaved draft");
  await page.waitForSelector("#error:has-text('Revision conflict')");
  assert.equal(await page.inputValue("#body"), "Unsaved draft");
  assert.equal((await content.read(original.id)).body, "Outside edit");

  await page.click("#reload");
  await page.getByText("Discard draft and reload").click();
  await page.waitForFunction(() => document.querySelector("#body").value === "Outside edit");
  await page.setViewportSize({ width: 800, height: 600 });
  await page.waitForSelector("#inspector", { state: "hidden" });
  await page.fill("#body", "Save on close");
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].close();
  });
  await page.waitForEvent("close", { timeout: 6000 }).catch((error) => {
    if (!page.isClosed()) throw error;
  });
  assert.equal((await content.read(original.id)).body, "Save on close");
  console.log("Desktop smoke passed");
} finally {
  await app?.close();
  await rm(tmp, { recursive: true, force: true, maxRetries: 4 });
}
