import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { createTodoRpc, type TodoAnchor } from "../shared/todos";
import { getActiveContext } from "./runtime-bridge";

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
  cssText: string;
  left: string;
  top: string;
  width: string;
  height: string;
  opacity: string;
  display: string;
  setProperty(name: string, value: string): void;
}

interface MinimalNode {
  nodeType: number;
  nodeValue: string | null;
  textContent: string | null;
  parentElement: MinimalElement | null;
  parentNode: MinimalNode | null;
}

interface MinimalElement extends MinimalNode {
  id: string;
  tagName: string;
  className: string;
  innerHTML: string;
  style: MinimalStyle;
  isConnected?: boolean;
  disabled?: boolean;
  value?: string;
  placeholder?: string;
  rows?: number;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  closest(selector: string): MinimalElement | null;
  contains(node: MinimalNode | null): boolean;
  appendChild<T extends MinimalNode>(child: T): T;
  remove(): void;
  focus(): void;
  select?(): void;
  getBoundingClientRect(): MinimalRect;
  scrollIntoView(options?: { behavior?: "smooth" | "auto"; block?: "center" | "nearest" | "start" | "end" }): void;
  addEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  removeEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  querySelector(selector: string): MinimalElement | null;
  querySelectorAll(selector: string): ArrayLike<MinimalElement>;
}

interface MinimalEvent {
  target: MinimalNode | null;
  key?: string;
  code?: string;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface MinimalRange {
  startContainer: MinimalNode;
  startOffset: number;
  endContainer: MinimalNode;
  endOffset: number;
  commonAncestorContainer: MinimalNode;
  collapsed: boolean;
  setStart(node: MinimalNode, offset: number): void;
  setEnd(node: MinimalNode, offset: number): void;
  getBoundingClientRect(): MinimalRect;
  getClientRects(): ArrayLike<MinimalRect>;
  toString(): string;
}

interface MinimalSelection {
  rangeCount: number;
  isCollapsed: boolean;
  anchorNode: MinimalNode | null;
  focusNode: MinimalNode | null;
  getRangeAt(index: number): MinimalRange;
  toString(): string;
  removeAllRanges(): void;
}

interface MinimalTreeWalker {
  nextNode(): MinimalNode | null;
}

interface MinimalMutationObserver {
  observe(target: MinimalNode, options: { childList?: boolean; subtree?: boolean; characterData?: boolean }): void;
  disconnect(): void;
}

interface MinimalDocument {
  head?: MinimalElement | null;
  body?: MinimalElement | null;
  activeElement?: MinimalElement | null;
  createElement(tag: string): MinimalElement;
  createRange(): MinimalRange;
  createTreeWalker(root: MinimalNode, whatToShow: number): MinimalTreeWalker;
  getElementById(id: string): MinimalElement | null;
  querySelector(selector: string): MinimalElement | null;
  querySelectorAll(selector: string): ArrayLike<MinimalElement>;
  addEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  removeEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
}

interface MinimalWindow {
  innerWidth: number;
  innerHeight: number;
  location?: { href: string; pathname: string; search: string; hash: string };
  document?: MinimalDocument;
  MutationObserver?: new (callback: () => void) => MinimalMutationObserver;
  getSelection(): MinimalSelection | null;
  setTimeout(cb: () => void, ms: number): number;
  clearTimeout(id: number): void;
  setInterval(cb: () => void, ms: number): number;
  clearInterval(id: number): void;
  requestAnimationFrame(cb: () => void): number;
  addEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  removeEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
}

const STYLE_ID = "paseo-adhd-runtime-styles";
const POPUP_ROOT_ID = "paseo-adhd-selection-root";
const HIGHLIGHT_ROOT_ID = "paseo-adhd-highlight-root";
const SHOW_TEXT = 4;

const IGNORED_ANCESTOR_SELECTOR = [
  `#${POPUP_ROOT_ID}`,
  `#${HIGHLIGHT_ROOT_ID}`,
  '[data-testid="adhd-todo-panel"]',
  '[data-adhd-ignore="true"]',
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[role="textbox"]',
  '[role="navigation"]',
  '[role="tablist"]',
  '[role="menubar"]',
  '[role="menu"]',
  "nav",
].join(", ");

interface CapturedSelection {
  selectedText: string;
  prefix: string;
  suffix: string;
  rect: MinimalRect;
  agentId: string | null;
  workspaceId: string | null;
  hostId: string | null;
  pageUrl: string | null;
}

function getWebWindow(): MinimalWindow | null {
  if (Platform.OS !== "web") return null;
  const g = globalThis as unknown as { window?: MinimalWindow };
  if (!g.window || !g.window.document || !g.window.document.body) return null;
  return g.window;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getElementFromNode(node: MinimalNode | null): MinimalElement | null {
  if (!node) return null;
  if (node.nodeType === 1) return node as MinimalElement;
  return node.parentElement;
}

function isIgnoredElement(el: MinimalElement | null): boolean {
  if (!el) return true;
  if (el.closest(IGNORED_ANCESTOR_SELECTOR)) return true;
  return false;
}

function extractSelectionContextAroundRange(range: MinimalRange): { prefix: string; suffix: string } {
  const container = getElementFromNode(range.commonAncestorContainer);
  if (!container) return { prefix: "", suffix: "" };

  // Walk up a couple levels to get paragraph/block text for context disambiguation.
  let block: MinimalElement = container;
  for (let i = 0; i < 4 && block.parentElement; i += 1) {
    const textLen = (block.textContent ?? "").length;
    if (textLen >= 160) break;
    const parent = block.parentElement;
    if (parent.tagName === "BODY" || parent.tagName === "HTML") break;
    block = parent;
  }

  const fullText = block.textContent ?? "";
  const selected = range.toString();
  if (!fullText || !selected) return { prefix: "", suffix: "" };

  const idx = fullText.indexOf(selected);
  if (idx === -1) return { prefix: "", suffix: "" };

  const prefix = normalizeWhitespace(fullText.slice(Math.max(0, idx - 72), idx)).slice(-64);
  const suffix = normalizeWhitespace(
    fullText.slice(idx + selected.length, idx + selected.length + 72),
  ).slice(0, 64);
  return { prefix, suffix };
}

function detectDomIdsFromAncestors(node: MinimalNode | null): {
  agentId: string | null;
  workspaceId: string | null;
} {
  let agentId: string | null = null;
  let workspaceId: string | null = null;
  let el = getElementFromNode(node);

  while (el) {
    if (!agentId) {
      agentId =
        el.getAttribute("data-agent-id") ||
        el.getAttribute("data-agent") ||
        null;
    }
    if (!workspaceId) {
      workspaceId =
        el.getAttribute("data-workspace-id") ||
        el.getAttribute("data-workspace") ||
        null;
    }
    if (agentId && workspaceId) break;
    el = el.parentElement;
  }

  return { agentId, workspaceId };
}

function detectIdsFromLocation(
  href: string | null,
  knownAgentIds: readonly string[],
  knownWorkspaceIds: readonly string[],
): { agentId: string | null; workspaceId: string | null } {
  if (!href) return { agentId: null, workspaceId: null };

  let agentId: string | null = null;
  let workspaceId: string | null = null;

  for (const id of knownAgentIds) {
    if (id && href.includes(id)) {
      agentId = id;
      break;
    }
  }
  for (const id of knownWorkspaceIds) {
    if (id && href.includes(id)) {
      workspaceId = id;
      break;
    }
  }

  return { agentId, workspaceId };
}

function ensureRuntimeStyles(doc: MinimalDocument): void {
  if (!doc.head) return;
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = `
#${POPUP_ROOT_ID} {
  position: fixed;
  z-index: 2147483000;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  color: #f4f4f5;
  pointer-events: auto;
}
#${POPUP_ROOT_ID} * {
  box-sizing: border-box;
}
.adhd-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid #27272e;
  background: rgba(20, 20, 24, 0.94);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #d4d4d8;
  cursor: pointer;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  transition: transform 120ms ease, background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.adhd-pill:hover {
  background: #1c1c22;
  border-color: #52525b;
  color: #ffffff;
  transform: translateY(-1px);
}
.adhd-pill svg {
  width: 15px;
  height: 15px;
  display: block;
}
.adhd-card {
  width: 336px;
  max-width: calc(100vw - 24px);
  border-radius: 8px;
  border: 1px solid #27272e;
  background: rgba(20, 20, 24, 0.96);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.58);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.adhd-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.adhd-card-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: #f4f4f5;
}
.adhd-card-hint {
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: #71717a;
}
.adhd-quote {
  margin: 0;
  padding: 7px 9px;
  border-left: 2px solid #3f3f46;
  border-radius: 5px;
  background: #131317;
  color: #a1a1aa;
  font-size: 12px;
  line-height: 1.45;
  max-height: 76px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  word-break: break-word;
}
.adhd-textarea {
  width: 100%;
  min-height: 68px;
  max-height: 160px;
  resize: vertical;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #27272e;
  background: #0c0c0e;
  color: #f4f4f5;
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.45;
  outline: none;
}
.adhd-textarea:focus {
  border-color: #52525b;
}
.adhd-textarea::placeholder {
  color: #71717a;
}
.adhd-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.adhd-actions-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.adhd-btn {
  padding: 5.5px 11px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid transparent;
  transition: opacity 120ms ease, background-color 120ms ease;
}
.adhd-btn:disabled {
  opacity: 0.48;
  cursor: default;
}
.adhd-btn-ghost {
  background: transparent;
  border-color: #27272e;
  color: #a1a1aa;
}
.adhd-btn-ghost:hover {
  color: #f4f4f5;
  background: #1a1a20;
}
.adhd-btn-primary {
  background: #e4e4e7;
  color: #09090b;
  font-weight: 700;
}
.adhd-btn-primary:hover:not(:disabled) {
  background: #ffffff;
}
.adhd-error {
  font-size: 11px;
  color: #d9826c;
}
.adhd-toast {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6.5px 12px;
  border-radius: 6px;
  border: 1px solid #27272e;
  background: rgba(20, 20, 24, 0.96);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: #f4f4f5;
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
}
.adhd-toast-link {
  background: transparent;
  border: none;
  padding: 0;
  color: #e4e4e7;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  text-decoration: underline;
}
#${HIGHLIGHT_ROOT_ID} {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147482500;
}
.adhd-jump-highlight {
  position: fixed;
  border-radius: 4px;
  background: rgba(228, 228, 231, 0.22);
  outline: 1.5px solid rgba(244, 244, 245, 0.82);
  box-shadow: 0 0 16px rgba(244, 244, 245, 0.2);
  transition: opacity 420ms ease;
  pointer-events: none;
}
`;
}

/**
 * Starts the Web/Electron text-selection listener that shows an "Add to Todo" pill
 * and inline note/comment composer when the user highlights text in an AI response.
 */
export function startSelectionCaptureRuntime(client: PluginClientContext): () => void {
  const win = getWebWindow();
  if (!win || !win.document || !win.document.body) {
    return () => {};
  }
  const doc = win.document;
  ensureRuntimeStyles(doc);

  let mode: "hidden" | "pill" | "composer" | "saved" = "hidden";
  let captured: CapturedSelection | null = null;
  let selectionTimer: number | null = null;
  let savedToastTimer: number | null = null;
  let disposed = false;

  // Lightweight cache of known agent/workspace IDs for instant URL matching.
  let knownAgentIds: string[] = [];
  let knownWorkspaceIds: string[] = [];
  const knownAgentWorkspaceMap = new Map<string, string>();

  const refreshKnownIds = async () => {
    try {
      const [agentsRes, workspacesRes] = await Promise.all([
        client.paseo.agents.list().catch(() => null),
        client.paseo.workspaces.list().catch(() => null),
      ]);
      if (disposed) return;
      if (agentsRes?.entries) {
        knownAgentIds = agentsRes.entries.map((e) => e.agent.id).filter(Boolean);
        knownAgentWorkspaceMap.clear();
        for (const entry of agentsRes.entries) {
          const id = entry.agent?.id;
          const wsId = (entry.agent as { workspaceId?: string } | undefined)?.workspaceId;
          if (id && wsId) {
            knownAgentWorkspaceMap.set(id, wsId);
          }
        }
      }
      if (workspacesRes?.entries) {
        knownWorkspaceIds = workspacesRes.entries.map((w) => w.id).filter(Boolean);
      }
    } catch {
      // Non-fatal; server still resolves canonical IDs on save.
    }
  };
  void refreshKnownIds();

  const resolveCurrentWorkspaceId = async (): Promise<string | null> => {
    const href = win.location?.href ?? null;
    const urlIds = detectIdsFromLocation(href, knownAgentIds, knownWorkspaceIds);
    const fromUrlWs =
      urlIds.workspaceId ??
      (urlIds.agentId ? (knownAgentWorkspaceMap.get(urlIds.agentId) ?? null) : null);
    if (fromUrlWs) return fromUrlWs;

    const activeWs = getActiveContext().workspaceId;
    if (activeWs) return activeWs;

    await refreshKnownIds();
    const retryIds = detectIdsFromLocation(href, knownAgentIds, knownWorkspaceIds);
    return (
      retryIds.workspaceId ??
      (retryIds.agentId ? (knownAgentWorkspaceMap.get(retryIds.agentId) ?? null) : null) ??
      knownWorkspaceIds[0] ??
      null
    );
  };

  let root = doc.getElementById(POPUP_ROOT_ID);
  if (!root) {
    root = doc.createElement("div");
    root.id = POPUP_ROOT_ID;
    root.setAttribute("data-adhd-ignore", "true");
    doc.body?.appendChild(root);
  }

  const clearSavedTimer = () => {
    if (savedToastTimer !== null) {
      win.clearTimeout(savedToastTimer);
      savedToastTimer = null;
    }
  };

  const hidePopup = () => {
    clearSavedTimer();
    mode = "hidden";
    captured = null;
    if (root) {
      root.innerHTML = "";
      root.style.display = "none";
    }
  };

  const positionPopup = (rect: MinimalRect, approxWidth: number, approxHeight: number) => {
    if (!root) return;
    const margin = 12;
    const centerX = rect.left + rect.width / 2;
    const left = clamp(
      centerX - approxWidth / 2,
      margin,
      Math.max(margin, win.innerWidth - approxWidth - margin),
    );
    const preferAbove = rect.top - approxHeight - 10 >= margin;
    const top = preferAbove
      ? rect.top - approxHeight - 10
      : clamp(rect.bottom + 10, margin, Math.max(margin, win.innerHeight - approxHeight - margin));

    root.style.display = "block";
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(top)}px`;
  };

  const renderSavedToast = (workspaceId: string | null, rect: MinimalRect) => {
    if (!root) return;
    clearSavedTimer();
    mode = "saved";
    root.innerHTML = "";

    const toast = doc.createElement("div");
    toast.className = "adhd-toast";

    const label = doc.createElement("span");
    label.textContent = "Saved bookmark";
    toast.appendChild(label);

    if (workspaceId) {
      const viewBtn = doc.createElement("button");
      viewBtn.className = "adhd-toast-link";
      viewBtn.setAttribute("type", "button");
      viewBtn.textContent = "Open Tab";
      viewBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        client.openPanel("adhd-todos", { workspaceId, location: "explorer" });
        hidePopup();
      });
      toast.appendChild(viewBtn);
    }

    root.appendChild(toast);
    positionPopup(rect, workspaceId ? 204 : 134, 38);

    savedToastTimer = win.setTimeout(() => {
      if (mode === "saved") hidePopup();
    }, 2200);
  };

  const renderComposer = (selectionData: CapturedSelection) => {
    if (!root) return;
    clearSavedTimer();
    mode = "composer";
    captured = selectionData;
    root.innerHTML = "";

    const card = doc.createElement("div");
    card.className = "adhd-card";

    const header = doc.createElement("div");
    header.className = "adhd-card-header";
    const title = doc.createElement("div");
    title.className = "adhd-card-title";
    title.textContent = "Bookmarks";
    const hint = doc.createElement("div");
    hint.className = "adhd-card-hint";
    hint.textContent = "Ctrl/⌘ + Enter";
    header.appendChild(title);
    header.appendChild(hint);

    const quote = doc.createElement("blockquote");
    quote.className = "adhd-quote";
    quote.textContent = selectionData.selectedText;

    const textarea = doc.createElement("textarea");
    textarea.className = "adhd-textarea";
    textarea.placeholder = "Add a note or comment to remind yourself why to come back...";
    textarea.rows = 3;

    const errorEl = doc.createElement("div");
    errorEl.className = "adhd-error";
    errorEl.style.display = "none";

    const actions = doc.createElement("div");
    actions.className = "adhd-actions";

    const leftHint = doc.createElement("span");
    leftHint.className = "adhd-card-hint";
    leftHint.textContent = "Esc to cancel";

    const rightBtns = doc.createElement("div");
    rightBtns.className = "adhd-actions-right";

    const cancelBtn = doc.createElement("button");
    cancelBtn.className = "adhd-btn adhd-btn-ghost";
    cancelBtn.setAttribute("type", "button");
    cancelBtn.textContent = "Cancel";

    const saveBtn = doc.createElement("button");
    saveBtn.className = "adhd-btn adhd-btn-primary";
    saveBtn.setAttribute("type", "button");
    saveBtn.textContent = "Save Todo";

    rightBtns.appendChild(cancelBtn);
    rightBtns.appendChild(saveBtn);
    actions.appendChild(leftHint);
    actions.appendChild(rightBtns);

    card.appendChild(header);
    card.appendChild(quote);
    card.appendChild(textarea);
    card.appendChild(errorEl);
    card.appendChild(actions);
    root.appendChild(card);

    positionPopup(selectionData.rect, 336, 226);

    let saving = false;
    const submit = async () => {
      if (saving) return;
      saving = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      errorEl.style.display = "none";

      try {
        const note = (textarea.value ?? "").trim();
        const result = await client.rpc(createTodoRpc, {
          note,
          selectedText: selectionData.selectedText,
          prefix: selectionData.prefix,
          suffix: selectionData.suffix,
          agentId: selectionData.agentId,
          workspaceId: selectionData.workspaceId,
          hostId: selectionData.hostId,
          pageUrl: selectionData.pageUrl,
        });

        try {
          win.getSelection()?.removeAllRanges();
        } catch {
          // Ignore selection clear error.
        }
        renderSavedToast(result.item.anchor.workspaceId, selectionData.rect);
      } catch (err) {
        saving = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        saveBtn.textContent = "Save Todo";
        errorEl.textContent =
          err instanceof Error ? err.message : "Failed to save todo. Is the daemon running?";
        errorEl.style.display = "block";
      }
    };

    cancelBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      hidePopup();
    });

    saveBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void submit();
    });

    textarea.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        hidePopup();
        return;
      }
      if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
        ev.preventDefault();
        ev.stopPropagation();
        void submit();
      }
    });

    win.requestAnimationFrame(() => {
      textarea.focus();
    });
  };

  const renderPill = (selectionData: CapturedSelection) => {
    if (!root) return;
    clearSavedTimer();
    mode = "pill";
    captured = selectionData;
    root.innerHTML = "";

    const pill = doc.createElement("button");
    pill.className = "adhd-pill";
    pill.setAttribute("type", "button");
    pill.setAttribute("aria-label", "Bookmark selection");
    pill.setAttribute("title", "Bookmark");
    pill.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';

    // Prevent clearing selection on mousedown before we open the composer.
    pill.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });

    pill.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const snapshot = captured;
      if (snapshot) {
        renderComposer(snapshot);
      }
    });

    root.appendChild(pill);
    positionPopup(selectionData.rect, 34, 34);
  };

  const evaluateSelection = () => {
    if (disposed || mode === "composer") return;

    const sel = win.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (mode === "pill") hidePopup();
      return;
    }

    const rawText = sel.toString();
    const trimmed = rawText.trim();
    if (trimmed.length < 2 || trimmed.length > 4000) {
      if (mode === "pill") hidePopup();
      return;
    }

    const range = sel.getRangeAt(0);
    const startEl = getElementFromNode(range.startContainer);
    const endEl = getElementFromNode(range.endContainer);
    if (isIgnoredElement(startEl) || isIgnoredElement(endEl)) {
      if (mode === "pill") hidePopup();
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      if (mode === "pill") hidePopup();
      return;
    }

    const { prefix, suffix } = extractSelectionContextAroundRange(range);
    const domIds = detectDomIdsFromAncestors(range.commonAncestorContainer);
    const href = win.location?.href ?? null;
    const urlIds = detectIdsFromLocation(href, knownAgentIds, knownWorkspaceIds);
    const activeCtx = getActiveContext();

    // Refresh IDs in the background so future selections stay accurate.
    if (knownAgentIds.length === 0) {
      void refreshKnownIds();
    }

    renderPill({
      selectedText: trimmed,
      prefix,
      suffix,
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
      agentId: domIds.agentId ?? urlIds.agentId ?? null,
      workspaceId: domIds.workspaceId ?? urlIds.workspaceId ?? activeCtx.workspaceId ?? null,
      hostId: activeCtx.hostId ?? null,
      pageUrl: href,
    });
  };

  const scheduleEvaluate = () => {
    if (selectionTimer !== null) {
      win.clearTimeout(selectionTimer);
    }
    selectionTimer = win.setTimeout(() => {
      selectionTimer = null;
      evaluateSelection();
    }, 90);
  };

  const onMouseDown = (ev: MinimalEvent) => {
    if (mode === "hidden") return;
    if (root && ev.target && root.contains(ev.target)) return;
    hidePopup();
  };

  const onKeyDown = (ev: MinimalEvent) => {
    if (ev.key === "Escape" && mode !== "hidden") {
      hidePopup();
      return;
    }

    // Ctrl+Shift+L (Cmd+Shift+L on macOS) opens the ADHD Todo tab in the Explorer sidebar.
    if (
      (ev.ctrlKey || ev.metaKey) &&
      ev.shiftKey &&
      !ev.altKey &&
      (ev.code === "KeyL" || ev.key?.toLowerCase() === "l")
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      void resolveCurrentWorkspaceId().then((workspaceId) => {
        if (!workspaceId || disposed) return;
        client.openPanel("adhd-todos", { workspaceId, location: "explorer" });
      });
    }
  };

  const onMouseUp = () => {
    scheduleEvaluate();
  };

  const onKeyUp = (ev: MinimalEvent) => {
    if (ev.shiftKey) {
      scheduleEvaluate();
    }
  };

  const onSelectionChange = () => {
    if (mode === "composer") return;
    const sel = win.getSelection();
    if (!sel || sel.isCollapsed) {
      if (mode === "pill") hidePopup();
    }
  };

  doc.addEventListener("mousedown", onMouseDown, true);
  doc.addEventListener("mouseup", onMouseUp, true);
  doc.addEventListener("keyup", onKeyUp, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("selectionchange", onSelectionChange);

  return () => {
    disposed = true;
    if (selectionTimer !== null) win.clearTimeout(selectionTimer);
    clearSavedTimer();
    doc.removeEventListener("mousedown", onMouseDown, true);
    doc.removeEventListener("mouseup", onMouseUp, true);
    doc.removeEventListener("keyup", onKeyUp, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("selectionchange", onSelectionChange);
    root?.remove();
    doc.getElementById(HIGHLIGHT_ROOT_ID)?.remove();
  };
}

// ============================================================================
// Jump-back & text range highlight engine
// ============================================================================

interface TextSegment {
  node: MinimalNode;
  normStart: number;
  normEnd: number;
  rawOffsets: number[];
}

function buildNormalizedDomIndex(doc: MinimalDocument): {
  text: string;
  segments: TextSegment[];
} {
  const segments: TextSegment[] = [];
  const parts: string[] = [];
  let cursor = 0;

  if (!doc.body) return { text: "", segments };

  const walker = doc.createTreeWalker(doc.body, SHOW_TEXT);
  let node = walker.nextNode();
  let prevEndedWithSpace = true;

  while (node) {
    const raw = node.nodeValue ?? "";
    const parent = node.parentElement;

    if (
      raw.trim().length > 0 &&
      parent &&
      parent.tagName !== "SCRIPT" &&
      parent.tagName !== "STYLE" &&
      !isIgnoredElement(parent)
    ) {
      const rect = parent.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        // Insert a separator space between distinct elements if needed.
        if (!prevEndedWithSpace && !/^\s/.test(raw)) {
          parts.push(" ");
          cursor += 1;
          prevEndedWithSpace = true;
        }

        const normStart = cursor;
        const rawOffsets: number[] = [];
        let segStr = "";

        for (let i = 0; i < raw.length; i += 1) {
          const ch = raw[i];
          const isWs = /\s/.test(ch);
          if (isWs) {
            if (!prevEndedWithSpace) {
              segStr += " ";
              rawOffsets.push(i);
              cursor += 1;
              prevEndedWithSpace = true;
            }
          } else {
            segStr += ch;
            rawOffsets.push(i);
            cursor += 1;
            prevEndedWithSpace = false;
          }
        }

        if (segStr.length > 0) {
          parts.push(segStr);
          segments.push({
            node,
            normStart,
            normEnd: cursor,
            rawOffsets,
          });
        }
      }
    }

    node = walker.nextNode();
  }

  return { text: parts.join(""), segments };
}

function mapNormalizedPosToDom(
  segments: readonly TextSegment[],
  pos: number,
  isEnd: boolean,
): { node: MinimalNode; offset: number } | null {
  for (const seg of segments) {
    if (isEnd) {
      if (pos > seg.normStart && pos <= seg.normEnd) {
        const idx = pos - seg.normStart - 1;
        const rawOffset = (seg.rawOffsets[idx] ?? 0) + 1;
        const maxLen = (seg.node.nodeValue ?? "").length;
        return { node: seg.node, offset: Math.min(rawOffset, maxLen) };
      }
    } else if (pos >= seg.normStart && pos < seg.normEnd) {
      const idx = pos - seg.normStart;
      const rawOffset = seg.rawOffsets[idx] ?? 0;
      return { node: seg.node, offset: rawOffset };
    }
  }
  return null;
}

function scoreContextMatch(
  haystackLower: string,
  matchStart: number,
  matchLen: number,
  prefixLower: string,
  suffixLower: string,
): number {
  let score = 0;
  if (prefixLower.length >= 4) {
    const before = haystackLower.slice(Math.max(0, matchStart - prefixLower.length - 12), matchStart);
    if (before.includes(prefixLower)) {
      score += prefixLower.length * 2;
    } else {
      const tail = prefixLower.slice(-16);
      if (before.includes(tail)) score += tail.length;
    }
  }
  if (suffixLower.length >= 4) {
    const after = haystackLower.slice(
      matchStart + matchLen,
      matchStart + matchLen + suffixLower.length + 12,
    );
    if (after.includes(suffixLower)) {
      score += suffixLower.length * 2;
    } else {
      const head = suffixLower.slice(0, 16);
      if (after.includes(head)) score += head.length;
    }
  }
  return score;
}

function findMatchingRangeInDom(doc: MinimalDocument, anchor: TodoAnchor): MinimalRange | null {
  const fullNeedle = normalizeWhitespace(anchor.selectedText);
  if (fullNeedle.length < 2) return null;

  const { text, segments } = buildNormalizedDomIndex(doc);
  if (!text) return null;

  const haystackLower = text.toLowerCase();
  const prefixLower = normalizeWhitespace(anchor.prefix).toLowerCase();
  const suffixLower = normalizeWhitespace(anchor.suffix).toLowerCase();

  // Build candidate search needles (full text first, then shorter anchors if markdown splits text).
  const needles: string[] = [fullNeedle];
  if (fullNeedle.length > 90) {
    needles.push(fullNeedle.slice(0, 90));
  }
  const lines = anchor.selectedText
    .split(/\r?\n/)
    .map((line) => normalizeWhitespace(line))
    .filter((line) => line.length >= 12)
    .sort((a, b) => b.length - a.length);
  if (lines[0] && !needles.includes(lines[0])) {
    needles.push(lines[0]);
  }

  for (const needle of needles) {
    const needleLower = needle.toLowerCase();
    const matches: number[] = [];
    let searchFrom = 0;
    while (searchFrom < haystackLower.length) {
      const idx = haystackLower.indexOf(needleLower, searchFrom);
      if (idx === -1) break;
      matches.push(idx);
      searchFrom = idx + Math.max(1, needleLower.length);
      if (matches.length >= 25) break;
    }

    if (matches.length === 0) continue;

    let bestIndex = matches[0];
    let bestScore = -1;
    for (const idx of matches) {
      const score = scoreContextMatch(
        haystackLower,
        idx,
        needleLower.length,
        prefixLower,
        suffixLower,
      );
      if (score > bestScore) {
        bestScore = score;
        bestIndex = idx;
      }
    }

    const startPos = mapNormalizedPosToDom(segments, bestIndex, false);
    const endPos = mapNormalizedPosToDom(segments, bestIndex + needleLower.length, true);
    if (startPos && endPos) {
      const range = doc.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);
      return range;
    }
  }

  return null;
}

let activeJumpCleanup: (() => void) | null = null;

function flashHighlightRange(win: MinimalWindow, doc: MinimalDocument, range: MinimalRange): () => void {
  ensureRuntimeStyles(doc);
  doc.getElementById(HIGHLIGHT_ROOT_ID)?.remove();

  const overlay = doc.createElement("div");
  overlay.id = HIGHLIGHT_ROOT_ID;
  overlay.setAttribute("data-adhd-ignore", "true");
  doc.body?.appendChild(overlay);

  let disposed = false;
  const boxes: MinimalElement[] = [];

  const paintRects = () => {
    if (disposed) return;
    overlay.innerHTML = "";
    boxes.length = 0;
    const rects = range.getClientRects();
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i];
      if (r.width <= 0 || r.height <= 0) continue;
      const box = doc.createElement("div");
      box.className = "adhd-jump-highlight";
      box.style.left = `${Math.round(r.left - 2)}px`;
      box.style.top = `${Math.round(r.top - 2)}px`;
      box.style.width = `${Math.round(r.width + 4)}px`;
      box.style.height = `${Math.round(r.height + 4)}px`;
      overlay.appendChild(box);
      boxes.push(box);
    }
  };

  paintRects();
  const settleTimer1 = win.setTimeout(paintRects, 220);
  const settleTimer2 = win.setTimeout(paintRects, 480);

  const onReposition = () => paintRects();
  win.addEventListener("scroll", onReposition, true);
  win.addEventListener("resize", onReposition);

  const fadeTimer = win.setTimeout(() => {
    for (const box of boxes) {
      box.style.opacity = "0";
    }
  }, 3100);

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    win.clearTimeout(settleTimer1);
    win.clearTimeout(settleTimer2);
    win.clearTimeout(fadeTimer);
    win.clearTimeout(removeTimer);
    win.removeEventListener("scroll", onReposition, true);
    win.removeEventListener("resize", onReposition);
    overlay.remove();
  };

  const removeTimer = win.setTimeout(cleanup, 3600);
  return cleanup;
}

export type JumpResult = "found" | "not_found" | "unsupported";

/**
 * Attempts to locate the saved text reference in the rendered chat transcript,
 * smoothly scroll it into view, and flash-highlight the exact range without mutating React DOM.
 */
export function jumpToDomReference(anchor: TodoAnchor, timeoutMs = 4500): Promise<JumpResult> {
  const win = getWebWindow();
  if (!win || !win.document || !win.document.body) {
    return Promise.resolve("unsupported");
  }
  const doc = win.document;

  if (!anchor.selectedText.trim()) {
    return Promise.resolve("not_found");
  }

  if (activeJumpCleanup) {
    activeJumpCleanup();
    activeJumpCleanup = null;
  }

  return new Promise<JumpResult>((resolve) => {
    let settled = false;
    let observer: MinimalMutationObserver | null = null;
    let pollInterval: number | null = null;
    let deadlineTimer: number | null = null;

    const finish = (result: JumpResult) => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      if (pollInterval !== null) win.clearInterval(pollInterval);
      if (deadlineTimer !== null) win.clearTimeout(deadlineTimer);
      resolve(result);
    };

    const tryMatch = (): boolean => {
      if (settled) return true;
      const range = findMatchingRangeInDom(doc, anchor);
      if (!range) return false;

      const targetEl = getElementFromNode(range.startContainer);
      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      activeJumpCleanup = flashHighlightRange(win, doc, range);
      finish("found");
      return true;
    };

    // Give navigation a brief tick to mount the target agent before first scan,
    // while still feeling instantaneous when already on the right agent.
    const initialTimer = win.setTimeout(() => {
      if (tryMatch()) return;

      if (win.MutationObserver && doc.body) {
        observer = new win.MutationObserver(() => {
          tryMatch();
        });
        observer.observe(doc.body, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      }

      pollInterval = win.setInterval(() => {
        tryMatch();
      }, 240);
    }, 120);

    deadlineTimer = win.setTimeout(() => {
      win.clearTimeout(initialTimer);
      finish("not_found");
    }, timeoutMs);
  });
}
