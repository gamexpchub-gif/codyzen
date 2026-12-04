// CodyZen — Chat আর Code মোডের চ্যাট স্ক্রিন।
// উত্তর একটু একটু করে (streaming) আসে; Code মোডে উত্তরের ফাইলগুলো প্রজেক্ট হিসেবে দেখায়।

import { CodyZenProject as Project } from "./project.js";
import { icon } from "./icons.js";
import * as ws from "./workspace.js";
import {
  API, state, saveChats, newChat, deleteChat, findChat, modeOf, esc, timeAgo, readPref, writePref, MODEL_INFO, projectFiles,
} from "./store.js";

const MODES = {
  chat: {
    name: "CodyZen Chat",
    list: "Chats",
    title: "What would you like to learn today?",
    text: "Chat about anything, learn to code step by step, or build a small game and play it right here.",
    placeholder: "Message CodyZen…",
    ideas: [
      ["Explain loops in Python", "Python-এ loop কী? সহজ করে উদাহরণ দিয়ে বোঝাও"],
      ["Build a Snake game", "HTML দিয়ে একটা Snake game বানাও"],
      ["Fix a Python error", "TypeError: 'NoneType' object is not subscriptable — মানে কী?"],
    ],
  },
  code: {
    name: "CodyZen Code",
    list: "Projects",
    title: "What are we building?",
    text: "Describe your project. CodyZen plans it, writes every file with a README, and lets you run or download it.",
    placeholder: "Describe the project you want to build…",
    ideas: [
      ["Todo app (HTML, CSS, JS)", "HTML, CSS, JavaScript দিয়ে একটা Todo app বানাও, localStorage-এ সেভ হবে"],
      ["Flask blog with login", "Flask দিয়ে login system সহ একটা blog বানাও"],
      ["Express REST API", "Node.js আর Express দিয়ে একটা REST API বানাও, products-এর CRUD সহ"],
    ],
  },
};

const $ = (id) => document.getElementById(id);
let els;
let mode = "chat";
let currentId = null;
let controller = null; // চলমান উত্তর থামানোর জন্য
let previewHtml = "";
let onChange = () => {};
let nav = (hash) => { location.hash = hash; };

export const isBusy = () => !!controller;

// ---------------------------------------------------------------------------
// Markdown → HTML (ছোট, নিরাপদ: আগে সব escape, তারপর format)
// ---------------------------------------------------------------------------
function inline(s) {
  return esc(s)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
}

function codeBlockHTML(info, code) {
  const lang = info.trim().split(/\s+/)[0] || "";
  const file = Project.infoToFile(info);
  const runnable = Project.isRunnableHtml(lang, file, code);
  const label = file ? `<span class="file">${esc(file)}</span>` : `<span>${esc(lang || "code")}</span>`;
  const openBtn = file && mode === "code" ? `<button type="button" class="open-file" data-path="${esc(file)}">${icon("editor", 13)} Open</button>` : "";
  return (
    `<div class="code-block"><div class="code-head">${label}<span class="actions">` + openBtn +
    (runnable ? `<button type="button" class="run">${icon("play", 12)} Run</button>` : "") +
    `<button type="button" class="copy">${icon("copy", 13)} <span>Copy</span></button></span></div>` +
    `<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre></div>`
  );
}

export function renderMarkdown(text) {
  const out = [];
  text.split("```").forEach((part, i) => {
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
const current = () => (currentId ? findChat(currentId) : null);

function renderConvos() {
  const list = state.chats.filter((c) => modeOf(c) === mode);
  els.convosTitle.textContent = MODES[mode].list;
  els.convosList.innerHTML = list.length
    ? ""
    : `<p class="empty-sm">No ${mode === "code" ? "projects" : "chats"} yet.</p>`;
  for (const c of list) {
    const row = document.createElement("div");
    row.className = "convo" + (c.id === currentId ? " active" : "");
    row.innerHTML =
      `<button type="button" class="open"><span class="t">${esc(c.title)}</span><span class="s">${timeAgo(c.updatedAt)}</span></button>` +
      `<button type="button" class="del" aria-label="Delete">${icon("trash", 15)}</button>`;
    row.querySelector(".open").onclick = () => { if (!controller && !agentRunning) nav(`#/${mode}/${c.id}`); };
    row.querySelector(".del").onclick = () => {
      if ((controller || agentRunning) && c.id === currentId) return;
      deleteChat(c.id);
      if (c.id === currentId) nav(`#/${mode}`);
      else renderConvos();
      onChange();
    };
    els.convosList.append(row);
  }
}

function botHTML(m) {
  const label = m.model ? `<div class="msg-model">${esc(m.model)}</div>` : "";
  return label + renderMarkdown(m.content);
}

// Code মোডে: এই উত্তরে ফাইল থাকলে, এখন পর্যন্ত পুরো প্রজেক্টের কার্ড
function projectCardHTML(chat, index) {
  if (!Project.parseFiles(chat.messages[index].content).length) return "";
  const files = Project.mergeFiles(chat.messages.slice(0, index + 1));
  const canRun = !!Project.findEntry(files);
  const list = [...files.keys()].sort().map((p) => `<li>${esc(p)}</li>`).join("");
  return (
    `<div class="project" data-index="${index}">` +
    `<div class="project-head">${icon("folder", 18)} Project <span class="count">${files.size} files</span></div>` +
    `<ul>${list}</ul><div class="btns">` +
    `<button type="button" class="btn btn-primary proj-edit">${icon("editor", 15)} Open in editor</button>` +
    (canRun ? `<button type="button" class="btn proj-run">${icon("play", 14)} Run</button>` : "") +
    `<button type="button" class="btn proj-zip">${icon("download", 15)} ZIP</button></div></div>`
  );
}

/** Agent-এর ধাপ: কোড চালানোর ফল (✓/✗) আর আউটপুট */
function agentStepEl(m) {
  const row = document.createElement("div");
  row.className = "msg agent";
  const r = m.run ?? {};
  const cls = r.ok ? "ok" : "bad";
  const status = r.ok ? `Passed${r.secs ? ` in ${r.secs}s` : ""}` : r.error ? esc(r.error) : esc(r.note?.replace(/^[✗⏱✂⚠]\s*/, "") ?? "Failed");
  row.innerHTML = `<div class="agent-step ${cls}">
    <div class="as-head"><span class="as-ic">${icon(r.ok ? "check" : "x", 15)}</span>
      <span class="as-t"><b>Agent ran</b> <code>${esc(r.command ?? "")}</code></span>
      <span class="as-s">${status}</span></div>
    ${r.output ? `<details${r.ok ? "" : " open"}><summary>Output</summary><pre>${esc(r.output.slice(-3000))}</pre></details>` : ""}
  </div>`;
  return row;
}

/** Agent-এর ছোট নোট (শুরু, শেষ, থামা) — AI-কে পাঠানো হয় না */
function noteEl(m) {
  const row = document.createElement("div");
  row.className = `msg note ${m.kind ?? ""}`;
  row.innerHTML = `<div class="agent-note">${icon(m.kind === "done" ? "check" : m.kind === "stop" ? "stop" : "bolt", 14)}<span>${esc(m.content)}</span></div>`;
  return row;
}

function messageEl(m, index, chat) {
  if (m.role === "note") return noteEl(m);
  if (m.run) return agentStepEl(m);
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

function renderWelcome() {
  const cfg = MODES[mode];
  els.welcomeIcon.innerHTML = icon(mode === "code" ? "code" : "chat", 30);
  els.welcomeTitle.textContent = cfg.title;
  els.welcomeText.textContent = cfg.text;
  els.input.placeholder = cfg.placeholder;
  els.suggestions.innerHTML = "";
  for (const [label, prompt] of cfg.ideas) {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<b>${esc(label)}</b><span>${esc(prompt)}</span>`;
    b.onclick = () => submitText(prompt);
    els.suggestions.append(b);
  }
}

function renderMessages() {
  const chat = current();
  els.messages.querySelectorAll(".msg").forEach((n) => n.remove());
  els.welcome.hidden = !!chat?.messages.length;
  els.chatTitle.textContent = chat?.title ?? (mode === "code" ? "New project" : "New chat");
  els.modeChip.innerHTML = `${icon(mode === "code" ? "code" : "chat", 14)} ${MODES[mode].name}`;
  els.modeChip.className = `mode-chip ${mode}`;
  renderWelcome();
  chat?.messages.forEach((m, i) => els.messages.append(messageEl(m, i, chat)));
  scrollDown();
}

function scrollDown() { els.messages.scrollTop = els.messages.scrollHeight; }

const wide = () => matchMedia("(min-width: 1100px)").matches;
const hasProjectFiles = (c) => Object.keys(projectFiles(c, Project.mergeFiles)).length > 0;

/** router থেকে ডাকা হয়: #/chat, #/code, #/chat/<id>, #/code/<id>/editor */
export function openChat(nextMode, chatId, extra) {
  if (controller || agentRunning) return;
  mode = nextMode === "code" ? "code" : "chat";
  const chat = chatId ? findChat(chatId) : null;
  currentId = chat && modeOf(chat) === mode ? chat.id : null;
  renderConvos();
  renderMessages();
  renderModelPicker();
  els.convos.classList.remove("open");
  els.wsToggle.hidden = mode !== "code";
  renderAgentToggle();
  const cur = current();
  // Code মোডে: ফাইল থাকলে বড় স্ক্রিনে editor নিজে খুলে যায়
  if (mode === "code" && cur && (extra === "editor" || (wide() && hasProjectFiles(cur)))) ws.open(cur);
  else ws.detach();
  if (!ws.isOpen() || wide()) setTimeout(() => els.input.focus(), 0);
}

/** Editor বোতাম: workspace খোলা/বন্ধ (প্রজেক্ট না থাকলে নতুন একটা বানিয়ে) */
function toggleWorkspace() {
  if (controller || agentRunning) {
    if (!wide() && ws.isOpen()) ws.setPane(els.view.classList.contains("ws-pane-chat") ? "editor" : "chat");
    return;
  }
  if (ws.isOpen() && (wide() || els.view.classList.contains("ws-pane-editor"))) { ws.close(); return; }
  let chat = current();
  if (!chat) {
    chat = newChat("code", "Untitled project");
    chat.files = {};
    currentId = chat.id;
    saveChats();
    history.replaceState(null, "", `#/code/${chat.id}`);
    renderConvos();
    renderMessages();
    onChange();
  }
  ws.open(chat);
}

// --- ছোট ডায়ালগ আর বার্তা ---------------------------------------------------
function askText(title, value = "", placeholder = "") {
  return new Promise((resolve) => {
    els.askTitle.textContent = title;
    els.askInput.value = value;
    els.askInput.placeholder = placeholder;
    els.ask.returnValue = "";
    els.ask.showModal();
    els.askInput.focus();
    els.askInput.select();
    els.ask.addEventListener("close", () => resolve(els.ask.returnValue === "ok" ? els.askInput.value.trim() : null), { once: true });
  });
}

let toastTimer;
function toast(text) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 4500);
}

/**
 * Code মোডে AI-কে পাঠানোর আগে: পুরনো উত্তরের ফাইলগুলো ছোট করে "[Wrote file: ...]" করা,
 * কারণ ফাইলগুলোর এখনকার সংস্করণ আলাদা করে পাঠানো হয় (জায়গা বাঁচে)।
 */
function compactHistory(messages) {
  return messages.map(({ role, content }) => {
    if (role !== "assistant") return { role, content };
    let out = "";
    content.split("```").forEach((part, i) => {
      if (i % 2 === 0) { out += part; return; }
      const nl = part.indexOf("\n");
      const path = nl === -1 ? null : Project.infoToFile(part.slice(0, nl));
      out += path ? `\n[Wrote file: ${path}]\n` : "```" + part + "```";
    });
    return { role, content: out };
  });
}

// ---------------------------------------------------------------------------
// পাঠানো আর উত্তর নেওয়া (streaming)
// ---------------------------------------------------------------------------
/**
 * একটা মেসেজ পাঠিয়ে উত্তর নেওয়া।
 * opts.agent  — Agent চলছে (সার্ভারকে জানানো হয়)
 * opts.run    — এই মেসেজটা Agent-এর চালানোর ফল (চ্যাটে ধাপ-কার্ড হিসেবে দেখায়)
 * ফেরত দেয়: { ok, changed, stopped }
 */
export async function send(text, opts = {}) {
  text = text.trim();
  if (!text || controller) return { ok: false };

  let chat = current();
  if (!chat) {
    chat = newChat(mode, text);
    currentId = chat.id;
    history.replaceState(null, "", `#/${mode}/${chat.id}`);
  }
  const userMsg = { role: "user", content: text, ts: Date.now() };
  if (opts.run) { userMsg.agent = true; userMsg.run = opts.run; }
  chat.messages.push(userMsg);
  const reply = { role: "assistant", content: "", ts: Date.now() };
  chat.messages.push(reply);
  chat.updatedAt = Date.now();
  saveChats(); renderConvos(); renderMessages(); onChange();

  const bubble = els.messages.lastElementChild.querySelector(".bubble");
  bubble.classList.add("cursor");
  controller = new AbortController();
  setBusy();
  try {
    const hist = chat.messages.slice(0, -1)
      .filter((m) => !m.error && (m.role === "user" || m.role === "assistant"))
      .map(({ role, content }) => ({ role, content }));
    const payload = { messages: hist, model: state.selectedModel, mode: modeOf(chat) };
    if (opts.agent) {
      payload.agent = true;
      payload.agent_command = ws.agentTarget()?.command ?? null;
    }
    if (modeOf(chat) === "code") {
      const files = projectFiles(chat, Project.mergeFiles);
      if (Object.keys(files).length) {
        payload.messages = compactHistory(hist);
        payload.files = files;
        payload.active_file = ws.activePath();
      }
    }
    const res = await fetch(`${API}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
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
    const stopped = !reply.content;
    if (!reply.content) { reply.content = "(Stopped)"; reply.error = true; }
    chat.updatedAt = Date.now();
    let changed = [];
    if (modeOf(chat) === "code" && !reply.error) {
      const hadFiles = Object.keys(chat.files ?? {}).length > 0;
      changed = ws.applyFromReply(chat, reply.content);
      if (changed.length) {
        if (!agentRunning) toast(`CodyZen ${hadFiles ? "updated" : "created"} ${changed.length} file${changed.length === 1 ? "" : "s"}.`);
        if (!ws.isOpen() && wide()) ws.open(chat);
      }
    }
    sendResult = { ok: !reply.error, changed, stopped };
    if (!saveChats()) toast("Browser storage is full. Download your project as a ZIP, then delete old chats.");
    setBusy();
    const atBottom = els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
    const top = els.messages.scrollTop;
    renderConvos();
    renderMessages();
    if (!atBottom) els.messages.scrollTop = top;
    onChange();
  }
  return sendResult;
}
let sendResult = { ok: false };

function setBusy() {
  const busy = !!controller || agentRunning;
  els.send.classList.toggle("stop", busy);
  els.send.innerHTML = icon(busy ? "stop" : "send", 18);
  els.send.setAttribute("aria-label", busy ? "Stop" : "Send");
  updateSendState();
}

function updateSendState() {
  els.send.disabled = !controller && !agentRunning && !els.input.value.trim();
}

// ---------------------------------------------------------------------------
// Agent: কোড লেখা → sandbox-এ চালানো → error হলে নিজেই ঠিক করা, পাস না হওয়া পর্যন্ত
// ---------------------------------------------------------------------------
const AGENT_MAX_FIXES = 4;
let agentRunning = false;
let agentStop = false;
let agentEnabled = readPref("agent") === "1";

export const agentBusy = () => agentRunning;

function addStep(chat, message) {
  chat.messages.push({ ts: Date.now(), ...message });
  chat.updatedAt = Date.now();
  saveChats();
  renderMessages();
}

function runRecord(r) {
  return { command: r.command, ok: !!r.ok, exit: r.exit, note: r.note, secs: r.secs, error: r.error, output: (r.output ?? "").slice(-4000) };
}

function fixPrompt(r) {
  const tail = (r.output ?? "").length > 4000 ? `…\n${r.output.slice(-4000)}` : r.output ?? "";
  return `I ran \`${r.command}\` and it failed. ${r.note ?? ""}\n\nOutput:\n\`\`\`text\n${tail.trim() || "(no output)"}\n\`\`\`\n\n` +
    "Find the root cause and send the complete fixed files. Do not change a test unless the test itself is wrong.";
}

async function runAgent(task) {
  if (agentRunning || controller) return;
  // শুরুতেই ব্যস্ত দেখানো, যাতে sandbox যাচাইয়ের সময় আবার পাঠানো না যায়
  agentRunning = true;
  agentStop = false;
  setBusy();
  renderAgentToggle();
  if (!(await ws.sandboxReady())) {
    agentRunning = false;
    setBusy();
    renderAgentToggle();
    toast("The agent needs the code sandbox, which is not set up on this server. Sending as a normal message.");
    send(task);
    return;
  }
  if (agentStop) {
    agentRunning = false;
    setBusy();
    renderAgentToggle();
    return;
  }
  try {
    let r = await send(task, { agent: true });
    let fixes = 0;
    while (true) {
      const chat = current();
      if (!chat || agentStop) { if (chat) addStep(chat, { role: "note", kind: "stop", content: "Agent stopped." }); break; }
      if (!r.ok) { addStep(chat, { role: "note", kind: "stop", content: "Agent stopped: CodyZen could not answer." }); break; }
      if (!ws.isOpen()) { ws.open(chat); if (!wide()) ws.setPane("chat"); }
      const target = ws.agentTarget();
      if (!target) {
        addStep(chat, { role: "note", kind: "stop", content: "Nothing to run yet, so the agent stopped here. Web pages can be checked with Preview; ask for a test to let the agent verify the code." });
        break;
      }
      chat.runTarget = target.id; // টার্মিনালেও একই কমান্ড বেছে রাখা
      let result = await ws.runAgentCheck(target);
      // মিনিটের সীমা ভরে গেলে: একটু অপেক্ষা করে আবার চেষ্টা
      for (let wait = 0; wait < 3 && !agentStop && /too many runs/i.test(result.error ?? ""); wait++) {
        toast("Run limit reached. The agent will try again in 20 seconds.");
        for (let t = 0; t < 40 && !agentStop; t++) await new Promise((res) => setTimeout(res, 500));
        if (!agentStop) result = await ws.runAgentCheck(target);
      }
      if (agentStop || result.stopped) { addStep(chat, { role: "note", kind: "stop", content: "Agent stopped." }); break; }
      if (result.error && !result.output) {
        addStep(chat, { role: "note", kind: "stop", content: `Agent stopped: the code could not be run (${result.error}).` });
        break;
      }
      if (result.ok) {
        addStep(chat, { role: "step", run: runRecord(result), content: "" });
        addStep(chat, {
          role: "note", kind: "done",
          content: fixes === 0 ? "Done: it works on the first try." : `Done: fixed and passing after ${fixes} ${fixes === 1 ? "fix" : "fixes"}.`,
        });
        toast("✓ Agent finished: the code runs.");
        break;
      }
      if (fixes >= AGENT_MAX_FIXES) {
        addStep(chat, { role: "step", run: runRecord(result), content: "" });
        addStep(chat, { role: "note", kind: "stop", content: `Stopped after ${AGENT_MAX_FIXES} fixes. The last error is above. Try a stronger model (Flow or Summit), edit the code, or describe another approach.` });
        break;
      }
      fixes++;
      // ব্যর্থতার ফল AI-কে পাঠানো (চ্যাটে ধাপ-কার্ড হিসেবে দেখায়)
      r = await send(fixPrompt(result), { agent: true, run: runRecord(result) });
    }
  } finally {
    agentRunning = false;
    setBusy();
    renderAgentToggle();
    onChange();
  }
}

function stopAll() {
  agentStop = true;
  controller?.abort();
  ws.stopRun();
}

function renderAgentToggle() {
  const code = mode === "code";
  els.agentToggle.hidden = !code;
  els.agentToggle.setAttribute("aria-pressed", String(agentEnabled));
  els.agentToggle.classList.toggle("on", agentEnabled);
  els.agentToggle.disabled = agentRunning;
  els.hint.textContent = code && agentEnabled
    ? `Agent: CodyZen writes the code, runs it in the sandbox and fixes errors by itself (up to ${AGENT_MAX_FIXES} fixes). Works best with Flow or Summit.`
    : "CodyZen can make mistakes. Check important code before you use it.";
}

/** লেখা জমা দেওয়া: Code মোডে Agent চালু থাকলে Agent, নইলে সাধারণ মেসেজ */
function submitText(text) {
  if (!text.trim()) return;
  if (mode === "code" && agentEnabled) runAgent(text.trim());
  else send(text);
}

// ---------------------------------------------------------------------------
// মডেল বেছে নেওয়া
// ---------------------------------------------------------------------------
export function selectModel(id) {
  state.selectedModel = id;
  writePref("model", id);
  renderModelPicker();
  onChange();
}

export function renderModelPicker() {
  if (!els) return;
  const cur = state.models.find((m) => m.id === state.selectedModel);
  els.modelName.textContent = cur ? cur.name.replace(/^CodyZen /, "") : "CodyZen";
  els.modelMenu.innerHTML = "";
  for (const m of state.models) {
    const info = MODEL_INFO[m.id] ?? {};
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = "model-opt";
    opt.setAttribute("role", "option");
    opt.setAttribute("aria-selected", String(m.id === state.selectedModel));
    opt.disabled = m.status === "off";
    const status = m.id === state.selectedModel ? icon("check", 16) : m.status === "ready" ? "" : esc(m.detail);
    opt.innerHTML =
      `<span class="mi" style="--tint:${info.tint ?? "var(--accent)"}">${icon(info.icon ?? "sparkle", 16)}</span>` +
      `<span class="n">${esc(m.name)}</span><span class="s">${status}</span>` +
      `<span class="t">${esc(info.title ? `${info.title} — ${info.blurb}` : m.tagline)}</span>`;
    opt.onclick = () => { selectModel(m.id); toggleModelMenu(false); };
    els.modelMenu.append(opt);
  }
}

function toggleModelMenu(open) {
  els.modelMenu.hidden = !open;
  els.modelBtn.setAttribute("aria-expanded", String(open));
}

// ---------------------------------------------------------------------------
// চালিয়ে দেখা (sandbox করা iframe) আর ZIP
// ---------------------------------------------------------------------------
export function openPreview(html, title) {
  previewHtml = html;
  els.previewTitle.textContent = title;
  els.previewFrame.srcdoc = html;
  els.preview.showModal();
}

export function downloadZip(files, title) {
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "codyzen-project";
  const url = URL.createObjectURL(Project.makeZip(files));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.zip`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------
export function initChat(opts = {}) {
  onChange = opts.onChange ?? onChange;
  nav = opts.navigate ?? nav;
  els = {
    view: $("view-chat"), wsToggle: $("wsToggle"), agentToggle: $("agentToggle"), hint: $("composerHint"),
    ask: $("askDialog"), askTitle: $("askTitle"), askInput: $("askInput"), toast: $("toast"),
    convos: $("convos"), convosTitle: $("convosTitle"), convosList: $("convosList"), convosToggle: $("convosToggle"),
    newChatBtn: $("newChatBtn"), chatTitle: $("chatTitle"), modeChip: $("modeChip"),
    messages: $("messages"), welcome: $("welcome"), welcomeIcon: $("welcomeIcon"),
    welcomeTitle: $("welcomeTitle"), welcomeText: $("welcomeText"), suggestions: $("suggestions"),
    composer: $("composer"), input: $("input"), send: $("sendBtn"),
    modelBtn: $("modelBtn"), modelName: $("modelName"), modelMenu: $("modelMenu"),
    preview: $("preview"), previewTitle: $("previewTitle"), previewFrame: $("previewFrame"),
    previewClose: $("previewClose"), previewReload: $("previewReload"),
  };

  els.composer.addEventListener("submit", (e) => {
    e.preventDefault();
    if (controller || agentRunning) { stopAll(); return; }
    const text = els.input.value;
    els.input.value = "";
    autoGrow();
    submitText(text);
  });
  els.agentToggle.onclick = () => {
    agentEnabled = !agentEnabled;
    writePref("agent", agentEnabled ? "1" : "0");
    renderAgentToggle();
    if (agentEnabled) ws.sandboxReady().then((ok) => { if (!ok) toast("Agent needs the code sandbox, which is not available on this server right now."); });
  };
  els.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      els.composer.requestSubmit();
    }
  });
  const autoGrow = () => {
    els.input.style.height = "auto";
    els.input.style.height = `${els.input.scrollHeight}px`;
    updateSendState();
  };
  els.input.addEventListener("input", autoGrow);

  els.newChatBtn.onclick = () => { if (!controller && !agentRunning) nav(`#/${mode}`); };
  els.wsToggle.onclick = toggleWorkspace;
  ws.initWorkspace({
    openPreview, downloadZip, askText, toast,
    onFilesChanged: () => onChange(),
    agentBusy: () => agentRunning,
    // টার্মিনালের "Fix with CodyZen": error সহ প্রশ্ন চ্যাটে পাঠানো
    ask: (text) => {
      if (controller) { toast("Wait for the current answer to finish."); return; }
      if (!wide()) ws.setPane("chat");
      send(text);
    },
  });
  els.convosToggle.onclick = () => els.convos.classList.toggle("open");

  els.modelBtn.onclick = (e) => { e.stopPropagation(); toggleModelMenu(els.modelMenu.hidden); };
  document.addEventListener("click", (e) => { if (!e.target.closest(".model-picker")) toggleModelMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") toggleModelMenu(false); });

  els.preview.addEventListener("close", () => { els.previewFrame.srcdoc = ""; });
  els.previewClose.onclick = () => els.preview.close();
  els.previewReload.onclick = () => {
    els.previewFrame.srcdoc = "";
    requestAnimationFrame(() => { els.previewFrame.srcdoc = previewHtml; });
  };

  els.messages.addEventListener("click", async (e) => {
    const copy = e.target.closest(".copy");
    if (copy) {
      const code = copy.closest(".code-block").querySelector("code").textContent;
      const label = copy.querySelector("span");
      try { await navigator.clipboard.writeText(code); label.textContent = "Copied"; }
      catch { label.textContent = "Failed"; }
      setTimeout(() => { label.textContent = "Copy"; }, 1500);
      return;
    }
    const run = e.target.closest(".run");
    if (run) {
      const block = run.closest(".code-block");
      const name = block.querySelector(".code-head > span")?.textContent || "HTML";
      openPreview(block.querySelector("code").textContent, name);
      return;
    }
    const openFileBtn = e.target.closest(".open-file");
    if (openFileBtn && current()) {
      const c = current();
      // ফাইলটা workspace-এ না থাকলে (যেমন পুরনো উত্তর) এই ব্লক থেকেই বসানো
      const f = projectFiles(c, Project.mergeFiles);
      if (f[openFileBtn.dataset.path] === undefined) {
        f[openFileBtn.dataset.path] = openFileBtn.closest(".code-block").querySelector("code").textContent;
        saveChats();
      }
      ws.open(c, openFileBtn.dataset.path);
      return;
    }
    const card = e.target.closest(".project");
    const chat = current();
    if (!card || !chat) return;
    if (e.target.closest(".proj-edit")) { ws.open(chat); return; }
    const files = Project.mergeFiles(chat.messages.slice(0, Number(card.dataset.index) + 1));
    if (e.target.closest(".proj-run")) {
      const html = Project.buildPreview(files);
      if (html) openPreview(html, chat.title);
    } else if (e.target.closest(".proj-zip")) {
      downloadZip(files, chat.title);
    }
  });

  setBusy();
  renderAgentToggle();
}
