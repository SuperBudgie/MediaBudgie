"use strict";
const narrow = matchMedia("(max-width:1050px)");
if (narrow.matches) document.body.classList.add("collapsed");
narrow.onchange = () => document.body.classList.toggle("collapsed", narrow.matches);
const $ = (id) => document.getElementById(id);
const api = (op, args = {}) => window.desk.ask({ ...args, op });
const el = (tag, text) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  return n;
};
const icon = (name) => {
  const n = el("i");
  n.dataset.lucide = name;
  return n;
};
const icons = () => lucide.createIcons();
const article = document.querySelector("article"),
  main = document.querySelector("main"),
  dialog = document.querySelector("dialog"),
  form = $("dialogBody"),
  body = $("body");
let index,
  doc,
  agents = [],
  timer,
  saving,
  dirty = false,
  chat,
  answer,
  renderId = 0,
  locked = false;
function error(e) {
  const message = e.message || String(e);
  if (dialog.open) {
    form.append(el("p", message));
    return;
  }
  $("error").hidden = false;
  $("error").firstElementChild.textContent = message;
  $("reload").hidden = !doc;
}
function run(fn) {
  return async () => {
    try {
      await fn();
    } catch (e) {
      error(e);
    }
  };
}
function button(text, fn) {
  const b = el("button", text);
  b.onclick = run(fn);
  return b;
}
function popup(title) {
  $("heading").textContent = title;
  form.replaceChildren();
  if (!dialog.open) dialog.showModal();
}
function count() {
  const str = body.value;
  const words = Array.from(
    new Intl.Segmenter(undefined, { granularity: "word" }).segment(str),
  ).filter((x) => x.isWordLike).length;
  $("words").textContent = words;
  $("stats").textContent = words + " words   ·   " + [...str].length + " characters";
}
function changed() {
  dirty = true;
  $("state").textContent = "Unsaved";
  $("state").classList.add("dirty");
  clearTimeout(timer);
  timer = setTimeout(run(flush), 500);
}
async function flush() {
  clearTimeout(timer);
  if (saving) return saving;
  saving = (async () => {
    while (dirty && doc) {
      dirty = false;
      $("state").textContent = "Saving…";
      const properties = {};
      for (const key of ["visibility", "author", "description"]) {
        const value = $(key).value;
        if (value !== (doc.properties[key] ?? "")) properties[key] = value;
      }
      try {
        doc = await api("save", {
          id: doc.id,
          revision: doc.revision,
          body: body.value,
          properties,
        });
      } catch (e) {
        dirty = true;
        $("state").textContent = "Save failed";
        throw e;
      }
    }
    if (doc) {
      $("state").textContent = "✓  Saved locally";
      $("state").classList.remove("dirty");
    }
  })();
  try {
    await saving;
  } finally {
    saving = null;
  }
}
async function transition(fn) {
  if (locked) return;
  locked = true;
  document.body.inert = true;
  try {
    await flush();
    await fn();
  } finally {
    document.body.inert = false;
    locked = false;
  }
}
function tree() {
  const nav = $("tree"),
    filter = $("search").value.toLowerCase();
  const expanded = new Set([...nav.querySelectorAll("details[open]")].map((n) => n.dataset.path));
  nav.replaceChildren();
  const parents = new Map([["content", nav]]);
  for (const item of index.tree) {
    const parent = parents.get(item.path.slice(0, item.path.lastIndexOf("/"))) || nav;
    if (item.kind === "folder") {
      const d = el("details"),
        s = el("summary"),
        list = el("div");
      d.dataset.path = item.path;
      d.open = !!filter || expanded.has(item.path) || !!doc?.path.startsWith(item.path + "/");
      s.append(icon("chevron-right"), icon("folder"), el("span", item.title));
      d.append(s, list);
      parent.append(d);
      parents.set(item.path, list);
    } else if (item.title.toLowerCase().includes(filter)) {
      const b = button("", () => transition(async () => show(await api("read", { id: item.id }))));
      b.title = item.title;
      b.append(
        icon(
          { note: "notebook", video: "video", post: "message-square", page: "panels-top-left" }[
            item.type
          ] || "file-text",
        ),
        el("span", item.title),
      );
      if (item.id === doc?.id) b.className = "selected";
      parent.append(b);
    }
  }
  icons();
}
function modes() {
  const mode = $("mode"),
    old = mode.value;
  mode.replaceChildren(
    new Option("Edit Markdown", "edit"),
    new Option("Read", "read"),
    new Option("Website preview", "site"),
  );
  for (const a of agents)
    for (const c of a.contributes.channels || []) {
      if (c.contentTypes.includes(doc?.properties.type)) {
        const option = new Option(c.title, a.id + "/" + c.id);
        mode.add(option);
      }
    }
  if ([...mode.options].some((o) => o.value === old)) mode.value = old;
  mode.disabled = !doc;
}
async function render() {
  const token = ++renderId;
  const mode = $("mode").value,
    site = mode === "site";
  body.hidden = mode !== "edit";
  article.hidden = !body.hidden;
  $("site").hidden = $("end").hidden = !site;
  $("site").textContent = index.name + "  /  " + $("crumb").textContent.split(" / ")[0];
  $("end").textContent = "© " + index.name;
  if (!body.hidden) {
    body.focus();
    return;
  }
  article.replaceChildren();
  let html;
  if (mode.includes("/")) {
    const [id, key] = mode.split("/");
    html = (await api("preview", { id, key, body: body.value })).html;
  } else html = marked.parse(body.value);
  if (token !== renderId) return;
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      "p",
      "br",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "em",
      "strong",
      "del",
      "blockquote",
      "code",
      "pre",
      "ul",
      "ol",
      "li",
      "table",
      "thead",
      "tbody",
      "th",
      "td",
      "tr",
      "hr",
      "a",
      "img",
    ],
    ALLOWED_ATTR: ["src", "alt", "title"],
  });
  for (const img of fragment.querySelectorAll("img")) {
    const src = img.getAttribute("src");
    img.removeAttribute("src");
    if (src)
      api("image", { src, doc: doc.id })
        .then((data) => {
          if (data) img.src = data;
        })
        .catch(() => {});
  }
  article.replaceChildren(fragment);
}
async function show(next) {
  doc = next;
  $("attach").checked = false;
  $("paper").hidden = !doc;
  $("start").hidden = !!doc;
  $("properties").hidden = !doc || !!chat;
  $("error").hidden = true;
  main.scrollTop = 0;
  if (doc) {
    $("title").textContent = doc.title;
    const folder = doc.path.slice(0, doc.path.lastIndexOf("/"));
    $("crumb").textContent =
      (index.tree.find((e) => e.path === folder)?.title || index.name) + " / " + doc.title;
    $("type").textContent = doc.properties.type;
    for (const key of ["author", "description", "visibility"])
      $(key).value = doc.properties[key] ?? "";
    body.value = doc.body;
    $("state").textContent = "✓  Saved locally";
    $("state").classList.remove("dirty");
    count();
  } else {
    for (const key of ["crumb", "state", "stats"]) $(key).textContent = "";
    $("start").replaceChildren(
      el("h1", index.name),
      el("p", "Create your first document to start writing."),
      button("＋ New document", create),
    );
  }
  tree();
  modes();
  if (doc) await render();
}
async function refreshAgents() {
  try {
    agents = await api("agents");
  } catch (e) {
    agents = [];
    error(e);
  }
  const contacts = $("contacts");
  contacts.replaceChildren(el("small", "Agents"));
  for (const a of agents.filter((a) => a.chat)) {
    contacts.append(button(a.avatar + "  " + a.name, () => startChat(a)));
  }
  contacts.hidden = contacts.children.length === 1;
  modes();
}
async function connect(next) {
  if (!next) return;
  $("prompt").value = "";
  $("attach").checked = false;
  answer = null;
  index = next;
  chat = null;
  $("chat").hidden = true;
  $("history").replaceChildren();
  $("search").value = "";
  $("workspace").options[0].textContent = index.name;
  $("location").textContent = "Local workspace   ·   " + index.name;
  for (const id of ["search", "assets", "add", "manage"]) $(id).disabled = false;
  const first = index.tree.find((e) => e.kind === "document");
  await show(first ? await api("read", { id: first.id }) : null);
  await refreshAgents();
}
function choose(create) {
  return transition(async () => {
    const next = await api("choose", { create });
    if (next) {
      $("mode").value = "read";
      await connect(next);
    }
  });
}
function create() {
  popup("New document or folder");
  const title = el("input"),
    type = el("select"),
    folder = el("select");
  title.placeholder = "Title";
  for (const v of ["article", "note", "post", "video", "page", "folder"])
    type.add(new Option(v, v));
  folder.add(new Option("Content", ""));
  for (const e of index.tree.filter((e) => e.kind === "folder"))
    folder.add(new Option(e.path, e.path.slice(8)));
  if (doc) folder.value = doc.path.substring(0, doc.path.lastIndexOf("/")).slice(8);
  const submit = button("Create", () =>
    transition(async () => {
      if (!title.value.trim()) throw Error("Enter a title.");
      const isFolder = type.value === "folder";
      const result = await api(isFolder ? "folder" : "create", {
        title: title.value.trim(),
        type: type.value,
        folder: folder.value,
      });
      index = await api("index");
      dialog.close();
      $("search").value = "";
      if (isFolder) tree();
      else {
        $("mode").value = "edit";
        await show(result);
      }
    }),
  );
  submit.className = "primary";
  form.append(title, type, folder, submit);
  title.focus();
  title.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) submit.click();
  };
}
async function assets() {
  popup("Assets");
  form.append(
    button("＋ Import a file", async () => {
      await api("import");
      await assets();
    }),
  );
  for (const asset of await api("assets")) {
    const b = button(
      asset.path.split("/").pop() + " · " + Math.ceil(asset.size / 1024) + " KB",
      async () => {
        dialog.close();
        $("mode").value = "edit";
        await render();
        const ref =
          "../".repeat(doc.path.split("/").length - 1) +
          asset.path
            .split("/")
            .map((part) => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29"))
            .join("/");
        body.setRangeText(
          (asset.type === "images" ? "!" : "") + "[asset](" + ref + ")",
          body.selectionStart,
          body.selectionEnd,
          "end",
        );
        count();
        changed();
      },
    );
    b.disabled = !doc;
    form.append(b);
  }
}
async function manage() {
  popup("Manage agents");
  await refreshAgents();
  for (const a of agents) {
    form.append(el("b", a.avatar + " " + a.name), el("p", a.description));
    const row = el("div");
    row.className = "row";
    const actions = [
      [a.enabled ? "Disable" : "Enable", a.enabled ? "disable" : "enable"],
      ["Uninstall", "uninstall"],
    ];
    if (a.enabled && a.supportsChat)
      actions.unshift([a.chat ? "AI off" : "AI on", a.chat ? "ai-off" : "ai-on"]);
    for (const [label, action] of actions)
      row.append(
        button(label, async () => {
          await leave();
          await api("manage", { action, id: a.id });
          await manage();
          if (doc) await render();
        }),
      );
    form.append(row);
  }
  for (const name of ["writer", "wechat", "s3"])
    if (!agents.some((a) => a.id === "superbudgie." + name)) {
      form.append(
        button("＋ Install " + { writer: "Writer", wechat: "WeChat", s3: "S3" }[name], async () => {
          await api("install", { name });
          await manage();
        }),
      );
    }
}
async function leave() {
  if (chat) await api("stop");
  chat = null;
  answer = null;
  $("chat").hidden = true;
  $("properties").hidden = !doc;
  if (narrow.matches) document.body.classList.add("collapsed");
  $("history").replaceChildren();
  $("prompt").value = "";
  $("attach").checked = false;
}
async function startChat(a) {
  const review = await api("review", { id: a.id });
  popup(a.avatar + " " + a.name);
  form.append(
    el(
      "p",
      "Messages and any included Markdown go to " +
        review.definition.model +
        ". No file access is granted. Starting a new chat ends the previous session.",
    ),
    el("pre", review.definition.instructions),
    button("Start chat", async () => {
      await leave();
      chat = { id: a.id, revision: review.revision };
      dialog.close();
      document.body.classList.remove("collapsed");
      $("properties").hidden = true;
      $("chat").hidden = false;
      $("contact").textContent = a.avatar + " " + a.name;
      $("prompt").focus();
    }),
  );
}
window.desk.delta((chunk) => {
  if (answer) {
    answer.textContent += chunk;
    $("history").scrollTop = $("history").scrollHeight;
  }
});
async function send() {
  const input = $("prompt").value.trim();
  if (!input || !chat || answer) return;
  const attached = $("attach").checked && doc;
  const snapshot = attached ? { id: doc.id, body: body.value } : null;
  const prompt = attached
    ? input + "\nReturn only the full revised Markdown, without a code fence.\n\n" + body.value
    : input;
  const history = $("history"),
    user = el("p", input + (attached ? " · " + doc.title : "")),
    response = el("p", "");
  user.className = "you";
  history.append(user, response);
  answer = response;
  $("attach").checked = false;
  $("prompt").value = "";
  $("send").hidden = true;
  $("stop").hidden = false;
  try {
    await api("send", { ...chat, prompt });
    if (snapshot && response.textContent.trim() && answer === response) {
      history.append(
        button("Review changes", () => {
          popup("Review replacement");
          form.append(
            el("b", "Current"),
            el("pre", body.value),
            el("b", "Proposed"),
            el("pre", response.textContent),
            button("Apply replacement", async () => {
              if (doc?.id !== snapshot.id || body.value !== snapshot.body)
                throw Error("Document changed. Request a new revision.");
              body.value = response.textContent;
              changed();
              count();
              dialog.close();
              await flush();
              await render();
            }),
          );
        }),
      );
    }
  } finally {
    answer = null;
    $("send").hidden = false;
    $("stop").hidden = true;
  }
}
$("stop").onclick = run(leave);
$("leave").onclick = run(leave);
$("send").onclick = run(send);
$("panel").onclick = run(async () => {
  if (chat) {
    await leave();
    if (narrow.matches) document.body.classList.add("collapsed");
  } else document.body.classList.toggle("collapsed");
});
$("workspace").onchange = run(async () => {
  const action = $("workspace").value;
  if (!action) return;
  $("workspace").value = "";
  await choose(action === "new");
});
$("open").onclick = run(() => choose(false));
$("new").onclick = run(() => choose(true));
$("manage").onclick = run(manage);
$("assets").onclick = run(assets);
$("add").onclick = create;
$("mode").onchange = run(async () => {
  try {
    await transition(render);
  } catch (e) {
    $("mode").value = "edit";
    body.hidden = false;
    article.hidden = true;
    $("site").hidden = $("end").hidden = true;
    throw e;
  }
});
$("search").oninput = tree;
$("dismiss").onclick = () => dialog.close();
$("clear").onclick = () => ($("error").hidden = true);
$("reload").onclick = run(async () => {
  if (!doc) return;
  popup("Compare with saved file");
  const next = await api("read", { id: doc.id });
  form.append(
    el("b", "Your draft"),
    el("pre", body.value),
    el("b", "Saved on disk"),
    el("pre", next.body),
    el("p", "Reloading discards unsaved edits to the body and properties."),
    button("Discard draft and reload", async () => {
      clearTimeout(timer);
      if (saving) await saving.catch(() => {});
      const current = await api("read", { id: doc.id });
      if (current.revision !== next.revision)
        throw Error("File changed again. Reopen the comparison.");
      dirty = false;
      dialog.close();
      await show(current);
    }),
    button("Keep editing", () => dialog.close()),
  );
});
body.oninput = () => {
  changed();
  count();
};
for (const key of ["visibility", "author", "description"]) $(key).oninput = changed;
window.onkeydown = (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "k") {
    $("search").focus();
    e.preventDefault();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "s") {
    e.preventDefault();
    run(flush)();
  }
};
window.desk.closing(
  run(async () => {
    if (locked) return;
    try {
      await transition(() => window.desk.quit());
    } catch (e) {
      popup("Unable to save");
      form.append(
        el("p", e.message),
        button("Keep editing", () => dialog.close()),
        button("Discard changes and quit", () => window.desk.quit()),
      );
    }
  }),
);
for (const id of ["search", "assets", "add", "manage"]) $(id).disabled = true;
$("properties").hidden = $("contacts").hidden = true;
modes();
$("mode").value = "read";
icons();
run(async () => connect(await api("initial")))();
