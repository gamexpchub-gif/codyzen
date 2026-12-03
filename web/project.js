// CodyZen Code — উত্তর থেকে প্রজেক্টের ফাইল বের করা, ZIP বানানো আর ব্রাউজারে চালানো।
// কোনো বাইরের লাইব্রেরি নেই।

export const CodyZenProject = (() => {
  // --- ``` ব্লক থেকে ফাইল বের করা ------------------------------------------
  // মডেল ফাইল লেখে এভাবে:  ```python filename=app/main.py
  // কেউ কেউ লেখে:          ```python main.py
  function infoToFile(info) {
    const m = info.match(/filename=("?)([^\s"]+)\1/);
    if (m) return cleanPath(m[2]);
    const parts = info.trim().split(/\s+/);
    if (parts.length >= 2 && /[./]/.test(parts[1])) return cleanPath(parts[1]);
    if (parts.length === 1 && /^[\w.-]+\/[\w./-]+$|^[\w-]+\.[\w]+$/.test(parts[0]) && parts[0].includes(".")) {
      // ```index.html  (ভাষার নাম ছাড়া শুধু ফাইলের নাম)
      return cleanPath(parts[0]);
    }
    return null;
  }

  // "../", শুরুর "/" এসব সরিয়ে নিরাপদ relative path বানানো
  function cleanPath(p) {
    const segs = [];
    for (const s of p.replace(/\\/g, "/").split("/")) {
      if (!s || s === ".") continue;
      if (s === "..") { segs.pop(); continue; }
      segs.push(s.replace(/[<>:"|?*\u0000-\u001f]/g, "_"));
    }
    return segs.join("/") || null;
  }

  /** একটা উত্তরের সব ```ফাইল ব্লক: [{path, lang, code}] */
  function parseFiles(text) {
    const files = [];
    const parts = text.split("```");
    // শেষ ব্লক যদি বন্ধ না হয় (উত্তর মাঝপথে থেমেছে), সেটা বাদ
    const closedCount = parts.length % 2 === 1 ? parts.length : parts.length - 1;
    for (let i = 1; i < closedCount; i += 2) {
      const part = parts[i];
      const nl = part.indexOf("\n");
      if (nl === -1) continue;
      const info = part.slice(0, nl);
      const path = infoToFile(info);
      if (!path) continue;
      files.push({ path, lang: info.trim().split(/\s+/)[0], code: part.slice(nl + 1).replace(/\n$/, "") });
    }
    return files;
  }

  /** পুরো চ্যাটের ফাইল একসাথে — পরে লেখা ফাইল আগেরটাকে বদলে দেয় */
  function mergeFiles(messages) {
    const map = new Map();
    for (const m of messages) {
      if (m.role !== "assistant" || m.error) continue;
      for (const f of parseFiles(m.content)) map.set(f.path, f.code);
    }
    return map;
  }

  // --- ZIP (compression ছাড়া, "store") -------------------------------------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function makeZip(fileMap, root = "codyzen-project") {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const chunks = [];
    const central = [];
    let offset = 0;

    for (const [path, content] of fileMap) {
      const name = enc.encode(`${root}/${path}`);
      const data = enc.encode(content);
      const crc = crc32(data);

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // নাম UTF-8 (বাংলা নামও চলবে)
      local.setUint16(8, 0, true);      // store
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      chunks.push(new Uint8Array(local.buffer), name, data);

      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, 0, true);
      cd.setUint16(12, dosTime, true);
      cd.setUint16(14, dosDate, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, data.length, true);
      cd.setUint32(24, data.length, true);
      cd.setUint16(28, name.length, true);
      cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), name);

      offset += 30 + name.length + data.length;
    }

    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, fileMap.size, true);
    end.setUint16(10, fileMap.size, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);

    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
  }

  // --- ব্রাউজারে চালানো -----------------------------------------------------
  function findEntry(fileMap) {
    const htmls = [...fileMap.keys()].filter((p) => /(^|\/)index\.html?$/i.test(p));
    htmls.sort((a, b) => a.split("/").length - b.split("/").length);
    return htmls[0] ?? null;
  }

  function resolve(baseDir, href) {
    if (!href || /^([a-z]+:|\/\/|#|data:)/i.test(href)) return null;
    const clean = href.split(/[?#]/)[0];
    return cleanPath(clean.startsWith("/") ? clean : `${baseDir}/${clean}`);
  }

  /**
   * index.html-এর সাথে লাগানো CSS আর JS ফাইল ভেতরে বসিয়ে একটা HTML বানানো,
   * যেটা sandbox করা iframe-এ চালানো যায়।
   */
  function buildPreview(fileMap) {
    const entry = findEntry(fileMap);
    if (!entry) return null;
    const baseDir = entry.includes("/") ? entry.slice(0, entry.lastIndexOf("/")) : "";
    const doc = new DOMParser().parseFromString(fileMap.get(entry), "text/html");

    for (const link of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
      const css = fileMap.get(resolve(baseDir, link.getAttribute("href")));
      if (css === undefined) continue;
      const style = doc.createElement("style");
      style.textContent = css;
      link.replaceWith(style);
    }
    for (const script of doc.querySelectorAll("script[src]")) {
      const js = fileMap.get(resolve(baseDir, script.getAttribute("src")));
      if (js === undefined) continue;
      const inlineScript = doc.createElement("script");
      if (script.type) inlineScript.type = script.type;
      inlineScript.textContent = js;
      script.replaceWith(inlineScript);
    }
    return `<!doctype html>\n${doc.documentElement.outerHTML}`;
  }

  function isRunnableHtml(lang, path, code) {
    return /^html?$/i.test(lang) || /\.html?$/i.test(path ?? "") || /^\s*(<!doctype html|<html)/i.test(code);
  }

  // --- ZIP পড়া (আপলোড করা প্রজেক্টের জন্য) ---------------------------------
  const MAX_FILE = 1024 * 1024; // ১ MB-এর বড় ফাইল বাদ
  const MAX_FILES = 500;

  /** লেখা ফাইল কি না (binary হলে null) */
  function decodeText(bytes) {
    if (bytes.length > MAX_FILE) return null;
    const head = bytes.subarray(0, 8000);
    if (head.includes(0)) return null;
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
  }

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /** ZIP থেকে লেখা-ফাইলগুলো: Map(path → text)। ছবি বা binary বাদ পড়ে। */
  async function readZip(buffer) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("This is not a valid ZIP file.");
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const out = new Map();
    const skipped = [];
    const dec = new TextDecoder();
    for (let n = 0; n < count && out.size < MAX_FILES; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      if (name.endsWith("/") || /(^|\/)(__MACOSX|\.git|node_modules)\//.test(name)) continue;
      const path = cleanPath(name);
      if (!path) continue;
      if (usize > MAX_FILE || (method !== 0 && method !== 8)) { skipped.push(path); continue; }
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const raw = u8.subarray(start, start + csize);
      const bytes = method === 8 ? await inflate(raw) : raw;
      const text = decodeText(bytes);
      if (text === null) skipped.push(path); else out.set(path, text);
    }
    return { files: stripCommonRoot(out), skipped };
  }

  /** সব ফাইল একই ফোল্ডারের ভেতরে থাকলে সেই ফোল্ডারের নাম বাদ দেওয়া */
  function stripCommonRoot(files) {
    const paths = [...files.keys()];
    if (!paths.length || !paths.every((p) => p.includes("/"))) return files;
    const root = paths[0].split("/")[0];
    if (!paths.every((p) => p.startsWith(`${root}/`))) return files;
    return new Map([...files].map(([p, c]) => [p.slice(root.length + 1), c]));
  }

  /** একটা ফাইলের নাম অনুযায়ী রং (ট্রি-তে আইকনের জন্য) */
  function fileColor(path) {
    const e = path.split(".").pop().toLowerCase();
    return {
      html: "#f97316", htm: "#f97316", css: "#38bdf8", scss: "#ec4899", js: "#facc15", mjs: "#facc15", jsx: "#22d3ee",
      ts: "#3b82f6", tsx: "#3b82f6", py: "#4ade80", json: "#fbbf24", md: "#a78bfa", java: "#f87171", kt: "#a855f7",
      php: "#818cf8", sql: "#f472b6", rs: "#fb923c", go: "#22d3ee", dart: "#38bdf8", c: "#93c5fd", cpp: "#60a5fa",
      yml: "#f87171", yaml: "#f87171", sh: "#4ade80", txt: "#9ca3af", svg: "#fb923c",
    }[e] ?? "#9ca3af";
  }

  // --- sandbox-এ কী চালানো যায় -------------------------------------------
  /**
   * প্রজেক্ট দেখে চালানোর উপায়গুলো: [{ id, label, language, command }]
   * (sandbox-এ Python 3.12 আর Node.js 22 আছে)
   */
  function detectTargets(fileMap) {
    const paths = [...fileMap.keys()];
    const out = [];
    const add = (language, command, label) => {
      if (!out.some((t) => t.command === command)) out.push({ id: `${language}:${command}`, language, command, label: label ?? command });
    };
    const q = (p) => (/^[\w./-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`);
    const depth = (p) => p.split("/").length;
    const byPriority = (names) => (a, b) => {
      const ia = names.indexOf(a.split("/").pop()), ib = names.indexOf(b.split("/").pop());
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || depth(a) - depth(b) || a.localeCompare(b);
    };

    // Python
    const isTest = (p) => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(p);
    const py = paths.filter((p) => p.endsWith(".py") && !isTest(p) && !p.endsWith("__init__.py") && depth(p) <= 2)
      .sort(byPriority(["main.py", "app.py", "run.py", "cli.py", "manage.py"]));
    for (const p of py.slice(0, 6)) add("python", `python3 ${q(p)}`);
    if (paths.some(isTest)) add("python", "python3 -m pytest -q", "pytest (run tests)");

    // Node
    const pkg = fileMap.get("package.json");
    if (pkg) {
      try {
        const scripts = JSON.parse(pkg).scripts ?? {};
        if (scripts.start) add("node", "npm start --silent", "npm start");
        if (scripts.test) add("node", "npm test --silent", "npm test");
      } catch { /* ভুল package.json — বাদ */ }
    }
    const js = paths.filter((p) => /\.(c|m)?js$/.test(p) && depth(p) <= 2 && !/(^|\/)(script|app)\.js$/.test(p) || /(^|\/)(index|main|server|app)\.(c|m)?js$/.test(p) && depth(p) <= 2)
      .filter((p) => !/\.config\.|(^|\/)(public|static|assets|www)\//.test(p))
      .sort(byPriority(["index.js", "main.js", "server.js", "app.js"]));
    // index.html থাকলে ব্রাউজারের JS (script.js, app.js ইত্যাদি) টার্মিনালে চালানোর মানে নেই
    const hasWeb = !!findEntry(fileMap);
    for (const p of js.slice(0, 6)) {
      if (hasWeb && !/(^|\/)(server|index|main)\.(c|m)?js$/.test(p)) continue;
      add("node", `node ${q(p)}`);
    }
    for (const p of paths.filter((x) => x.endsWith(".ts") && !x.endsWith(".d.ts") && depth(x) <= 2).slice(0, 3)) {
      add("node", `ts-node ${q(p)}`);
    }
    return out;
  }

  /** কমান্ড দেখে কোন ভাষার sandbox লাগবে */
  const languageForCommand = (cmd) => (/^\s*(node|npm|npx|ts-node|jest|tsc)\b/.test(cmd) ? "node" : "python");

  return {
    parseFiles, mergeFiles, makeZip, buildPreview, findEntry, infoToFile, isRunnableHtml,
    cleanPath, readZip, decodeText, stripCommonRoot, fileColor, detectTargets, languageForCommand,
  };
})();
