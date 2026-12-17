import { Platform } from "react-native";
import type { AgentProgressState } from "../shared/progress";
import {
  formatProgressDuration,
  formatProgressEta,
  formatProgressWallClock,
  getProgressMap,
  subscribeProgressMap,
} from "./progress-store";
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
  display: string;
  right: string;
  bottom: string;
}

interface MinimalEvent {
  target: MinimalNode | null;
  preventDefault(): void;
  stopPropagation(): void;
}

interface MinimalNode {
  nodeType: number;
  textContent: string | null;
}

interface MinimalElement extends MinimalNode {
  id: string;
  className: string;
  innerHTML: string;
  style: MinimalStyle;
  setAttribute(name: string, value: string): void;
  appendChild(child: MinimalElement): MinimalElement;
  contains(node: MinimalNode | null): boolean;
  remove(): void;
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
  location?: { href: string };
  document?: MinimalDocument;
  setInterval(cb: () => void, ms: number): number;
  clearInterval(id: number): void;
  requestAnimationFrame(cb: () => void): number;
  cancelAnimationFrame(id: number): void;
  addEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
  removeEventListener(type: string, listener: (event: MinimalEvent) => void, opts?: unknown): void;
}

const STYLE_ID = "paseo-adhd-progress-styles";
const ROOT_ID = "paseo-adhd-progress-root";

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

function buildRingSvg(pct: number | null, color: string): string {
  const r = 6;
  const circ = 2 * Math.PI * r;
  if (pct === null) {
    return `<svg class="adhd-prog-ring adhd-prog-spin" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="${r}" fill="none" stroke="#1f1f26" stroke-width="2.2" />
      <circle cx="8" cy="8" r="${r}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="${(circ * 0.34).toFixed(2)} ${circ.toFixed(2)}" />
    </svg>`;
  }
  const clamped = Math.max(0, Math.min(100, pct));
  const dash = ((clamped / 100) * circ).toFixed(2);
  return `<svg class="adhd-prog-ring" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="${r}" fill="none" stroke="#1f1f26" stroke-width="2.2" />
    <circle cx="8" cy="8" r="${r}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round"
      stroke-dasharray="${dash} ${circ.toFixed(2)}" transform="rotate(-90 8 8)" />
  </svg>`;
}

function buildWaveSvg(): string {
  return `<span class="adhd-prog-wave" aria-hidden="true">
    <span class="adhd-prog-bar adhd-prog-b1"></span>
    <span class="adhd-prog-bar adhd-prog-b2"></span>
    <span class="adhd-prog-bar adhd-prog-b3"></span>
  </span>`;
}

function ensureProgressStyles(doc: MinimalDocument): void {
  if (!doc.head) return;
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = `
@keyframes adhdProgSpin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes adhdProgWave {
  0%, 100% { transform: scaleY(0.35); opacity: 0.55; }
  50% { transform: scaleY(1); opacity: 1; }
}
@keyframes adhdProgPulse {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
#${ROOT_ID} {
  position: fixed;
  z-index: 2147482400;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  pointer-events: auto;
}
#${ROOT_ID} * {
  box-sizing: border-box;
}
.adhd-prog-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  max-width: min(480px, calc(100vw - 40px));
  padding: 0 12px 0 9px;
  border-radius: 999px;
  border: 1px solid #24242c;
  background: rgba(19, 19, 23, 0.94);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #f4f4f5;
  cursor: pointer;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
  transition: border-color 120ms ease, background-color 120ms ease;
}
.adhd-prog-pill:hover {
  background: #19191f;
  border-color: #3f3f46;
}
.adhd-prog-left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.adhd-prog-ring {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  display: block;
}
.adhd-prog-spin {
  animation: adhdProgSpin 1.15s linear infinite;
}
.adhd-prog-wave {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
  width: 12px;
  justify-content: center;
  flex-shrink: 0;
}
.adhd-prog-bar {
  width: 2px;
  height: 11px;
  border-radius: 1px;
  background: #e4e4e7;
  transform-origin: bottom;
  animation: adhdProgWave 0.95s ease-in-out infinite;
}
.adhd-prog-b1 { animation-delay: 0ms; }
.adhd-prog-b2 { animation-delay: 180ms; }
.adhd-prog-b3 { animation-delay: 360ms; }
.adhd-prog-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #a1a1aa;
  flex-shrink: 0;
  animation: adhdProgPulse 1.2s ease-in-out infinite;
}
.adhd-prog-mode {
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  flex-shrink: 0;
}
.adhd-prog-mode-exec { color: #d4b886; }
.adhd-prog-mode-over { color: #d9826c; }
.adhd-prog-mode-gen { color: #e4e4e7; }
.adhd-prog-mode-think { color: #a1a1aa; }
.adhd-prog-pct {
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 700;
  color: #f4f4f5;
  flex-shrink: 0;
}
.adhd-prog-step {
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  color: #71717a;
  flex-shrink: 0;
}
.adhd-prog-label {
  font-size: 11.5px;
  font-weight: 600;
  color: #a1a1aa;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 180px;
}
.adhd-prog-div {
  width: 1px;
  height: 14px;
  background: #24242c;
  flex-shrink: 0;
}
.adhd-prog-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  flex-shrink: 0;
}
.adhd-prog-elapsed {
  color: #71717a;
}
.adhd-prog-sep {
  color: #3f3f46;
}
.adhd-prog-eta {
  color: #f4f4f5;
  font-weight: 600;
}
.adhd-prog-eta-over {
  color: #d9826c;
  font-weight: 700;
}
.adhd-prog-pop {
  position: absolute;
  right: 0;
  bottom: 38px;
  width: min(360px, calc(100vw - 32px));
  border-radius: 8px;
  border: 1px solid #24242c;
  background: rgba(12, 12, 14, 0.97);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.62);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.adhd-prog-pop-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.adhd-prog-pop-title {
  font-size: 12.5px;
  font-weight: 700;
  color: #f4f4f5;
  line-height: 1.35;
}
.adhd-prog-pop-detail {
  font-size: 11.5px;
  color: #a1a1aa;
  line-height: 1.45;
  word-break: break-word;
}
.adhd-prog-pop-track {
  width: 100%;
  height: 4px;
  border-radius: 2px;
  background: #1f1f26;
  overflow: hidden;
}
.adhd-prog-pop-fill {
  height: 100%;
  border-radius: 2px;
  transition: width 260ms ease;
}
.adhd-prog-pop-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-family: "JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: #71717a;
}
`;
}

function findComposerAndDiffRect(
  win: MinimalWindow,
  doc: MinimalDocument,
): { composer: MinimalRect; diffPill: MinimalRect | null } | null {
  const candidates = doc.querySelectorAll('textarea, [contenteditable="true"]');
  let bestComposer: MinimalRect | null = null;
  let bestScore = -1;

  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    const r = el.getBoundingClientRect();
    if (r.width < 220 || r.height < 18 || r.bottom < win.innerHeight * 0.45) continue;
    const score = r.width + r.bottom;
    if (score > bestScore) {
      bestScore = score;
      bestComposer = r;
    }
  }

  if (!bestComposer) return null;

  // Locate Paseo's diff pill (e.g. "+352.7k -135.7k") above the composer to share its exact baseline.
  let diffPill: MinimalRect | null = null;
  const bandTop = bestComposer.top - 64;
  const bandBottom = bestComposer.top + 4;
  const buttons = doc.querySelectorAll('button, [role="button"]');
  for (let i = 0; i < buttons.length; i += 1) {
    const btn = buttons[i];
    const r = btn.getBoundingClientRect();
    if (r.height < 18 || r.height > 40 || r.width < 48 || r.width > 240) continue;
    if (r.top < bandTop || r.bottom > bandBottom) continue;
    if (r.left < bestComposer.left - 32 || r.left > bestComposer.left + 280) continue;
    const txt = (btn.textContent ?? "").trim();
    if (/^[+-]\d/.test(txt) || (txt.includes("+") && txt.includes("-"))) {
      diffPill = r;
      break;
    }
  }

  return { composer: bestComposer, diffPill };
}

/**
 * Position 1: Right-aligned Split-Pill Status Capsule anchored cleanly opposite Paseo's diff pill
 * along the right edge of the composer (zero overlap with the text box or scroll jitter).
 */
export function startProgressCapsuleRuntime(): () => void {
  const win = getWebWindow();
  if (!win || !win.document || !win.document.body) {
    return () => {};
  }
  const doc = win.document;
  ensureProgressStyles(doc);

  let disposed = false;
  let expanded = false;
  let rafId: number | null = null;

  let root = doc.getElementById(ROOT_ID);
  if (!root) {
    root = doc.createElement("div");
    root.id = ROOT_ID;
    root.setAttribute("data-adhd-ignore", "true");
    root.style.display = "none";
    doc.body?.appendChild(root);
  }

  const pickActiveState = (): AgentProgressState | null => {
    const map = getProgressMap();
    if (map.size === 0) return null;
    const href = win.location?.href ?? "";

    if (href) {
      for (const [agentId, st] of map) {
        if (href.includes(agentId)) return st;
      }
    }

    const activeWs = getActiveContext().workspaceId;
    const inWorkspace: AgentProgressState[] = [];
    for (const st of map.values()) {
      if (
        (activeWs && st.workspaceId === activeWs) ||
        (st.workspaceId && href.includes(st.workspaceId))
      ) {
        inWorkspace.push(st);
      }
    }
    if (inWorkspace.length > 0) {
      inWorkspace.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      return inWorkspace[0];
    }

    if (map.size === 1) {
      return Array.from(map.values())[0] ?? null;
    }
    return null;
  };

  const render = () => {
    if (disposed || !root) return;
    const active = pickActiveState();
    if (!active || active.activity === "idle") {
      expanded = false;
      root.style.display = "none";
      root.innerHTML = "";
      return;
    }

    const anchor = findComposerAndDiffRect(win, doc);
    if (!anchor) {
      root.style.display = "none";
      return;
    }

    const now = Date.now();
    const elapsedText = formatProgressDuration(now - active.startedAtMs);
    const isExec = active.activity === "executing";
    const isGen = active.activity === "generating";

    let etaInfo: { text: string; overdue: boolean } | null = null;
    if (active.etaTargetMs !== null && isExec) {
      etaInfo = formatProgressEta(active.etaTargetMs - now);
    }

    const ringColor = etaInfo?.overdue ? "#d9826c" : "#d4b886";
    const modeClass = isExec
      ? etaInfo?.overdue
        ? "adhd-prog-mode adhd-prog-mode-over"
        : "adhd-prog-mode adhd-prog-mode-exec"
      : isGen
        ? "adhd-prog-mode adhd-prog-mode-gen"
        : "adhd-prog-mode adhd-prog-mode-think";

    const modeText = isExec ? "EXEC" : isGen ? "TOKENS" : "THINK";

    const displayLabel = isExec
      ? active.label ||
        active.activeToolSummary ||
        active.activeToolName ||
        (active.backgroundWorkCount > 0 ? "Background job" : "Running code")
      : isGen
        ? "Streaming"
        : "Reasoning";

    const iconHtml = isExec
      ? buildRingSvg(active.pct, ringColor)
      : isGen
        ? buildWaveSvg()
        : '<span class="adhd-prog-dot" aria-hidden="true"></span>';

    const pctHtml =
      isExec && active.pct !== null
        ? `<span class="adhd-prog-pct">${Math.round(active.pct)}%</span>`
        : "";

    const stepHtml =
      isExec && active.step !== null && active.totalSteps !== null
        ? `<span class="adhd-prog-step">${active.step}/${active.totalSteps}</span>`
        : "";

    const etaHtml = etaInfo
      ? `<span class="adhd-prog-sep">·</span><span class="${
          etaInfo.overdue ? "adhd-prog-eta-over" : "adhd-prog-eta"
        }">${escapeHtml(etaInfo.text)}</span>`
      : "";

    // Right-aligned cleanly opposite Paseo's diff pill, well clear of the composer top border.
    const { composer, diffPill } = anchor;
    const right = Math.max(16, Math.round(win.innerWidth - composer.right));
    let bottom = Math.max(24, Math.round(win.innerHeight - composer.top + 18));

    if (diffPill) {
      const diffCenterY = (diffPill.top + diffPill.bottom) / 2;
      bottom = Math.max(24, Math.round(win.innerHeight - (diffCenterY + 15)));
    }

    root.style.display = "block";
    root.style.right = `${right}px`;
    root.style.bottom = `${bottom}px`;

    let popHtml = "";
    if (expanded) {
      const popTitle =
        active.label ||
        (isExec
          ? active.activeToolName || "Running task"
          : isGen
            ? "Generating response"
            : "Thinking");
      const popDetail =
        active.detail || (isExec && active.activeToolSummary ? active.activeToolSummary : "");
      const barPct = active.pct ?? (isExec ? 100 : 0);
      const estClock =
        active.etaTargetMs !== null && !etaInfo?.overdue
          ? `est. ${formatProgressWallClock(active.etaTargetMs)}`
          : etaInfo?.overdue
            ? etaInfo.text
            : "";

      popHtml = `<div class="adhd-prog-pop">
        <div class="adhd-prog-pop-top">
          <span class="${modeClass}">${modeText}${
            active.step && active.totalSteps ? ` · STEP ${active.step}/${active.totalSteps}` : ""
          }</span>
          <span class="adhd-prog-elapsed">${escapeHtml(elapsedText)}${
            estClock ? ` · ${escapeHtml(estClock)}` : ""
          }</span>
        </div>
        <div class="adhd-prog-pop-title">${escapeHtml(popTitle)}</div>
        ${popDetail ? `<div class="adhd-prog-pop-detail">${escapeHtml(popDetail)}</div>` : ""}
        ${
          active.pct !== null
            ? `<div class="adhd-prog-pop-track"><div class="adhd-prog-pop-fill" style="width:${Math.round(
                barPct,
              )}%;background:${ringColor};"></div></div>`
            : ""
        }
        <div class="adhd-prog-pop-meta">
          <span>${active.pct !== null ? `${Math.round(active.pct)}% complete` : isExec ? "Running command" : "Active turn"}</span>
          <span>${active.activeToolName ? escapeHtml(active.activeToolName) : "ADHD"}</span>
        </div>
      </div>`;
    }

    root.innerHTML = `${popHtml}<button type="button" class="adhd-prog-pill" aria-label="Task progress">
      <span class="adhd-prog-left">
        ${iconHtml}
        <span class="${modeClass}">${modeText}</span>
        ${pctHtml}
        ${stepHtml}
        <span class="adhd-prog-label">${escapeHtml(displayLabel)}</span>
      </span>
      <span class="adhd-prog-div"></span>
      <span class="adhd-prog-right">
        <span class="adhd-prog-elapsed">${escapeHtml(elapsedText)}</span>
        ${etaHtml}
      </span>
    </button>`;

    const pillBtn = root.querySelectorAll(".adhd-prog-pill")[0];
    if (pillBtn) {
      pillBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        expanded = !expanded;
        render();
      });
    }
  };

  const scheduleRender = () => {
    if (disposed || rafId !== null) return;
    rafId = win.requestAnimationFrame(() => {
      rafId = null;
      render();
    });
  };

  const unsub = subscribeProgressMap(scheduleRender);

  const tickTimer = win.setInterval(() => {
    if (getProgressMap().size > 0) {
      render();
    }
  }, 1000);

  const onOutsideClick = (ev: MinimalEvent) => {
    if (!expanded || !root) return;
    if (ev.target && root.contains(ev.target)) return;
    expanded = false;
    render();
  };

  const onReposition = () => {
    if (getProgressMap().size > 0) scheduleRender();
  };

  doc.addEventListener("mousedown", onOutsideClick, true);
  win.addEventListener("resize", onReposition);
  win.addEventListener("popstate", onReposition);

  scheduleRender();

  return () => {
    disposed = true;
    win.clearInterval(tickTimer);
    if (rafId !== null) win.cancelAnimationFrame(rafId);
    unsub();
    doc.removeEventListener("mousedown", onOutsideClick, true);
    win.removeEventListener("resize", onReposition);
    win.removeEventListener("popstate", onReposition);
    root?.remove();
  };
}
