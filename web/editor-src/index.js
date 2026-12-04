// CodyZen Code — কোড editor (CodeMirror 6)
// এই ফাইল থেকে `npm run build` দিয়ে ../vendor/codemirror.js তৈরি হয়।
// website শুধু তৈরি হওয়া ফাইলটা ব্যবহার করে, তাই সার্ভারে Node লাগে না।

import { basicSetup } from "codemirror";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, indentUnit } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { oneDark } from "@codemirror/theme-one-dark";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { python } from "@codemirror/lang-python";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { php } from "@codemirror/lang-php";
import { sql } from "@codemirror/lang-sql";
import { rust } from "@codemirror/lang-rust";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { go } from "@codemirror/lang-go";

// --- ফাইলের নাম দেখে ভাষা ------------------------------------------------
const BY_EXT = {
  js: () => javascript(), mjs: () => javascript(), cjs: () => javascript(),
  jsx: () => javascript({ jsx: true }),
  ts: () => javascript({ typescript: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  html: () => html(), htm: () => html(), vue: () => html(), svelte: () => html(),
  css: () => css(), scss: () => css(), less: () => css(),
  py: () => python(),
  json: () => json(),
  md: () => markdown(), markdown: () => markdown(),
  java: () => java(), kt: () => java(),
  c: () => cpp(), h: () => cpp(), cpp: () => cpp(), cc: () => cpp(), hpp: () => cpp(), cs: () => cpp(),
  php: () => php(),
  sql: () => sql(),
  rs: () => rust(),
  xml: () => xml(), svg: () => xml(),
  yml: () => yaml(), yaml: () => yaml(),
  go: () => go(),
  dart: () => java(),
};

const LABELS = {
  js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JavaScript (JSX)", ts: "TypeScript", tsx: "TypeScript (TSX)",
  html: "HTML", htm: "HTML", vue: "Vue", svelte: "Svelte", css: "CSS", scss: "SCSS", less: "Less", py: "Python",
  json: "JSON", md: "Markdown", markdown: "Markdown", java: "Java", kt: "Kotlin", c: "C", h: "C header", cpp: "C++",
  cc: "C++", hpp: "C++ header", cs: "C#", php: "PHP", sql: "SQL", rs: "Rust", xml: "XML", svg: "SVG", yml: "YAML",
  yaml: "YAML", go: "Go", dart: "Dart", txt: "Plain text", sh: "Shell", env: "Env",
};

const ext = (path) => (path.split("/").pop().split(".").pop() || "").toLowerCase();
export const languageLabel = (path) => LABELS[ext(path)] ?? "Plain text";
const languageFor = (path) => BY_EXT[ext(path)]?.() ?? [];

// --- তিনটা থিম -------------------------------------------------------------
const neoHighlight = HighlightStyle.define([
  { tag: t.keyword, color: "#c792ea" },
  { tag: [t.name, t.deleted, t.character, t.macroName], color: "#e4e1ff" },
  { tag: [t.propertyName], color: "#82aaff" },
  { tag: [t.function(t.variableName), t.labelName], color: "#82aaff" },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: "#f78c6c" },
  { tag: [t.definition(t.name), t.separator], color: "#e4e1ff" },
  { tag: [t.typeName, t.className, t.number, t.changed, t.annotation, t.modifier, t.self, t.namespace], color: "#ffcb6b" },
  { tag: [t.operator, t.operatorKeyword, t.url, t.escape, t.regexp, t.link, t.special(t.string)], color: "#89ddff" },
  { tag: [t.meta, t.comment], color: "#6f6a9c", fontStyle: "italic" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.link, textDecoration: "underline" },
  { tag: t.heading, fontWeight: "bold", color: "#c792ea" },
  { tag: [t.atom, t.bool, t.special(t.variableName)], color: "#f78c6c" },
  { tag: [t.processingInstruction, t.string, t.inserted], color: "#c3e88d" },
  { tag: [t.tagName], color: "#f07178" },
  { tag: [t.attributeName], color: "#ffcb6b" },
  { tag: t.invalid, color: "#ff5370" },
]);

const neoTheme = [
  EditorView.theme({
    "&": { color: "#e4e1ff", backgroundColor: "#0c0826" },
    ".cm-content": { caretColor: "#b9a2ff" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#b9a2ff" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "#3b2a8a" },
    ".cm-panels": { backgroundColor: "#120c36", color: "#e4e1ff" },
    ".cm-searchMatch": { backgroundColor: "#5b3df055", outline: "1px solid #8b5cf6" },
    ".cm-activeLine": { backgroundColor: "#8b74ff12" },
    ".cm-selectionMatch": { backgroundColor: "#8b74ff26" },
    ".cm-matchingBracket, .cm-nonmatchingBracket": { backgroundColor: "#8b74ff33", outline: "1px solid #8b74ff66" },
    ".cm-gutters": { backgroundColor: "#0c0826", color: "#5d5890", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "#8b74ff14", color: "#b9a2ff" },
    ".cm-foldPlaceholder": { backgroundColor: "transparent", border: "none", color: "#8d88b8" },
    ".cm-tooltip": { border: "1px solid #8b74ff44", backgroundColor: "#150f3a" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "#3b2a8a", color: "#fff" },
  }, { dark: true }),
  syntaxHighlighting(neoHighlight),
];

const lightTheme = EditorView.theme({
  "&": { backgroundColor: "#ffffff" },
  ".cm-gutters": { backgroundColor: "#ffffff", color: "#a3a6bd", border: "none" },
  ".cm-activeLine": { backgroundColor: "#6d4aff0d" },
  ".cm-activeLineGutter": { backgroundColor: "#6d4aff12", color: "#5b3df0" },
}, { dark: false });

const THEMES = { neo: neoTheme, dark: oneDark, light: lightTheme };

const baseTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "13.5px" },
  ".cm-scroller": { fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: "1.6" },
  "&.cm-focused": { outline: "none" },
});

// --- editor ----------------------------------------------------------------
/**
 * একটা editor বানায়। প্রতিটা ফাইলের নিজের undo-ইতিহাস থাকে।
 * opts.onChange(path, text) — লেখা বদলালে
 * opts.onCursor({line, col}) — cursor সরলে
 */
export function createEditor(parent, opts = {}) {
  const themeSlot = new Compartment();
  const readOnlySlot = new Compartment();
  let theme = opts.theme ?? "neo";
  let currentPath = null;
  const states = new Map(); // path → EditorState

  const listener = EditorView.updateListener.of((u) => {
    if (u.docChanged && currentPath) opts.onChange?.(currentPath, u.state.doc.toString());
    if (u.selectionSet || u.docChanged) {
      const pos = u.state.selection.main.head;
      const line = u.state.doc.lineAt(pos);
      opts.onCursor?.({ line: line.number, col: pos - line.from + 1 });
    }
  });

  const extensions = (path) => [
    basicSetup,
    keymap.of([indentWithTab]),
    indentUnit.of("  "),
    EditorState.tabSize.of(2),
    baseTheme,
    themeSlot.of(THEMES[theme] ?? neoTheme),
    readOnlySlot.of(EditorState.readOnly.of(false)),
    languageFor(path),
    listener,
  ];

  const view = new EditorView({ parent, state: EditorState.create({ doc: "", extensions: extensions("") }) });

  function stateFor(path, text) {
    const old = states.get(path);
    if (old && old.doc.toString() === text) return old;
    const s = EditorState.create({ doc: text, extensions: extensions(path) });
    states.set(path, s);
    return s;
  }

  return {
    view,
    /** একটা ফাইল খোলা (বা বাইরে থেকে বদলানো ফাইল নতুন করে দেখানো) */
    open(path, text) {
      if (currentPath) states.set(currentPath, view.state);
      currentPath = path;
      view.setState(stateFor(path, text));
      view.dispatch({ effects: themeSlot.reconfigure(THEMES[theme] ?? neoTheme) });
    },
    /** AI ফাইল বদলালে: খোলা থাকলে লেখা বদলে দেওয়া, undo দিয়ে আগের অবস্থায় ফেরা যায় */
    replace(path, text) {
      if (path === currentPath) {
        if (view.state.doc.toString() !== text) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
        }
      } else {
        states.delete(path);
      }
    },
    forget(path) {
      states.delete(path);
      if (path === currentPath) {
        currentPath = null;
        view.setState(EditorState.create({ doc: "", extensions: extensions("") }));
      }
    },
    rename(from, to) {
      const s = from === currentPath ? view.state : states.get(from);
      states.delete(from);
      if (s) states.set(to, EditorState.create({ doc: s.doc.toString(), extensions: extensions(to) }));
      if (from === currentPath) { currentPath = null; this.open(to, s.doc.toString()); }
    },
    clear() {
      states.clear();
      currentPath = null;
      view.setState(EditorState.create({ doc: "", extensions: extensions("") }));
    },
    setTheme(name) {
      theme = name;
      view.dispatch({ effects: themeSlot.reconfigure(THEMES[name] ?? neoTheme) });
    },
    setReadOnly(on) {
      view.dispatch({ effects: readOnlySlot.reconfigure(EditorState.readOnly.of(on)) });
    },
    get path() { return currentPath; },
    focus() { view.focus(); },
  };
}
