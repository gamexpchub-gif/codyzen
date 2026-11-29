// CodyZen AI — Website-এর চ্যাট লজিক
// চ্যাটগুলো ব্রাউজারেই (localStorage) সেভ থাকে, তাই পেজ রিফ্রেশ করলেও পুরনো কথা থাকে।
// দুই মোড: Chat (শেখা, গল্প, ছোট গেম) আর Code (পুরো প্রজেক্ট বানানো)।

/* global CodyZenProject */
const API = ""; // একই সার্ভার থেকে website চললে খালি রাখুন
const STORE_KEY = "codyzen.chats.v1";
const MODEL_KEY = "codyzen.model";
const MODE_KEY = "codyzen.mode";
const TIER_LABEL = { free: "Free", pro: "Pro", max: "Max" };

const MODES = {
  chat: {
    title: "আমি CodyZen AI",
    text: "গল্প করুন, কোডিং শিখুন, ছোট গেম বানিয়ে সাথে সাথে খেলুন — বাংলা, English যে ভাষায় খুশি।",
    placeholder: "CodyZen-কে জিজ্ঞেস করুন…",
    ideas: [
      "Python-এ loop কী? সহজ করে উদাহরণ দিয়ে বোঝাও",
      "HTML দিয়ে একটা Snake game বানাও",
      "TypeError: 'NoneType' object is not subscriptable — মানে কী?",
    ],
  },
  code: {
    title: "CodyZen Code",
    text: "পুরো প্রজেক্ট বানান — প্ল্যান, সব ফাইল আর README সহ। ZIP নামান, অথবা সাথে সাথে চালিয়ে দেখুন।",
    placeholder: "কী বানাতে চান? যত বিস্তারিত বলবেন, তত ভালো হবে…",
    ideas: [
      "HTML, CSS, JavaScript দিয়ে একটা Todo app বানাও, localStorage-এ সেভ হবে",
      "Flask দিয়ে login system সহ একটা blog বানাও",
      "Node.js আর Express দিয়ে একটা REST API বানাও, products-এর CRUD সহ",
    ],
  },
};

const $ = (id) => document.getElementById(id);
const els = {
  sidebar: $("sidebar"), scrim: $("scrim"), menuBtn: $("menuBtn"),
  newChat: $("newChat"), chatList: $("chatList"), status: $("status"),
  title: $("chatTitle"), messages: $("messages"), welcome: $("welcome"),
  welcomeTitle: $("welcomeTitle"), welcomeText: $("welcomeText"), suggestions: $("suggestions"),
  composer: $("composer"), input: $("input"), send: $("sendBtn"),
  modeSwitch: $("modeSwitch"),
  modelBtn: $("modelBtn"), modelName: $("modelName"), modelMenu: $("modelMenu"),
  preview: $("preview"), previewTitle: $("previewTitle"), previewFrame: $("previewFrame"),
  previewClose: $("previewClose"), previewReload: $("previewReload"),
};

let chats = load();
let currentId = chats[0]?.id ?? null;
let controller = null; // চলমান উত্তর থামানোর জন্য
let models = [];       // সার্ভার থেকে আসা CodyZen মডেলের তালিকা
let plansEnabled = false;
let selectedModel = readPref(MODEL_KEY);
let selectedMode = readPref(MODE_KEY) === "code" ? "code" : "chat";
let previewHtml = "";

// ---------------------------------------------------------------------------
// সেভ / লোড
// ---------------------------------------------------------------------------
function readPref(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage বন্ধ */ }
}
function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; }
  catch { return []; }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(chats.slice(0, 100))); }
  catch { /* storage বন্ধ থাকলেও চ্যাট চলবে, শুধু সেভ হবে না */ }
}
const current = () => chats.find((c) => c.id === currentId);
const modeOf = (chat) => (chat?.mode === "code" ? "code" : "chat");
const activeMode = () => (current() ? modeOf(current()) : selectedMode);

// ---------------------------------------------------------------------------
// Markdown → HTML (ছোট, নিরাপদ: আগে সব escape, তারপর format)
// ---------------------------------------------------------------------------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function inline(s) {
  return esc(s)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
}

function codeBlockHTML(info, code) {
  const lang = info.trim().split(/\s+/)[0] || "";
  const file = CodyZenProject.infoToFile(info);
  const runnable = CodyZenProject.isRunnableHtml(lang, file, code);
  const label = file
    ? `<span class="file">${esc(file)}</span>`
    : `<span>${esc(lang || "code")}</span>`;
  return (
    `<div class="code-block"><div class="code-head">${label}<span class="actions">` +
    (runnable ? `<button type="button" class="run">▶ চালাও</button>` : "") +
    `<button type="button" class="copy">কপি</button></span></div>` +
    `<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre></div>`
  );
}

function renderMarkdown(text) {
  const out = [];
  const parts = text.split("```");
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const nl = part.indexOf("\n");
      out.push(codeBlockHTML(nl === -1 ? "" : part.slice(0, nl), nl === -1 ? part : part.slice(nl + 1)));
      return;
    }
    let list = null;
    let para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.join("")}</${list.tag}>`); list = null; } };
    for (const line of part.split("\n")) {
      const h = line.match(/^(#{1,4})\s+(.*)/);
      const ul = line.match(/^\s*[-*]\s+(.*)/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
      if (!line.trim()) { flushPara(); flushList(); }
      else if (h) { flushPara(); flushList(); out.push(`<h4>${inline(h[2])}</h4>`); }
      else if (ul || ol) {
        flushPara();
        const tag = ul ? "ul" : "ol";
        if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
        list.items.push(`<li>${inline((ul || ol)[1])}</li>`);
      } else { flushList(); para.push(line); }
    }
    flushPara(); flushList();
  });
  return out.join("");
}

// ---------------------------------------------------------------------------
// দেখানো
// ---------------------------------------------------------------------------
function renderList() {
  els.chatList.innerHTML = "";
  for (const c of chats) {
    const row = document.createElement("div");
    row.className = "chat-item" + (c.id === currentId ? " active" : "");
    const tag = document.createElement("span");
    tag.className = "mode-tag";
    tag.textContent = modeOf(c) === "code" ? "</>" : "💬";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.textContent = c.title;
    open.onclick = () => { if (controller) return; currentId = c.id; renderAll(); closeSidebar(); };
    const del = document.createElement("button");
    del.type = "button";
    del.className = "del";
    del.setAttribute("aria-label", "মুছুন");
    del.textContent = "✕";
    del.onclick = () => {
      if (controller && c.id === currentId) return;
      chats = chats.filter((x) => x.id !== c.id);
      if (currentId === c.id) currentId = chats[0]?.id ?? null;
      save(); renderAll();
    };
    row.append(tag, open, del);
    els.chatList.append(row);
  }
}

function messageEl(m, index, chat) {
  const row = document.createElement("div");
  row.className = `msg ${m.role === "user" ? "user" : "bot"}${m.error ? " error" : ""}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (m.role === "user") {
    bubble.textContent = m.content;
  } else {
    bubble.innerHTML = botHTML(m);
    if (modeOf(chat) === "code" && !m.error) bubble.insertAdjacentHTML("beforeend", projectCardHTML(chat, index));
  }
  row.append(bubble);
  return row;
}

// কোন মডেল উত্তর দিয়েছে, সেটা উত্তরের ওপরে ছোট করে দেখানো
function botHTML(m) {
  const label = m.model ? `<div class="msg-model">${esc(m.model)}</div>` : "";
  return label + renderMarkdown(m.content);
}

// Code মোডে: এই উত্তরে ফাইল থাকলে, এখন পর্যন্ত পুরো প্রজেক্টের কার্ড
function projectCardHTML(chat, index) {
  if (!CodyZenProject.parseFiles(chat.messages[index].content).length) return "";
  const files = CodyZenProject.mergeFiles(chat.messages.slice(0, index + 1));
  const canRun = !!CodyZenProject.findEntry(files);
  const list = [...files.keys()].sort().map((p) => `<li>${esc(p)}</li>`).join("");
  return (
    `<div class="project" data-index="${index}">` +
    `<div class="project-head">📁 প্রজেক্ট <span class="count">${files.size}টা ফাইল</span></div>` +
    `<ul>${list}</ul><div class="btns">` +
    (canRun ? `<button type="button" class="primary proj-run">▶ প্রজেক্ট চালাও</button>` : "") +
    `<button type="button" class="proj-zip">⬇ ZIP ডাউনলোড</button></div></div>`
  );
}

function renderWelcome() {
  const cfg = MODES[activeMode()];
  els.welcomeTitle.textContent = cfg.title;
  els.welcomeText.textContent = cfg.text;
  els.input.placeholder = cfg.placeholder;
  els.suggestions.innerHTML = "";
  for (const idea of cfg.ideas) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = idea;
    b.onclick = () => send(idea);
    els.suggestions.append(b);
  }
}

function renderModeSwitch() {
  const mode = activeMode();
  for (const b of els.modeSwitch.querySelectorAll("button")) {
    b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  }
}

function renderMessages() {
  const chat = current();
  els.messages.querySelectorAll(".msg").forEach((n) => n.remove());
  els.welcome.hidden = !!chat?.messages.length;
  els.title.textContent = chat?.title ?? "নতুন চ্যাট";
  renderWelcome();
  renderModeSwitch();
  chat?.messages.forEach((m, i) => els.messages.append(messageEl(m, i, chat)));
  scrollDown();
}

function renderAll() { renderList(); renderMessages(); }

function scrollDown() { els.messages.scrollTop = els.messages.scrollHeight; }

// ---------------------------------------------------------------------------
// পাঠানো আর উত্তর নেওয়া (streaming)
// ---------------------------------------------------------------------------
async function send(text) {
  text = text.trim();
  if (!text || controller) return;

  let chat = current();
  if (!chat) {
    chat = {
      id: crypto.randomUUID?.() ?? String(Date.now()),
      title: text.slice(0, 40),
      mode: selectedMode,
      messages: [],
    };
    chats.unshift(chat);
    currentId = chat.id;
  }
  chat.messages.push({ role: "user", content: text });
  const reply = { role: "assistant", content: "" };
  chat.messages.push(reply);
  save(); renderAll();

  const bubble = els.messages.lastElementChild.querySelector(".bubble");
  bubble.classList.add("cursor");
  setBusy(true);

  controller = new AbortController();
  try {
    const history = chat.messages.slice(0, -1).filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    const res = await fetch(`${API}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history, model: selectedModel, mode: modeOf(chat) }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `সার্ভার সমস্যা (${res.status})`);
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
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const ev = JSON.parse(line);
        if (ev.error) throw new Error(ev.error);
        if (ev.model) { reply.model = ev.model; bubble.innerHTML = botHTML(reply); }
        if (ev.delta) {
          reply.content += ev.delta;
          const atBottom = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
          bubble.innerHTML = botHTML(reply);
          if (atBottom) scrollDown();
        }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      if (reply.content) {
        reply.content += `\n\n⚠️ ${err.message}`;
      } else {
        reply.content = `⚠️ ${err.message}`;
        reply.error = true; // শুধু error হলে পরের প্রশ্নে history-তে যাবে না
      }
    }
  } finally {
    controller = null;
    if (!reply.content) { reply.content = "(থামানো হয়েছে)"; reply.error = true; }
    save();
    setBusy(false);
    // নিচে থাকলে নিচেই থাকা (প্রজেক্ট কার্ড দেখা যাবে), ওপরে পড়তে থাকলে সেখানেই রাখা
    const atBottom = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
    const top = els.messages.scrollTop;
    renderMessages();
    if (!atBottom) els.messages.scrollTop = top;
  }
}

function setBusy(busy) {
  els.send.classList.toggle("stop", busy);
  els.send.textContent = busy ? "■" : "➤";
  els.send.setAttribute("aria-label", busy ? "থামান" : "পাঠান");
  updateSendState();
}

function updateSendState() {
  els.send.disabled = !controller && !els.input.value.trim();
}

// ---------------------------------------------------------------------------
// মোড বদলানো (Chat / Code)
// ---------------------------------------------------------------------------
els.modeSwitch.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-mode]");
  if (!b || controller) return;
  selectedMode = b.dataset.mode;
  writePref(MODE_KEY, selectedMode);
  // অন্য মোডের চ্যাটে থাকলে, নতুন মোডে নতুন চ্যাট শুরু
  if (current() && modeOf(current()) !== selectedMode) currentId = null;
  renderAll();
  els.input.focus();
});

// ---------------------------------------------------------------------------
// মডেল বেছে নেওয়া (Spark / Flow / Summit)
// ---------------------------------------------------------------------------
async function loadModels() {
  try {
    const r = await fetch(`${API}/api/models`);
    const data = await r.json();
    models = data.models;
    plansEnabled = !!data.plans_enabled;
    const chosen = models.find((m) => m.id === selectedModel);
    if (!chosen || chosen.status === "off") selectedModel = data.default;
  } catch {
    models = [];
  }
  renderModelPicker();
}

function renderModelPicker() {
  const cur = models.find((m) => m.id === selectedModel);
  els.modelName.textContent = cur ? cur.name.replace(/^CodyZen /, "") : "CodyZen";
  els.modelMenu.innerHTML = "";
  for (const m of models) {
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = "model-opt";
    opt.setAttribute("role", "option");
    opt.setAttribute("aria-selected", String(m.id === selectedModel));
    opt.disabled = m.status === "off";
    const status = m.id === selectedModel ? "✓" : m.status === "ready" ? "" : m.detail;
    // পেমেন্ট চালু না হওয়া পর্যন্ত Free/Pro/Max ব্যাজ দেখানো হয় না — সব ফ্রি
    const tier = plansEnabled ? `<span class="tier ${esc(m.tier)}">${esc(TIER_LABEL[m.tier] ?? m.tier)}</span>` : "";
    opt.innerHTML =
      `<span class="n">${esc(m.name)}${tier}</span>` +
      `<span class="s">${esc(status)}</span><span class="t">${esc(m.tagline)}</span>`;
    opt.onclick = () => {
      selectedModel = m.id;
      writePref(MODEL_KEY, m.id);
      renderModelPicker();
      toggleModelMenu(false);
    };
    els.modelMenu.append(opt);
  }
}

function toggleModelMenu(open) {
  els.modelMenu.hidden = !open;
  els.modelBtn.setAttribute("aria-expanded", String(open));
}

els.modelBtn.onclick = (e) => {
  e.stopPropagation();
  toggleModelMenu(els.modelMenu.hidden);
  if (!els.modelMenu.hidden) loadModels();
};
document.addEventListener("click", (e) => {
  if (!e.target.closest(".model-picker")) toggleModelMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") toggleModelMenu(false);
});

// ---------------------------------------------------------------------------
// চালিয়ে দেখা (sandbox করা iframe) আর ZIP
// ---------------------------------------------------------------------------
function openPreview(html, title) {
  previewHtml = html;
  els.previewTitle.textContent = title;
  els.previewFrame.srcdoc = html;
  els.preview.showModal();
}

function closePreview() {
  els.preview.close();
}

els.preview.addEventListener("close", () => { els.previewFrame.srcdoc = ""; });
els.previewClose.onclick = closePreview;
els.previewReload.onclick = () => {
  els.previewFrame.srcdoc = "";
  requestAnimationFrame(() => { els.previewFrame.srcdoc = previewHtml; });
};

function downloadZip(files, name) {
  const url = URL.createObjectURL(CodyZenProject.makeZip(files));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.zip`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "codyzen-project";
}

els.messages.addEventListener("click", async (e) => {
  // কোড কপি
  const copy = e.target.closest(".copy");
  if (copy) {
    const code = copy.closest(".code-block").querySelector("code").textContent;
    try {
      await navigator.clipboard.writeText(code);
      copy.textContent = "কপি হয়েছে ✓";
    } catch {
      copy.textContent = "কপি হয়নি";
    }
    setTimeout(() => { copy.textContent = "কপি"; }, 1500);
    return;
  }

  // একটা HTML ব্লক চালানো (যেমন ছোট গেম)
  const run = e.target.closest(".run");
  if (run) {
    const block = run.closest(".code-block");
    const name = block.querySelector(".code-head .file, .code-head > span")?.textContent || "HTML";
    openPreview(block.querySelector("code").textContent, `▶ ${name}`);
    return;
  }

  // পুরো প্রজেক্ট চালানো বা ZIP
  const card = e.target.closest(".project");
  const chat = current();
  if (!card || !chat) return;
  const files = CodyZenProject.mergeFiles(chat.messages.slice(0, Number(card.dataset.index) + 1));
  if (e.target.closest(".proj-run")) {
    const html = CodyZenProject.buildPreview(files);
    if (html) openPreview(html, `▶ ${chat.title}`);
  } else if (e.target.closest(".proj-zip")) {
    downloadZip(files, slug(chat.title));
  }
});

// ---------------------------------------------------------------------------
// সার্ভারের অবস্থা
// ---------------------------------------------------------------------------
async function checkHealth() {
  const label = els.status.querySelector(".label");
  try {
    const r = await fetch(`${API}/api/health`);
    const h = await r.json();
    els.status.className = `status ${h.status}`;
    label.textContent = h.status === "ok" ? `অনলাইন · ${h.model}` : h.detail;
  } catch {
    els.status.className = "status error";
    label.textContent = "সার্ভারে সংযোগ নেই";
  }
}

// ---------------------------------------------------------------------------
// ইভেন্ট
// ---------------------------------------------------------------------------
function closeSidebar() { els.sidebar.classList.remove("open"); }

els.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  if (controller) { controller.abort(); return; }
  const text = els.input.value;
  els.input.value = "";
  autoGrow();
  send(text);
});

els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    els.composer.requestSubmit();
  }
});

function autoGrow() {
  els.input.style.height = "auto";
  els.input.style.height = `${els.input.scrollHeight}px`;
  updateSendState();
}
els.input.addEventListener("input", autoGrow);

els.newChat.onclick = () => {
  if (controller) return;
  currentId = null;
  renderAll();
  closeSidebar();
  els.input.focus();
};
els.menuBtn.onclick = () => els.sidebar.classList.add("open");
els.scrim.onclick = closeSidebar;

renderAll();
updateSendState();
loadModels();
checkHealth();
setInterval(() => { checkHealth(); loadModels(); }, 30_000);
