// CodyZen AI — Website-এর চ্যাট লজিক
// চ্যাটগুলো ব্রাউজারেই (localStorage) সেভ থাকে, তাই পেজ রিফ্রেশ করলেও পুরনো কথা থাকে।

const API = ""; // একই সার্ভার থেকে website চললে খালি রাখুন
const STORE_KEY = "codyzen.chats.v1";
const MODEL_KEY = "codyzen.model";
const TIER_LABEL = { free: "Free", pro: "Pro", max: "Max" };

const $ = (id) => document.getElementById(id);
const els = {
  sidebar: $("sidebar"), scrim: $("scrim"), menuBtn: $("menuBtn"),
  newChat: $("newChat"), chatList: $("chatList"), status: $("status"),
  title: $("chatTitle"), messages: $("messages"), welcome: $("welcome"),
  composer: $("composer"), input: $("input"), send: $("sendBtn"),
  modelBtn: $("modelBtn"), modelName: $("modelName"), modelMenu: $("modelMenu"),
};

let chats = load();
let currentId = chats[0]?.id ?? null;
let controller = null; // চলমান উত্তর থামানোর জন্য
let models = [];       // সার্ভার থেকে আসা CodyZen মডেলের তালিকা
let selectedModel = null;
try { selectedModel = localStorage.getItem(MODEL_KEY); } catch { /* storage বন্ধ */ }

// ---------------------------------------------------------------------------
// সেভ / লোড
// ---------------------------------------------------------------------------
function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; }
  catch { return []; }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(chats.slice(0, 100))); }
  catch { /* storage বন্ধ থাকলেও চ্যাট চলবে, শুধু সেভ হবে না */ }
}
const current = () => chats.find((c) => c.id === currentId);

// ---------------------------------------------------------------------------
// Markdown → HTML (ছোট, নিরাপদ: আগে সব escape, তারপর format)
// ---------------------------------------------------------------------------
function esc(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function inline(s) {
  return esc(s)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
}

function renderMarkdown(text) {
  const out = [];
  const parts = text.split(/```/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      // কোড ব্লক — প্রথম লাইনে ভাষার নাম
      const nl = part.indexOf("\n");
      const lang = nl === -1 ? "" : part.slice(0, nl).trim();
      const code = nl === -1 ? part : part.slice(nl + 1);
      out.push(
        `<div class="code-block"><div class="code-head"><span>${esc(lang || "code")}</span>` +
        `<button type="button" class="copy">কপি</button></div>` +
        `<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre></div>`
      );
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
    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.textContent = c.title;
    open.onclick = () => { currentId = c.id; renderAll(); closeSidebar(); };
    const del = document.createElement("button");
    del.type = "button";
    del.className = "del";
    del.setAttribute("aria-label", "মুছুন");
    del.textContent = "✕";
    del.onclick = () => {
      chats = chats.filter((x) => x.id !== c.id);
      if (currentId === c.id) currentId = chats[0]?.id ?? null;
      save(); renderAll();
    };
    row.append(open, del);
    els.chatList.append(row);
  }
}

function messageEl(m) {
  const row = document.createElement("div");
  row.className = `msg ${m.role === "user" ? "user" : "bot"}${m.error ? " error" : ""}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (m.role === "user") bubble.textContent = m.content;
  else bubble.innerHTML = botHTML(m);
  row.append(bubble);
  return row;
}

// কোন মডেল উত্তর দিয়েছে, সেটা উত্তরের ওপরে ছোট করে দেখানো
function botHTML(m) {
  const label = m.model ? `<div class="msg-model">${esc(m.model)}</div>` : "";
  return label + renderMarkdown(m.content);
}

function renderMessages() {
  const chat = current();
  els.messages.querySelectorAll(".msg").forEach((n) => n.remove());
  els.welcome.hidden = !!chat?.messages.length;
  els.title.textContent = chat?.title ?? "নতুন চ্যাট";
  for (const m of chat?.messages ?? []) els.messages.append(messageEl(m));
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
    chat = { id: crypto.randomUUID?.() ?? String(Date.now()), title: text.slice(0, 40), messages: [] };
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
      body: JSON.stringify({ messages: history, model: selectedModel }),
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
    renderMessages();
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
// মডেল বেছে নেওয়া (Spark / Flow / Summit)
// ---------------------------------------------------------------------------
async function loadModels() {
  try {
    const r = await fetch(`${API}/api/models`);
    const data = await r.json();
    models = data.models;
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
    opt.innerHTML =
      `<span class="n">${esc(m.name)}<span class="tier ${esc(m.tier)}">${esc(TIER_LABEL[m.tier] ?? m.tier)}</span></span>` +
      `<span class="s">${esc(status)}</span><span class="t">${esc(m.tagline)}</span>`;
    opt.onclick = () => {
      selectedModel = m.id;
      try { localStorage.setItem(MODEL_KEY, m.id); } catch { /* storage বন্ধ */ }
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

els.newChat.onclick = () => { currentId = null; renderAll(); closeSidebar(); els.input.focus(); };
els.menuBtn.onclick = () => els.sidebar.classList.add("open");
els.scrim.onclick = closeSidebar;

els.welcome.querySelectorAll(".suggestions button").forEach((b) => {
  b.onclick = () => send(b.textContent);
});

// কোড কপি বাটন
els.messages.addEventListener("click", async (e) => {
  const btn = e.target.closest(".copy");
  if (!btn) return;
  const code = btn.closest(".code-block").querySelector("code").textContent;
  try {
    await navigator.clipboard.writeText(code);
    btn.textContent = "কপি হয়েছে ✓";
  } catch {
    btn.textContent = "কপি হয়নি";
  }
  setTimeout(() => { btn.textContent = "কপি"; }, 1500);
});

renderAll();
updateSendState();
loadModels();
checkHealth();
setInterval(() => { checkHealth(); loadModels(); }, 30_000);
