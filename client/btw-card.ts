import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { btwAskSubscription, type BtwMode, type BtwStreamEvent } from "../shared/btw";
import { createTodoRpc } from "../shared/todos";

// Minimal DOM interfaces so the plugin typechecks cleanly without "DOM" in tsconfig.json.
interface MinimalRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface MinimalStyle {
  display: string;
  left: string;
  bottom: string;
  transform: string;
}

interface MinimalEvent {
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface MinimalElement {
  id: string;
  className: string;
  innerHTML: string;
  textContent: string | null;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  style: MinimalStyle;
  setAttribute(name: string, value: string): void;
  appendChild(child: MinimalElement): MinimalElement;
  remove(): void;
  focus(): void;
  getBoundingClientRect(): MinimalRect;
  addEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  removeEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  querySelectorAll(selector: string): ArrayLike<MinimalElement>;
}

interface MinimalDocument {
  head?: MinimalElement | null;
  body?: MinimalElement | null;
  createElement(tag: string): MinimalElement;
  getElementById(id: string): MinimalElement | null;
  querySelectorAll(selector: string): ArrayLike<MinimalElement>;
  addEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  removeEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
}

interface MinimalWindow {
  innerWidth: number;
  innerHeight: number;
  document?: MinimalDocument;
  navigator?: { clipboard?: { writeText(text: string): Promise<void> } };
  setTimeout(cb: () => void, ms: number): number;
  clearTimeout(id: number): void;
  requestAnimationFrame(cb: () => void): number;
}

export interface BtwLaunchContext {
  agentId: string;
  agentTitle?: string | null;
  workspaceId?: string | null;
  workspaceName?: string | null;
  hostId?: string | null;
  initialMode?: BtwMode;
  initialQuestion?: string;
  selectedText?: string;
}

const BTW_STYLE_ID = "paseo-adhd-btw-styles";
const BTW_ROOT_ID = "paseo-adhd-btw-root";

const BOOKMARK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';

const COPY_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

const CHECK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

function getWebWindow(): MinimalWindow | null {
  if (Platform.OS !== "web") return null;
  const g = globalThis as unknown as { window?: MinimalWindow };
  if (!g.window || !g.window.document || !g.window.document.body) return null;
  return g.window;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code class="adhd-btw-icode">$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return out;
}

/**
 * Lightweight, XSS-safe Markdown renderer tailored for concise /btw side answers.
 */
function renderSafeMarkdown(raw: string): string {
  const parts = raw.split(/```/);
  const htmlChunks: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 1) {
      // Code block: strip optional language tag on first line.
      const firstNl = parts[i].indexOf("\n");
      const codeBody = firstNl === -1 ? parts[i] : parts[i].slice(firstNl + 1);
      htmlChunks.push(
        `<pre class="adhd-btw-pre"><code>${escapeHtml(codeBody.replace(/\n$/, ""))}</code></pre>`,
      );
      continue;
    }

    const lines = parts[i].split(/\r?\n/);
    let inList = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (inList) {
          htmlChunks.push("</ul>");
          inList = false;
        }
        continue;
      }

      const bulletMatch = /^[-*•]\s+(.*)$/.exec(trimmed);
      if (bulletMatch) {
        if (!inList) {
          htmlChunks.push('<ul class="adhd-btw-list">');
          inList = true;
        }
        htmlChunks.push(`<li>${renderInlineMarkdown(bulletMatch[1])}</li>`);
        continue;
      }

      if (inList) {
        htmlChunks.push("</ul>");
        inList = false;
      }

      const headingMatch = /^#{1,3}\s+(.*)$/.exec(trimmed);
      if (headingMatch) {
        htmlChunks.push(`<div class="adhd-btw-h">${renderInlineMarkdown(headingMatch[1])}</div>`);
      } else {
        htmlChunks.push(`<p class="adhd-btw-p">${renderInlineMarkdown(trimmed)}</p>`);
      }
    }

    if (inList) {
      htmlChunks.push("</ul>");
    }
  }

  return htmlChunks.join("");
}

function formatContextBlock(question: string, answer: string): string {
  const cleanQ = question.trim();
  const cleanA = answer.trim();
  const quotedAnswer = cleanA
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
  return `> **Side question (BTW):** ${cleanQ}\n>\n${quotedAnswer}\n\n`;
}

function formatDirectContextMessage(question: string, answer: string): string {
  return [
    "Context from a read-only side question (/btw) — keep this in mind for our current task (no extra action needed unless relevant):",
    "",
    `Q: ${question.trim()}`,
    `A: ${answer.trim()}`,
  ].join("\n");
}

function ensureBtwStyles(doc: MinimalDocument): void {
  if (!doc.head) return;
  let style = doc.getElementById(BTW_STYLE_ID);
  if (!style) {
    style = doc.createElement("style");
    style.id = BTW_STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = `
@keyframes adhdBtwIn {
  from { opacity: 0; transform: translate(-50%, 8px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@keyframes adhdBtwPulse {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
#${BTW_ROOT_ID} {
  position: fixed;
  left: 50%;
  bottom: 96px;
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 32px));
  z-index: 2147482900;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  color: #f4f4f5;
  animation: adhdBtwIn 150ms cubic-bezier(0.16, 1, 0.3, 1);
}
#${BTW_ROOT_ID} * {
  box-sizing: border-box;
}
.adhd-btw-card {
  border-radius: 9px;
  border: 1px solid #27272e;
  background: rgba(16, 16, 20, 0.96);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.adhd-btw-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid #222228;
  background: #0c0c0e;
}
.adhd-btw-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.adhd-btw-badge {
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid #2e2e36;
  background: #18181d;
  color: #e4e4e7;
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  flex-shrink: 0;
}
.adhd-btw-seg {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  gap: 2px;
  border-radius: 6px;
  border: 1px solid #222228;
  background: #0c0c0e;
  flex-shrink: 0;
}
.adhd-btw-seg-btn {
  padding: 2.5px 7px;
  border-radius: 4px;
  border: none;
  background: transparent;
  color: #71717a;
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  line-height: 1.2;
  transition: background-color 110ms ease, color 110ms ease;
}
.adhd-btw-seg-btn:hover {
  color: #d4d4d8;
}
.adhd-btw-seg-btn.active {
  background: #e4e4e7;
  color: #09090b;
  font-weight: 700;
}
.adhd-btw-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: #71717a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.adhd-btw-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #e4e4e7;
  animation: adhdBtwPulse 1.1s ease-in-out infinite;
  flex-shrink: 0;
}
.adhd-btw-close {
  width: 24px;
  height: 24px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: #71717a;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.adhd-btw-close:hover {
  background: #1a1a20;
  color: #f4f4f5;
  border-color: #27272e;
}
.adhd-btw-q {
  padding: 8px 12px;
  border-bottom: 1px solid #1d1d23;
  background: #111115;
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
.adhd-btw-q-rail {
  width: 2px;
  align-self: stretch;
  background: #3f3f46;
  border-radius: 2px;
  flex-shrink: 0;
}
.adhd-btw-q-text {
  font-size: 12px;
  line-height: 1.45;
  color: #a1a1aa;
  word-break: break-word;
}
.adhd-btw-body {
  padding: 12px 14px;
  max-height: 42vh;
  overflow-y: auto;
  font-size: 13px;
  line-height: 1.55;
  color: #e4e4e7;
}
.adhd-btw-p {
  margin: 0 0 8px 0;
}
.adhd-btw-p:last-child {
  margin-bottom: 0;
}
.adhd-btw-h {
  font-size: 13px;
  font-weight: 700;
  color: #f4f4f5;
  margin: 8px 0 4px;
}
.adhd-btw-list {
  margin: 0 0 8px 0;
  padding-left: 18px;
}
.adhd-btw-list li {
  margin-bottom: 4px;
}
.adhd-btw-icode {
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  background: #18181f;
  border: 1px solid #27272e;
  border-radius: 4px;
  padding: 1px 4px;
  color: #f4f4f5;
}
.adhd-btw-pre {
  margin: 6px 0 8px;
  padding: 9px 10px;
  border-radius: 6px;
  border: 1px solid #222228;
  background: #09090b;
  overflow-x: auto;
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.45;
  color: #d4d4d8;
}
.adhd-btw-cursor {
  display: inline-block;
  width: 6px;
  height: 13px;
  margin-left: 3px;
  vertical-align: -2px;
  background: #e4e4e7;
  animation: adhdBtwPulse 0.85s ease-in-out infinite;
}
.adhd-btw-placeholder {
  color: #71717a;
  font-size: 12.5px;
}
.adhd-btw-error {
  color: #d9826c;
  font-size: 12.5px;
}
.adhd-btw-prompt-wrap {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.adhd-btw-input {
  width: 100%;
  min-height: 54px;
  max-height: 140px;
  resize: vertical;
  padding: 9px 10px;
  border-radius: 6px;
  border: 1px solid #27272e;
  background: #0c0c0e;
  color: #f4f4f5;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.45;
  outline: none;
}
.adhd-btw-input:focus {
  border-color: #52525b;
}
.adhd-btw-input::placeholder {
  color: #71717a;
}
.adhd-btw-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid #222228;
  background: #0c0c0e;
}
.adhd-btw-footer-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.adhd-btw-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid #27272e;
  background: #16161a;
  color: #d4d4d8;
  transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
}
.adhd-btw-btn:hover:not(:disabled) {
  background: #1f1f26;
  border-color: #3f3f46;
  color: #ffffff;
}
.adhd-btw-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.adhd-btw-btn-primary {
  background: #e4e4e7;
  border-color: #e4e4e7;
  color: #09090b;
  font-weight: 700;
}
.adhd-btw-btn-primary:hover:not(:disabled) {
  background: #ffffff;
  border-color: #ffffff;
  color: #09090b;
}
.adhd-btw-icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid #27272e;
  background: #16161a;
  color: #a1a1aa;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
}
.adhd-btw-icon-btn:hover:not(:disabled) {
  background: #1f1f26;
  border-color: #3f3f46;
  color: #ffffff;
}
.adhd-btw-icon-btn svg {
  width: 13px;
  height: 13px;
  display: block;
}
.adhd-btw-hint {
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: #71717a;
}
`;
}

function positionAboveComposer(win: MinimalWindow, doc: MinimalDocument, root: MinimalElement): void {
  const candidates = doc.querySelectorAll('textarea, [contenteditable="true"]');
  let bestRect: MinimalRect | null = null;
  let bestScore = -1;

  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    const r = el.getBoundingClientRect();
    if (r.width < 220 || r.height < 20 || r.bottom < win.innerHeight * 0.45) continue;
    const score = r.width + r.bottom;
    if (score > bestScore) {
      bestScore = score;
      bestRect = r;
    }
  }

  if (bestRect) {
    const centerX = Math.round(bestRect.left + bestRect.width / 2);
    const bottomOffset = Math.max(24, Math.round(win.innerHeight - bestRect.top + 14));
    root.style.left = `${centerX}px`;
    root.style.bottom = `${bottomOffset}px`;
    root.style.transform = "translateX(-50%)";
  } else {
    root.style.left = "50%";
    root.style.bottom = "96px";
    root.style.transform = "translateX(-50%)";
  }
}

let activeDismiss: (() => void) | null = null;

export function dismissBtwCard(): void {
  if (activeDismiss) {
    activeDismiss();
    activeDismiss = null;
  }
}

/**
 * Opens the dismissible Precision Craft /btw card on Desktop/Web,
 * streams the read-only side answer, and offers actions to add it back
 * into the original chat's context or save it as a bookmark.
 */
export function openBtwCard(client: PluginClientContext, ctx: BtwLaunchContext): void {
  const win = getWebWindow();
  if (!win || !win.document || !win.document.body) return;
  const doc = win.document;

  dismissBtwCard();
  ensureBtwStyles(doc);

  const root = doc.createElement("div");
  root.id = BTW_ROOT_ID;
  root.setAttribute("data-adhd-ignore", "true");
  doc.body?.appendChild(root);
  positionAboveComposer(win, doc, root);

  let stopStream: (() => void) | null = null;
  let closed = false;

  const cancelStream = () => {
    if (stopStream) {
      try {
        stopStream();
      } catch {
        // Ignore close errors.
      }
      stopStream = null;
    }
  };

  const onKeyDown = (ev: MinimalEvent) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      dismiss();
    }
  };

  const dismiss = () => {
    if (closed) return;
    closed = true;
    cancelStream();
    doc.removeEventListener("keydown", onKeyDown, true);
    root.remove();
    if (activeDismiss === dismiss) {
      activeDismiss = null;
    }
  };

  activeDismiss = dismiss;
  doc.addEventListener("keydown", onKeyDown, true);

  let activeMode: BtwMode = ctx.initialMode ?? "context";

  const createModeToggle = (onSelect: (nextMode: BtwMode) => void): MinimalElement => {
    const seg = doc.createElement("div");
    seg.className = "adhd-btw-seg";

    const ctxBtn = doc.createElement("button");
    ctxBtn.className = activeMode === "context" ? "adhd-btw-seg-btn active" : "adhd-btw-seg-btn";
    ctxBtn.setAttribute("type", "button");
    ctxBtn.textContent = "This chat";
    ctxBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (activeMode !== "context") onSelect("context");
    });

    const pureBtn = doc.createElement("button");
    pureBtn.className = activeMode === "pure" ? "adhd-btw-seg-btn active" : "adhd-btw-seg-btn";
    pureBtn.setAttribute("type", "button");
    pureBtn.textContent = "No context";
    pureBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (activeMode !== "pure") onSelect("pure");
    });

    seg.appendChild(ctxBtn);
    seg.appendChild(pureBtn);
    return seg;
  };

  const renderPromptMode = (prefill = "") => {
    cancelStream();
    root.innerHTML = "";

    const card = doc.createElement("div");
    card.className = "adhd-btw-card";

    const header = doc.createElement("div");
    header.className = "adhd-btw-header";
    const hLeft = doc.createElement("div");
    hLeft.className = "adhd-btw-header-left";
    const badge = doc.createElement("span");
    badge.className = "adhd-btw-badge";
    badge.textContent = activeMode === "pure" ? "ASK" : "BTW";

    const toggle = createModeToggle((nextMode) => {
      const currentVal = input.value ?? "";
      activeMode = nextMode;
      renderPromptMode(currentVal);
    });

    hLeft.appendChild(badge);
    hLeft.appendChild(toggle);

    const closeBtn = doc.createElement("button");
    closeBtn.className = "adhd-btw-close";
    closeBtn.setAttribute("type", "button");
    closeBtn.setAttribute("aria-label", "Dismiss");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      dismiss();
    });
    header.appendChild(hLeft);
    header.appendChild(closeBtn);

    const wrap = doc.createElement("div");
    wrap.className = "adhd-btw-prompt-wrap";

    const input = doc.createElement("textarea");
    input.className = "adhd-btw-input";
    input.placeholder =
      activeMode === "pure"
        ? "Ask any standalone question (zero chat or project context)..."
        : "Ask a quick side question using this chat's context...";
    if (prefill) {
      input.value = prefill;
    }

    wrap.appendChild(input);

    const footer = doc.createElement("div");
    footer.className = "adhd-btw-footer";
    const hint = doc.createElement("span");
    hint.className = "adhd-btw-hint";
    hint.textContent = "Enter to ask · Tab to switch mode · Esc";

    const askBtn = doc.createElement("button");
    askBtn.className = "adhd-btw-btn adhd-btw-btn-primary";
    askBtn.setAttribute("type", "button");
    askBtn.textContent = "Ask";

    const submitQuestion = () => {
      const q = (input.value ?? "").trim();
      if (!q) return;
      startStreamingQuestion(q, activeMode);
    };

    askBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      submitQuestion();
    });

    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Tab") {
        ev.preventDefault();
        ev.stopPropagation();
        const currentVal = input.value ?? "";
        activeMode = activeMode === "context" ? "pure" : "context";
        renderPromptMode(currentVal);
        return;
      }
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        ev.stopPropagation();
        submitQuestion();
      }
    });

    footer.appendChild(hint);
    footer.appendChild(askBtn);

    card.appendChild(header);
    card.appendChild(wrap);
    card.appendChild(footer);
    root.appendChild(card);

    win.requestAnimationFrame(() => {
      input.focus();
    });
  };

  const startStreamingQuestion = (question: string, mode: BtwMode) => {
    activeMode = mode;
    cancelStream();
    root.innerHTML = "";

    const isPure = mode === "pure";
    let currentText = "";
    let isDone = false;
    let hasError = false;
    let modelLabel: string | null = null;
    let phaseLabel = isPure ? "Starting…" : "Reading context…";

    const card = doc.createElement("div");
    card.className = "adhd-btw-card";

    // Header with mode toggle (clicking the other pill immediately re-runs in that mode)
    const header = doc.createElement("div");
    header.className = "adhd-btw-header";
    const hLeft = doc.createElement("div");
    hLeft.className = "adhd-btw-header-left";
    const badge = doc.createElement("span");
    badge.className = "adhd-btw-badge";
    badge.textContent = isPure ? "ASK" : "BTW";

    const toggle = createModeToggle((nextMode) => {
      startStreamingQuestion(question, nextMode);
    });

    const statusEl = doc.createElement("span");
    statusEl.className = "adhd-btw-status";
    hLeft.appendChild(badge);
    hLeft.appendChild(toggle);
    hLeft.appendChild(statusEl);

    const closeBtn = doc.createElement("button");
    closeBtn.className = "adhd-btw-close";
    closeBtn.setAttribute("type", "button");
    closeBtn.setAttribute("aria-label", "Dismiss");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      dismiss();
    });
    header.appendChild(hLeft);
    header.appendChild(closeBtn);

    // Question strip
    const qStrip = doc.createElement("div");
    qStrip.className = "adhd-btw-q";
    const qRail = doc.createElement("div");
    qRail.className = "adhd-btw-q-rail";
    const qText = doc.createElement("div");
    qText.className = "adhd-btw-q-text";
    qText.textContent = question;
    qStrip.appendChild(qRail);
    qStrip.appendChild(qText);

    // Streaming Answer Body
    const body = doc.createElement("div");
    body.className = "adhd-btw-body";

    // Footer Actions
    const footer = doc.createElement("div");
    footer.className = "adhd-btw-footer";
    const leftGroup = doc.createElement("div");
    leftGroup.className = "adhd-btw-footer-group";
    const rightGroup = doc.createElement("div");
    rightGroup.className = "adhd-btw-footer-group";

    const addToComposerBtn = doc.createElement("button");
    addToComposerBtn.className = isPure
      ? "adhd-btw-btn"
      : "adhd-btw-btn adhd-btw-btn-primary";
    addToComposerBtn.setAttribute("type", "button");
    addToComposerBtn.textContent = "Add to composer";
    addToComposerBtn.disabled = true;

    const sendToChatBtn = doc.createElement("button");
    sendToChatBtn.className = "adhd-btw-btn";
    sendToChatBtn.setAttribute("type", "button");
    sendToChatBtn.textContent = "Send to chat";
    sendToChatBtn.disabled = true;

    const copyPrimaryBtn = doc.createElement("button");
    copyPrimaryBtn.className = "adhd-btw-btn adhd-btw-btn-primary";
    copyPrimaryBtn.setAttribute("type", "button");
    copyPrimaryBtn.textContent = "Copy answer";
    copyPrimaryBtn.disabled = true;

    const bookmarkBtn = doc.createElement("button");
    bookmarkBtn.className = "adhd-btw-icon-btn";
    bookmarkBtn.setAttribute("type", "button");
    bookmarkBtn.setAttribute("title", "Save to Bookmarks");
    bookmarkBtn.setAttribute("aria-label", "Save to Bookmarks");
    bookmarkBtn.innerHTML = BOOKMARK_SVG;
    bookmarkBtn.disabled = true;

    const copyIconBtn = doc.createElement("button");
    copyIconBtn.className = "adhd-btw-icon-btn";
    copyIconBtn.setAttribute("type", "button");
    copyIconBtn.setAttribute("title", "Copy answer");
    copyIconBtn.setAttribute("aria-label", "Copy answer");
    copyIconBtn.innerHTML = COPY_SVG;
    copyIconBtn.disabled = true;

    const askAnotherBtn = doc.createElement("button");
    askAnotherBtn.className = "adhd-btw-btn";
    askAnotherBtn.setAttribute("type", "button");
    askAnotherBtn.textContent = "Ask another";
    askAnotherBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      renderPromptMode();
    });

    if (isPure) {
      leftGroup.appendChild(copyPrimaryBtn);
      leftGroup.appendChild(addToComposerBtn);
      rightGroup.appendChild(bookmarkBtn);
      rightGroup.appendChild(askAnotherBtn);
    } else {
      leftGroup.appendChild(addToComposerBtn);
      leftGroup.appendChild(sendToChatBtn);
      rightGroup.appendChild(bookmarkBtn);
      rightGroup.appendChild(copyIconBtn);
      rightGroup.appendChild(askAnotherBtn);
    }
    footer.appendChild(leftGroup);
    footer.appendChild(rightGroup);

    card.appendChild(header);
    card.appendChild(qStrip);
    card.appendChild(body);
    card.appendChild(footer);
    root.appendChild(card);

    const updateStatus = () => {
      if (hasError) {
        statusEl.innerHTML = "";
        statusEl.textContent = "Error";
        return;
      }
      if (isDone) {
        statusEl.innerHTML = "";
        statusEl.textContent = modelLabel ?? "";
        return;
      }
      const label = modelLabel ? `${modelLabel} · ${phaseLabel}` : phaseLabel;
      statusEl.innerHTML = `<span class="adhd-btw-dot"></span><span>${escapeHtml(label)}</span>`;
    };

    const updateBody = () => {
      const wasNearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 48;
      if (!currentText) {
        body.innerHTML = `<div class="adhd-btw-placeholder">${escapeHtml(phaseLabel)}</div>`;
      } else {
        const rendered = renderSafeMarkdown(currentText);
        body.innerHTML = isDone ? rendered : `${rendered}<span class="adhd-btw-cursor"></span>`;
      }
      if (wasNearBottom) {
        body.scrollTop = body.scrollHeight;
      }

      const hasAnswer = currentText.trim().length > 0 && !hasError;
      addToComposerBtn.disabled = !hasAnswer;
      sendToChatBtn.disabled = !hasAnswer || !isDone;
      copyPrimaryBtn.disabled = !hasAnswer;
      bookmarkBtn.disabled = !hasAnswer;
      copyIconBtn.disabled = !hasAnswer;
    };

    const doCopy = (isPrimary: boolean) => {
      if (!currentText.trim()) return;
      void win.navigator?.clipboard
        ?.writeText(currentText.trim())
        .then(() => {
          if (isPrimary) {
            copyPrimaryBtn.textContent = "Copied ✓";
            win.setTimeout(() => {
              if (!closed) copyPrimaryBtn.textContent = "Copy answer";
            }, 1500);
          } else {
            copyIconBtn.innerHTML = CHECK_SVG;
            win.setTimeout(() => {
              if (!closed) copyIconBtn.innerHTML = COPY_SVG;
            }, 1500);
          }
        })
        .catch(() => {});
    };

    copyPrimaryBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      doCopy(true);
    });

    copyIconBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      doCopy(false);
    });

    addToComposerBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!currentText.trim()) return;
      const composers = client.composers({ agentId: ctx.agentId });
      const composer = composers[0] ?? client.composers({ focused: true })[0];
      if (!composer) {
        addToComposerBtn.textContent = "No composer";
        return;
      }
      composer.insertText(formatContextBlock(question, currentText));
      void composer.focus().catch(() => {});
      addToComposerBtn.textContent = "Added ✓";
      win.setTimeout(() => {
        if (!closed) dismiss();
      }, 650);
    });

    sendToChatBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!currentText.trim() || !isDone) return;
      sendToChatBtn.disabled = true;
      sendToChatBtn.textContent = "Sending…";
      void client.paseo.agents
        .ref(ctx.agentId)
        .send(formatDirectContextMessage(question, currentText))
        .then(() => {
          sendToChatBtn.textContent = "Sent to chat ✓";
          win.setTimeout(() => {
            if (!closed) dismiss();
          }, 700);
        })
        .catch(() => {
          sendToChatBtn.disabled = false;
          sendToChatBtn.textContent = "Send failed";
        });
    });

    bookmarkBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!currentText.trim()) return;
      bookmarkBtn.disabled = true;
      void client
        .rpc(createTodoRpc, {
          note: `${isPure ? "ASK" : "BTW"}: ${question}`,
          selectedText: currentText.trim(),
          prefix: "",
          suffix: "",
          agentId: isPure ? null : ctx.agentId,
          agentTitle: isPure ? null : (ctx.agentTitle ?? null),
          workspaceId: ctx.workspaceId ?? null,
          workspaceName: ctx.workspaceName ?? null,
          hostId: ctx.hostId ?? null,
        })
        .then(() => {
          bookmarkBtn.innerHTML = CHECK_SVG;
        })
        .catch(() => {
          bookmarkBtn.disabled = false;
        });
    });

    updateStatus();
    updateBody();

    const handle = client.subscribe(
      btwAskSubscription,
      {
        question,
        mode,
        agentId: ctx.agentId,
        workspaceId: ctx.workspaceId ?? null,
        selectedText: isPure ? undefined : ctx.selectedText,
      },
      (event: BtwStreamEvent) => {
        if (closed) return;
        if (event.type === "status") {
          modelLabel = event.modelLabel ?? modelLabel;
          phaseLabel =
            event.phase === "reading_context"
              ? "Reading context…"
              : event.phase === "starting"
                ? "Starting…"
                : "Thinking…";
          updateStatus();
          if (!currentText) updateBody();
          return;
        }
        if (event.type === "text") {
          modelLabel = event.modelLabel ?? modelLabel;
          phaseLabel = "Streaming…";
          currentText = event.text;
          updateStatus();
          updateBody();
          return;
        }
        if (event.type === "done") {
          modelLabel = event.modelLabel ?? modelLabel;
          currentText = event.text;
          isDone = true;
          stopStream = null;
          updateStatus();
          updateBody();
          return;
        }
        if (event.type === "error") {
          hasError = true;
          isDone = true;
          stopStream = null;
          updateStatus();
          body.innerHTML = `<div class="adhd-btw-error">${escapeHtml(event.message)}</div>`;
          addToComposerBtn.disabled = true;
          sendToChatBtn.disabled = true;
          copyPrimaryBtn.disabled = true;
          bookmarkBtn.disabled = true;
          copyIconBtn.disabled = true;
        }
      },
      {
        onClosed(info) {
          if (closed || isDone) return;
          if (info.error) {
            hasError = true;
            isDone = true;
            updateStatus();
            body.innerHTML = `<div class="adhd-btw-error">${escapeHtml(info.error.message)}</div>`;
          }
        },
      },
    );

    stopStream = () => handle();
  };

  if (ctx.initialQuestion?.trim()) {
    startStreamingQuestion(ctx.initialQuestion.trim(), activeMode);
  } else {
    renderPromptMode();
  }
}
