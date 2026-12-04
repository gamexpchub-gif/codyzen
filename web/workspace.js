// CodyZen Code — Workspace: ফাইল ট্রি, ট্যাব আর কোড editor।
// প্রজেক্টের ফাইল থাকে chat.files-এ ({ path: content })। আপনি edit করলে সেখানে সেভ হয়,
// AI কোনো ফাইল লিখলেও সেখানে চলে আসে, আর পরের প্রশ্নে AI এই ফাইলগুলোই দেখে।

import { CodyZenProject as Project } from "./project.js";
import { icon } from "./icons.js";
import { API, saveChats, projectFiles, esc } from "./store.js";

const $ = (id) => document.getElementById(id);
let els;
let chat = null;          // এখন খোলা প্রজেক্ট (Code মোডের চ্যাট)
let editor = null;        // CodeMirror (প্রথমবার খুললে লোড হয়)
let editorLoading = null;
let languageLabel = () => "";
let tabs = [];            // খোলা ফাইলগুলোর path
let active = null;        // এখন যে ফাইল দেখা যাচ্ছে
const collapsed = new Set();
let recentlyChanged = new Set();
let saveTimer = null;
let hooks = {};
let runStatus = null;      // সার্ভারে কোড চালানো যায় কি না
let runStatusAt = 0;
let runController = null;  // চলমান Run থামানোর জন্য
let lastRun = null;        // { command, exit, output } — "Fix with CodyZen"-এর জন্য

const filesOf = (c) => projectFiles(c, Project.mergeFiles);
const files = () => (chat ? filesOf(chat) : {});

export const isOpen = () => !!els && !els.ws.hidden;
export const activePath = () => active;

// ---------------------------------------------------------------------------
// editor লোড করা (একবারই)
// ---------------------------------------------------------------------------
async function ensureEditor() {
  if (editor) return editor;
  if (!editorLoading) {
    editorLoading = import("./vendor/codemirror.js").then((cm) => {
      languageLabel = cm.languageLabel;
      editor = cm.createEditor(els.editor, {
        theme: document.documentElement.dataset.theme,
        onChange: onEdit,
        onCursor: ({ line, col }) => { els.cursor.textContent = `Ln ${line}, Col ${col}`; },
      });
      return editor;
    });
  }
  return editorLoading;
}

// থিম বদলালে editor-এর রংও বদলানো
new MutationObserver(() => editor?.setTheme(document.documentElement.dataset.theme))
  .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ---------------------------------------------------------------------------
// খোলা / বন্ধ
// ---------------------------------------------------------------------------
function resetTerminal() {
  runController?.abort();
  lastRun = null;
  if (els) { els.termOut.textContent = ""; els.termFix.hidden = true; }
}

export async function open(c, path) {
  if (chat !== c) {
    resetTerminal();
    chat = c;
    tabs = [];
    active = null;
    editor?.clear();
  }
  els.ws.hidden = false;
  els.view.classList.add("ws-open");
  setPane("editor");
  render();
  refreshRunStatus();
  await ensureEditor();
  const target = path && files()[path] !== undefined ? path : active ?? pickDefault();
  if (target) openFile(target);
  else showEmpty();
}

export function close() {
  if (!els) return;
  els.ws.hidden = true;
  els.view.classList.remove("ws-open", "ws-pane-chat", "ws-pane-editor");
}

/** অন্য চ্যাটে গেলে বা নতুন চ্যাট শুরু হলে */
export function detach() {
  resetTerminal();
  close();
  chat = null;
  tabs = [];
  active = null;
  editor?.clear();
}

function pickDefault() {
  const paths = Object.keys(files());
  return paths.find((p) => /(^|\/)index\.html?$/i.test(p)) ?? paths.find((p) => !/readme/i.test(p)) ?? paths[0] ?? null;
}

/** মোবাইলে: Editor না Chat দেখাবে */
export function setPane(pane) {
  els.view.classList.toggle("ws-pane-chat", pane === "chat");
  els.view.classList.toggle("ws-pane-editor", pane === "editor");
}

// ---------------------------------------------------------------------------
// ফাইল খোলা, edit, সেভ
// ---------------------------------------------------------------------------
async function openFile(path) {
  const text = files()[path];
  if (text === undefined) return;
  await ensureEditor();
  if (!tabs.includes(path)) tabs.push(path);
  active = path;
  editor.open(path, text);
  els.empty.hidden = true;
  els.editor.hidden = false;
  els.lang.textContent = languageLabel(path);
  els.tree.classList.remove("open");
  // ফোল্ডার বন্ধ থাকলে খুলে দেওয়া
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) collapsed.delete(parts.slice(0, i).join("/"));
  render();
}

function showEmpty() {
  active = null;
  els.editor.hidden = true;
  els.empty.hidden = false;
  els.lang.textContent = "";
  els.cursor.textContent = "";
  render();
}

function onEdit(path, text) {
  if (!chat || files()[path] === undefined) return;
  files()[path] = text;
  chat.updatedAt = Date.now();
  els.saved.textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 500);
}

function persist() {
  const ok = saveChats();
  els.saved.textContent = ok ? "Saved" : "Not saved — browser storage is full. Download a ZIP.";
  els.saved.classList.toggle("bad", !ok);
  hooks.onFilesChanged?.();
}

/** AI উত্তর দিলে: নতুন বা বদলানো ফাইলগুলো workspace-এ বসানো */
export function applyFromReply(c, replyText) {
  const changed = [];
  const f = filesOf(c);
  for (const { path, code } of Project.parseFiles(replyText)) {
    if (f[path] !== code) { f[path] = code; changed.push(path); }
  }
  if (!changed.length) return changed;
  c.updatedAt = Date.now();
  if (chat === c) {
    for (const p of changed) editor?.replace(p, f[p]);
    recentlyChanged = new Set(changed);
    setTimeout(() => { recentlyChanged.clear(); if (isOpen()) render(); }, 6000);
    if (isOpen()) {
      if (!active) openFile(changed.find((p) => /\.html?$/i.test(p)) ?? changed[0]);
      else render();
    }
  }
  return changed;
}

// ---------------------------------------------------------------------------
// ফাইল ট্রি আর ট্যাব আঁকা
// ---------------------------------------------------------------------------
function buildTree(paths) {
  const root = { dirs: new Map(), files: [] };
  for (const p of paths) {
    const parts = p.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts.slice(0, i + 1).join("/");
      if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { key, dirs: new Map(), files: [] });
      node = node.dirs.get(parts[i]);
    }
    node.files.push(p);
  }
  return root;
}

function treeHTML(node, depth) {
  let out = "";
  const pad = `style="padding-left:${10 + depth * 14}px"`;
  for (const [name, dir] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
    const isClosed = collapsed.has(dir.key);
    out += `<div class="tr dir" data-dir="${esc(dir.key)}" ${pad} role="treeitem" aria-expanded="${!isClosed}">
      <span class="tw">${icon(isClosed ? "chevron" : "chevronDown", 14)}</span>${icon("folder", 16, "fd")}<span class="tn">${esc(name)}</span>
      <span class="ta"><button type="button" data-act="rename" aria-label="Rename folder">${icon("pencil", 14)}</button><button type="button" data-act="delete" aria-label="Delete folder">${icon("trash", 14)}</button></span></div>`;
    if (!isClosed) out += treeHTML(dir, depth + 1);
  }
  for (const p of node.files.sort((a, b) => a.localeCompare(b))) {
    const name = p.split("/").pop();
    const cls = `tr file${p === active ? " active" : ""}${recentlyChanged.has(p) ? " changed" : ""}`;
    out += `<div class="${cls}" data-path="${esc(p)}" ${pad} role="treeitem" tabindex="0">
      <span class="tw"></span><span class="fi" style="--fc:${Project.fileColor(p)}">${icon("file", 15)}</span><span class="tn">${esc(name)}</span>
      <span class="ta"><button type="button" data-act="rename" aria-label="Rename file">${icon("pencil", 14)}</button><button type="button" data-act="delete" aria-label="Delete file">${icon("trash", 14)}</button></span></div>`;
  }
  return out;
}

function render() {
  if (!els || !chat) return;
  const f = files();
  const paths = Object.keys(f);
  els.name.textContent = chat.title;
  els.count.textContent = `${paths.length} file${paths.length === 1 ? "" : "s"}`;
  els.treeList.innerHTML = paths.length
    ? treeHTML(buildTree(paths), 0)
    : `<p class="tree-empty">No files yet.<br>Ask CodyZen to build something, create a file, or upload a project.</p>`;
  tabs = tabs.filter((t) => f[t] !== undefined);
  els.tabs.innerHTML = tabs.map((t) => `
    <div class="tab${t === active ? " active" : ""}" data-path="${esc(t)}" role="tab" aria-selected="${t === active}">
      <span class="fi" style="--fc:${Project.fileColor(t)}">${icon("file", 13)}</span>
      <span class="tn">${esc(t.split("/").pop())}</span>
      <button type="button" class="tx" aria-label="Close ${esc(t)}">${icon("x", 13)}</button>
    </div>`).join("");
  els.tabs.hidden = !tabs.length;
  els.zip.disabled = !paths.length;
  renderRunControls();
}

// ---------------------------------------------------------------------------
// কাজ: নতুন ফাইল, নাম বদল, মুছা, আপলোড, চালানো, ZIP
// ---------------------------------------------------------------------------
async function newFile(prefix = "") {
  const name = await hooks.askText("New file", prefix, "e.g. src/app.js");
  const path = name && Project.cleanPath(name);
  if (!path) return;
  if (files()[path] !== undefined) { openFile(path); return; }
  files()[path] = "";
  persist();
  await openFile(path);
  editor.focus();
}

async function renamePath(from, isDir) {
  const to = Project.cleanPath((await hooks.askText(isDir ? "Rename folder" : "Rename file", from)) ?? "");
  if (!to || to === from) return;
  const f = files();
  const moves = isDir
    ? Object.keys(f).filter((p) => p.startsWith(`${from}/`)).map((p) => [p, to + p.slice(from.length)])
    : [[from, to]];
  if (moves.some(([, n]) => f[n] !== undefined)) { alert("A file with that name already exists."); return; }
  for (const [o, n] of moves) {
    f[n] = f[o];
    delete f[o];
    editor?.rename(o, n);
    tabs = tabs.map((t) => (t === o ? n : t));
    if (active === o) active = n;
  }
  persist();
  render();
}

function deletePath(path, isDir) {
  const f = files();
  const targets = isDir ? Object.keys(f).filter((p) => p.startsWith(`${path}/`)) : [path];
  const what = isDir ? `the folder “${path}” and its ${targets.length} files` : `“${path}”`;
  if (!confirm(`Delete ${what}? This can't be undone.`)) return;
  for (const p of targets) {
    delete f[p];
    editor?.forget(p);
  }
  if (targets.includes(active)) {
    active = null;
    const next = tabs.filter((t) => !targets.includes(t)).pop();
    if (next) openFile(next); else showEmpty();
  }
  persist();
  render();
}

function closeTab(path) {
  const i = tabs.indexOf(path);
  tabs = tabs.filter((t) => t !== path);
  if (active === path) {
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (next) openFile(next); else showEmpty();
  } else {
    render();
  }
}

async function addUploads(list) {
  const f = files();
  const batch = new Map();     // আলাদা ফাইল বা ফোল্ডার থেকে
  const fromZip = new Map();   // ZIP থেকে (ভেতরের ওপরের ফোল্ডার আগেই বাদ)
  const skipped = [];
  let folderUpload = false;
  for (const file of list) {
    const rel = file.webkitRelativePath || file.name;
    if (/\.zip$/i.test(file.name)) {
      try {
        const z = await Project.readZip(await file.arrayBuffer());
        for (const [p, c] of z.files) fromZip.set(p, c);
        skipped.push(...z.skipped);
      } catch (e) {
        alert(`${file.name}: ${e.message}`);
      }
      continue;
    }
    if (/(^|\/)(\.git|node_modules|__MACOSX)\//.test(rel)) continue;
    if (file.webkitRelativePath) folderUpload = true;
    const text = Project.decodeText(new Uint8Array(await file.arrayBuffer()));
    const path = Project.cleanPath(rel);
    if (text === null) skipped.push(rel);
    else if (path) batch.set(path, text);
  }
  // ফোল্ডার আপলোডে ওপরের ফোল্ডারের নাম (যেমন "my-app/") বাদ দেওয়া
  const added = new Map([...(folderUpload ? Project.stripCommonRoot(batch) : batch), ...fromZip]);
  for (const [p, c] of added) {
    f[p] = c;
    editor?.replace(p, c);
  }
  persist();
  render();
  if (!active) { const d = pickDefault(); if (d) openFile(d); }
  const note = skipped.length ? ` Skipped ${skipped.length} image, binary or very large file(s).` : "";
  if (added.size || skipped.length) hooks.toast?.(`Added ${added.size} file${added.size === 1 ? "" : "s"}.${note}`);
}

// ---------------------------------------------------------------------------
// টার্মিনাল: sandbox-এ কোড চালানো
// ---------------------------------------------------------------------------
const fileMap = () => new Map(Object.entries(files()));
const CUSTOM = "__custom__";

async function refreshRunStatus(force = false) {
  if (!force && runStatus && Date.now() - runStatusAt < 30_000) return;
  try {
    runStatus = await (await fetch(`${API}/api/run/status`)).json();
  } catch {
    runStatus = { status: "error", detail: "Can't reach the CodyZen server." };
  }
  runStatusAt = Date.now();
  renderRunControls();
}

function targets() {
  const list = Project.detectTargets(fileMap());
  if (chat?.runCustom) {
    list.push({ id: CUSTOM, language: Project.languageForCommand(chat.runCustom), command: chat.runCustom, label: chat.runCustom });
  }
  return list;
}

function selectedTarget() {
  const list = targets();
  return list.find((t) => t.id === chat?.runTarget) ?? list[0] ?? null;
}

function renderRunControls() {
  if (!els || !chat) return;
  const list = targets();
  const sel = selectedTarget();
  const web = !!Project.findEntry(fileMap());
  const canRun = runStatus?.status === "ok";
  els.termTarget.innerHTML =
    list.map((t) => `<option value="${esc(t.id)}"${t.id === sel?.id ? " selected" : ""}>${esc(t.label)}</option>`).join("") +
    `<option value="${CUSTOM}:new">Custom command…</option>`;
  els.preview.hidden = !web;
  // Run: চালানোর মতো কিছু থাকলে টার্মিনালে, না থাকলে web প্রিভিউ
  els.run.disabled = runController ? false : !(sel ? canRun : web);
  els.run.title = sel && !canRun ? runStatus?.detail ?? "" : "Run (Ctrl+Enter)";
  els.termRun.disabled = !runController && (!sel || !canRun);
  els.termRun.innerHTML = runController ? `${icon("stop", 14)}<span>Stop</span>` : `${icon("play", 14)}<span>Run</span>`;
  els.termRun.classList.toggle("stop", !!runController);
  els.run.classList.toggle("stop", !!runController);
  els.run.querySelector(".lbl").textContent = runController ? "Stop" : "Run";
  els.termNote.textContent = !runStatus ? "" : canRun ? `Python 3.12 · Node 22 · no internet · ${runStatus.limits?.timeout ?? 20}s limit` : runStatus.detail;
}

function toggleTerminal(show = els.term.hidden) {
  els.term.hidden = !show;
  els.termBtn.classList.toggle("on", show);
  if (show) refreshRunStatus();
}

function out(text, cls = "") {
  const span = document.createElement("span");
  if (cls) span.className = cls;
  span.textContent = text;
  els.termOut.append(span);
  els.termOut.scrollTop = els.termOut.scrollHeight;
}

async function runSelected() {
  if (runController) { runController.abort(); return; }
  const t = selectedTarget();
  if (!t) {
    const html = Project.buildPreview(fileMap());
    if (html) hooks.openPreview(html, chat.title);
    return;
  }
  await execute(t, els.termStdin.value);
}

/**
 * একটা কমান্ড sandbox-এ চালানো; টার্মিনালে দেখায় আর ফল ফেরত দেয়:
 * { command, ok, exit, output, note, stopped, error }
 */
async function execute(t, stdin = "") {
  toggleTerminal(true);
  await refreshRunStatus();
  if (runStatus?.status !== "ok") {
    const error = runStatus?.detail ?? "Running code is not available.";
    out(`${error}\n`, "err");
    return { command: t.command, ok: false, error };
  }
  clearTimeout(saveTimer);
  persist();
  els.termFix.hidden = true;
  els.termOut.textContent = "";
  out(`$ ${t.command}\n`, "cmd");
  runController = new AbortController();
  renderRunControls();
  const started = Date.now();
  let output = "";
  let end = null;
  let stopped = false;
  let error = null;
  try {
    const res = await fetch(`${API}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: t.language, command: t.command, files: files(), stdin }),
      signal: runController.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Server error (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const raw = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!raw) continue;
        const ev = JSON.parse(raw);
        if (ev.error) throw new Error(ev.error);
        if (ev.stream) { out(ev.data, ev.stream === "stderr" ? "err" : ""); output += ev.data; }
        if ("exit" in ev) end = ev;
      }
    }
  } catch (err) {
    if (err.name === "AbortError") { stopped = true; out("\n■ Stopped.\n", "meta"); }
    else { error = err.message; out(`\n${err.message}\n`, "err"); }
  } finally {
    runController = null;
    renderRunControls();
  }
  if (!end) return { command: t.command, ok: false, output, stopped, error: error ?? (stopped ? null : "No result") };
  const secs = ((end.duration_ms ?? Date.now() - started) / 1000).toFixed(1);
  let note;
  if (end.timed_out) note = `⏱ Stopped: took longer than ${runStatus?.limits?.timeout ?? 20}s.`;
  else if (end.truncated) note = "✂ Stopped: the output was too long.";
  else if (end.killed) note = `⚠ Stopped: ran out of memory (limit ${runStatus?.limits?.memory ?? "512m"}).`;
  else note = `${end.exit === 0 ? "✓" : "✗"} Exited with code ${end.exit} in ${secs}s.`;
  const ok = end.exit === 0 && !end.timed_out && !end.truncated;
  out(`\n${note}\n`, ok ? "ok" : "meta");
  lastRun = { command: t.command, exit: end.exit, output, note };
  els.termFix.hidden = ok || !!hooks.agentBusy?.();
  return { command: t.command, ok, exit: end.exit, output, note, secs };
}

// --- Agent-এর জন্য ---------------------------------------------------------
/** কী চালিয়ে কাজ যাচাই হবে: test থাকলে test, নইলে বেছে রাখা বা প্রথম কমান্ড */
export function agentTarget() {
  if (!chat) return null;
  const list = targets();
  return list.find((t) => /pytest|npm test/.test(t.command)) ?? selectedTarget() ?? list[0] ?? null;
}

export async function runAgentCheck(target) {
  return execute(target, els.termStdin.value);
}

export function stopRun() { runController?.abort(); }

export async function sandboxReady() {
  await refreshRunStatus(true);
  return runStatus?.status === "ok";
}

function fixWithCodyZen() {
  if (!lastRun || !hooks.ask) return;
  const tail = lastRun.output.length > 4000 ? `…\n${lastRun.output.slice(-4000)}` : lastRun.output;
  hooks.ask(
    `I ran \`${lastRun.command}\` and it failed. ${lastRun.note}\n\nTerminal output:\n\`\`\`text\n${tail.trim() || "(no output)"}\n\`\`\`\n\nPlease find the cause and give me the fixed files.`,
  );
}

async function onTargetChange() {
  const v = els.termTarget.value;
  if (v === `${CUSTOM}:new`) {
    const cmd = await hooks.askText("Custom command", chat.runCustom ?? "", "e.g. python3 -m mypkg --help");
    if (cmd) { chat.runCustom = cmd; chat.runTarget = CUSTOM; persist(); }
  } else {
    chat.runTarget = v;
    persist();
  }
  renderRunControls();
}

// ---------------------------------------------------------------------------
export function initWorkspace(h) {
  hooks = h;
  els = {
    view: $("view-chat"), ws: $("workspace"), name: $("wsName"), count: $("wsCount"),
    tree: $("wsTree"), treeList: $("wsTreeList"), tabs: $("wsTabs"), editor: $("wsEditor"), empty: $("wsEmpty"),
    cursor: $("wsCursor"), lang: $("wsLang"), saved: $("wsSaved"),
    run: $("wsRun"), zip: $("wsZip"), close: $("wsClose"), newFile: $("wsNewFile"),
    upload: $("wsUpload"), uploadMenu: $("wsUploadMenu"), fileInput: $("wsFileInput"), dirInput: $("wsDirInput"),
    filesBtn: $("wsFilesBtn"), chatBtn: $("wsChatBtn"),
    preview: $("wsPreview"), termBtn: $("wsTermBtn"), term: $("wsTerm"), termTarget: $("termTarget"),
    termRun: $("termRun"), termFix: $("termFix"), termClear: $("termClear"), termClose: $("termClose"),
    termStdinBtn: $("termStdinBtn"), termStdin: $("termStdin"), termOut: $("termOut"), termNote: $("termNote"),
  };

  els.close.onclick = () => close();
  els.newFile.onclick = () => newFile();
  els.run.onclick = runSelected;
  els.termRun.onclick = runSelected;
  els.preview.onclick = () => {
    const html = Project.buildPreview(fileMap());
    if (html) hooks.openPreview(html, chat.title);
  };
  els.termBtn.onclick = () => toggleTerminal();
  els.termClose.onclick = () => toggleTerminal(false);
  els.termClear.onclick = () => { els.termOut.textContent = ""; els.termFix.hidden = true; };
  els.termFix.onclick = fixWithCodyZen;
  els.termTarget.onchange = onTargetChange;
  els.termStdinBtn.onclick = () => {
    els.termStdin.hidden = !els.termStdin.hidden;
    els.termStdinBtn.classList.toggle("on", !els.termStdin.hidden);
    if (!els.termStdin.hidden) els.termStdin.focus();
  };
  els.zip.onclick = () => hooks.downloadZip(new Map(Object.entries(files())), chat.title);
  els.filesBtn.onclick = () => els.tree.classList.toggle("open");
  els.chatBtn.onclick = () => setPane("chat");

  els.upload.onclick = (e) => { e.stopPropagation(); els.uploadMenu.hidden = !els.uploadMenu.hidden; };
  document.addEventListener("click", (e) => { if (!e.target.closest(".ws-upload")) els.uploadMenu.hidden = true; });
  els.uploadMenu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-up]");
    if (!b) return;
    els.uploadMenu.hidden = true;
    (b.dataset.up === "dir" ? els.dirInput : els.fileInput).click();
  });
  for (const input of [els.fileInput, els.dirInput]) {
    input.addEventListener("change", async () => {
      await addUploads([...input.files]);
      input.value = "";
    });
  }

  // ফাইল টেনে এনে ছাড়লেও আপলোড
  els.ws.addEventListener("dragover", (e) => { e.preventDefault(); els.ws.classList.add("drop"); });
  els.ws.addEventListener("dragleave", (e) => { if (!els.ws.contains(e.relatedTarget)) els.ws.classList.remove("drop"); });
  els.ws.addEventListener("drop", (e) => {
    e.preventDefault();
    els.ws.classList.remove("drop");
    if (chat && e.dataTransfer?.files?.length) addUploads([...e.dataTransfer.files]);
  });

  els.treeList.addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]");
    const row = e.target.closest(".tr");
    if (!row) return;
    const isDir = row.classList.contains("dir");
    const key = isDir ? row.dataset.dir : row.dataset.path;
    if (act) {
      e.stopPropagation();
      if (act.dataset.act === "rename") renamePath(key, isDir);
      else deletePath(key, isDir);
      return;
    }
    if (isDir) {
      if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
      render();
    } else {
      openFile(key);
    }
  });
  els.treeList.addEventListener("keydown", (e) => {
    const row = e.target.closest(".tr.file");
    if (row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openFile(row.dataset.path); }
  });

  els.tabs.addEventListener("click", (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    if (e.target.closest(".tx")) closeTab(tab.dataset.path);
    else openFile(tab.dataset.path);
  });
  els.tabs.addEventListener("auxclick", (e) => {
    const tab = e.target.closest(".tab");
    if (tab && e.button === 1) closeTab(tab.dataset.path);
  });

  // Ctrl+S: সাথে সাথে সেভ (এমনিতেও নিজে নিজে সেভ হয়); Ctrl+Enter: Run
  document.addEventListener("keydown", (e) => {
    if (!isOpen() || !(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase() === "s") {
      e.preventDefault();
      clearTimeout(saveTimer);
      persist();
    } else if (e.key === "Enter" && els.ws.contains(document.activeElement)) {
      e.preventDefault();
      if (!els.run.disabled) runSelected();
    }
  });
}
