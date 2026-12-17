import type { PaseoApi } from "@getpaseo/client";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import type { ToolCallTimelineItem } from "@getpaseo/protocol/agent-types";
import { z } from "zod";
import type { AgentProgressState, ProgressActivity } from "../shared/progress";

const PROGRESS_SYSTEM_PROMPT = [
  "Progress reporting (ADHD plugin):",
  "- Whenever you start or poll a long-running command, build, test suite, benchmark, replay, or background job expected to take more than ~15 seconds, call `adhd_report_progress` with a concise `label`, estimated `pct` (0-100), and `eta_seconds`.",
  "- Update `adhd_report_progress` periodically as milestones complete or your ETA estimate improves, and call it with `done: true` when the long-running task finishes.",
].join("\n");

const reportProgressInputSchema = z.object({
  label: z.string().min(1).max(80).describe("Short task name shown in the status capsule (e.g. 'm3-replay bm03')."),
  pct: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Estimated completion percentage from 0 to 100."),
  eta_seconds: z
    .number()
    .min(0)
    .optional()
    .describe("Estimated seconds remaining from now until completion."),
  step: z.number().int().positive().optional().describe("Current step number (1-indexed)."),
  total_steps: z.number().int().positive().optional().describe("Total number of steps."),
  detail: z
    .string()
    .max(240)
    .optional()
    .describe("Optional one-line detail shown when the user expands the status capsule."),
  done: z
    .boolean()
    .optional()
    .describe("Set true when the long-running task completes to clear the progress bar."),
});

interface RunningToolInfo {
  callId: string;
  name: string;
  summary: string | null;
}

interface InternalAgentEntry {
  state: AgentProgressState;
  runningTools: Map<string, RunningToolInfo>;
  hasExplicitTask: boolean;
  unsubscribeTimeline: (() => void) | null;
}

function summarizeToolDetail(item: ToolCallTimelineItem): string | null {
  const detail = item.detail as Record<string, unknown> | undefined;
  if (!detail) return null;

  const candidate =
    (typeof detail.command === "string" && detail.command) ||
    (typeof detail.summary === "string" && detail.summary) ||
    (typeof detail.path === "string" && detail.path) ||
    (typeof detail.description === "string" && detail.description) ||
    (typeof detail.label === "string" && detail.label) ||
    null;

  if (!candidate) return null;
  const compact = candidate.replace(/\s+/g, " ").trim();
  if (!compact) return null;
  return compact.length > 44 ? `${compact.slice(0, 41)}…` : compact;
}

function formatToolName(raw: string): string {
  return raw
    .replace(/^mcp__[^_]+__/, "")
    .replace(/_/g, " ")
    .trim();
}

export class AgentProgressTracker {
  private readonly entries = new Map<string, InternalAgentEntry>();
  private readonly listeners = new Set<(states: AgentProgressState[]) => void>();
  private latestPaseo: PaseoApi | null = null;
  private cleanups: (() => void)[] = [];
  private enabled = true;

  setEnabled(next: boolean): void {
    if (this.enabled === next) return;
    this.enabled = next;
    if (!next) {
      for (const entry of this.entries.values()) {
        entry.unsubscribeTimeline?.();
      }
      this.entries.clear();
      this.notify();
    } else if (this.latestPaseo) {
      void this.syncRunningAgents(this.latestPaseo);
    }
  }

  register(server: PluginServerContext): void {
    const progressTool = defineAgentTool({
      name: "adhd_report_progress",
      title: "Report Task Progress",
      description:
        "Update the live ADHD progress capsule in Paseo with a concise task label, estimated percentage (0-100), optional step count, and estimated seconds remaining (ETA) for long-running code or jobs.",
      input: reportProgressInputSchema,
      execute: (input, ctx) => {
        this.latestPaseo = ctx.paseo;
        const now = Date.now();
        const entry = this.ensureEntry(ctx.agent.id, ctx.agent.workspaceId, now);

        if (input.done) {
          entry.hasExplicitTask = false;
          entry.state = {
            ...entry.state,
            label: null,
            detail: null,
            pct: null,
            etaTargetMs: null,
            step: null,
            totalSteps: null,
            updatedAtMs: now,
            activity: entry.runningTools.size > 0 ? "executing" : "thinking",
          };
          this.notify();
          return { text: "Cleared task progress." };
        }

        const pct =
          input.pct !== undefined
            ? Math.max(0, Math.min(100, Math.round(input.pct)))
            : input.step && input.total_steps
              ? Math.max(0, Math.min(100, Math.round((input.step / input.total_steps) * 100)))
              : entry.state.pct;

        const etaTargetMs =
          input.eta_seconds !== undefined
            ? now + Math.round(input.eta_seconds * 1000)
            : entry.state.etaTargetMs;

        entry.hasExplicitTask = true;
        entry.state = {
          ...entry.state,
          activity: "executing",
          updatedAtMs: now,
          label: input.label.trim(),
          detail: input.detail !== undefined ? input.detail.trim() || null : entry.state.detail,
          pct,
          etaTargetMs,
          step: input.step ?? entry.state.step,
          totalSteps: input.total_steps ?? entry.state.totalSteps,
        };
        this.attachTimelineWatcher(ctx.paseo, ctx.agent.id, entry);
        this.notify();

        const pctText = pct !== null ? ` (${pct}%)` : "";
        return { text: `Updated progress: ${input.label.trim()}${pctText}` };
      },
    });

    // Inject progress tool + concise instruction into every interactive agent session.
    this.cleanups.push(
      server.addHook("agent.open.before", async ({ request }, ctx) => {
        this.latestPaseo = ctx.paseo;
        if (!this.enabled || request.background || request.purpose === "history") {
          return;
        }
        const alreadyHasTool = request.tools.some((t) => t.name === progressTool.name);
        return {
          ...request,
          tools: alreadyHasTool ? request.tools : [...request.tools, progressTool],
          appendSystemPrompt: [...(request.appendSystemPrompt ?? []), PROGRESS_SYSTEM_PROMPT],
        };
      }),
    );

    // Track turn lifecycle for all interactive agents automatically.
    this.cleanups.push(
      server.addHook("agent.turn.before", async (payload, ctx) => {
        this.latestPaseo = ctx.paseo;
        if (!this.enabled || payload.agent.background) return;
        const now = Date.now();
        const entry = this.ensureEntry(payload.agent.id, payload.agent.workspaceId, now);
        entry.state = {
          ...entry.state,
          workspaceId: payload.agent.workspaceId ?? entry.state.workspaceId,
          activity: entry.hasExplicitTask || entry.runningTools.size > 0 ? "executing" : "thinking",
          startedAtMs: now,
          updatedAtMs: now,
        };
        this.attachTimelineWatcher(ctx.paseo, payload.agent.id, entry);
        this.notify();
      }),
    );

    this.cleanups.push(
      server.addHook("agent.turn.after", async (payload) => {
        this.clearAgent(payload.agent.id);
      }),
    );

    this.cleanups.push(
      server.addHook("agent.close.after", async (payload) => {
        this.clearAgent(payload.agent.id);
      }),
    );

    this.cleanups.push(
      server.addHook("agent.archive.after", async (payload) => {
        this.clearAgent(payload.agent.id);
      }),
    );
  }

  /**
   * Syncs any agents that were already running before the plugin loaded/reloaded.
   */
  async syncRunningAgents(paseo: PaseoApi): Promise<void> {
    this.latestPaseo = paseo;
    if (!this.enabled) return;
    try {
      const res = await paseo.agents.list();
      const now = Date.now();
      const stillRunningIds = new Set<string>();

      for (const row of res.entries) {
        const agent = row.agent;
        if (!agent || agent.background) continue;
        const bgCount = agent.backgroundWork?.count ?? 0;
        const isRunning = agent.status === "running" || bgCount > 0;
        if (!isRunning) continue;

        stillRunningIds.add(agent.id);
        const existing = this.entries.get(agent.id);
        const startedAtMs = this.resolveStartedAtMs(agent, existing?.state.startedAtMs ?? now);
        const entry = this.ensureEntry(agent.id, agent.workspaceId ?? null, startedAtMs);
        entry.state = {
          ...entry.state,
          workspaceId: agent.workspaceId ?? entry.state.workspaceId,
          backgroundWorkCount: bgCount,
          activity:
            entry.hasExplicitTask || entry.runningTools.size > 0 || bgCount > 0
              ? "executing"
              : entry.state.activity === "idle"
                ? "thinking"
                : entry.state.activity,
          updatedAtMs: now,
        };
        this.attachTimelineWatcher(paseo, agent.id, entry);
      }

      // Drop stale entries for agents that are no longer running.
      for (const [agentId] of this.entries) {
        if (!stillRunningIds.has(agentId)) {
          this.clearAgent(agentId);
        }
      }

      this.notify();
    } catch {
      // Non-fatal; hooks still keep state fresh.
    }
  }

  private resolveStartedAtMs(agent: unknown, fallbackMs: number): number {
    if (!agent || typeof agent !== "object") return fallbackMs;
    const rec = agent as Record<string, unknown>;
    const activeTurn = rec.activeTurn as Record<string, unknown> | null | undefined;
    const raw =
      (typeof activeTurn?.startedAt === "string" && activeTurn.startedAt) ||
      (typeof rec.lastUserMessageAt === "string" && rec.lastUserMessageAt) ||
      (typeof rec.lastActivityAt === "string" && rec.lastActivityAt) ||
      "";
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMs;
  }

  private ensureEntry(
    agentId: string,
    workspaceId: string | null,
    startedAtMs: number,
  ): InternalAgentEntry {
    const existing = this.entries.get(agentId);
    if (existing) {
      if (workspaceId && !existing.state.workspaceId) {
        existing.state = { ...existing.state, workspaceId };
      }
      return existing;
    }

    const created: InternalAgentEntry = {
      state: {
        agentId,
        workspaceId,
        activity: "thinking",
        startedAtMs,
        updatedAtMs: startedAtMs,
        label: null,
        detail: null,
        pct: null,
        etaTargetMs: null,
        step: null,
        totalSteps: null,
        activeToolName: null,
        activeToolSummary: null,
        backgroundWorkCount: 0,
      },
      runningTools: new Map(),
      hasExplicitTask: false,
      unsubscribeTimeline: null,
    };
    this.entries.set(agentId, created);
    return created;
  }

  private attachTimelineWatcher(
    paseo: PaseoApi,
    agentId: string,
    entry: InternalAgentEntry,
  ): void {
    if (entry.unsubscribeTimeline) return;
    try {
      const sub = paseo.agents.ref(agentId).timeline.subscribe((payload) => {
        const current = this.entries.get(agentId);
        if (!current) return;
        const ev = payload.event;
        const now = Date.now();

        if (ev.type === "turn_started") {
          current.state = {
            ...current.state,
            startedAtMs: now,
            updatedAtMs: now,
            activity: current.hasExplicitTask ? "executing" : "thinking",
          };
          this.notify();
          return;
        }

        if (ev.type === "turn_completed" || ev.type === "turn_failed" || ev.type === "turn_canceled") {
          this.clearAgent(agentId);
          return;
        }

        if (ev.type === "timeline") {
          const item = ev.item;
          if (item.type === "tool_call") {
            // Ignore our own progress-reporting tool so it doesn't flash as an active command.
            if (item.name === "adhd_report_progress" || item.name.endsWith("adhd_report_progress")) {
              return;
            }
            if (item.status === "running") {
              current.runningTools.set(item.callId, {
                callId: item.callId,
                name: formatToolName(item.name),
                summary: summarizeToolDetail(item),
              });
              const latestTool = Array.from(current.runningTools.values()).at(-1);
              current.state = {
                ...current.state,
                activity: "executing",
                updatedAtMs: now,
                activeToolName: latestTool?.name ?? null,
                activeToolSummary: latestTool?.summary ?? null,
              };
              this.notify();
            } else {
              current.runningTools.delete(item.callId);
              const remaining = Array.from(current.runningTools.values()).at(-1) ?? null;
              const nextActivity: ProgressActivity =
                remaining || current.hasExplicitTask ? "executing" : "thinking";
              current.state = {
                ...current.state,
                activity: nextActivity,
                updatedAtMs: now,
                activeToolName: remaining?.name ?? null,
                activeToolSummary: remaining?.summary ?? null,
              };
              this.notify();
            }
            return;
          }

          if (item.type === "assistant_message") {
            // Live text streaming — clearly mark as generating tokens unless a tool is actively executing.
            const nextActivity: ProgressActivity =
              current.runningTools.size > 0 ? "executing" : "generating";
            if (current.state.activity !== nextActivity) {
              current.state = {
                ...current.state,
                activity: nextActivity,
                updatedAtMs: now,
              };
              this.notify();
            }
            return;
          }

          if (item.type === "reasoning") {
            const nextActivity: ProgressActivity =
              current.runningTools.size > 0 || current.hasExplicitTask
                ? "executing"
                : "thinking";
            if (current.state.activity !== nextActivity) {
              current.state = {
                ...current.state,
                activity: nextActivity,
                updatedAtMs: now,
              };
              this.notify();
            }
          }
        }
      });

      entry.unsubscribeTimeline = () => {
        try {
          sub();
        } catch {
          // Ignore close errors.
        }
      };
    } catch {
      // Non-fatal if timeline subscription cannot be established.
    }
  }

  private clearAgent(agentId: string): void {
    const entry = this.entries.get(agentId);
    if (!entry) return;
    entry.unsubscribeTimeline?.();
    entry.unsubscribeTimeline = null;
    this.entries.delete(agentId);
    this.notify();
  }

  private notify(): void {
    const snapshot = this.list();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore individual listener errors.
      }
    }
  }

  list(): AgentProgressState[] {
    return Array.from(this.entries.values()).map((e) => e.state);
  }

  subscribe(listener: (states: AgentProgressState[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    for (const cleanup of this.cleanups) {
      try {
        cleanup();
      } catch {
        // Ignore cleanup errors.
      }
    }
    this.cleanups = [];
    for (const entry of this.entries.values()) {
      entry.unsubscribeTimeline?.();
    }
    this.entries.clear();
    this.listeners.clear();
    this.latestPaseo = null;
  }
}
