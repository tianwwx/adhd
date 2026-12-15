import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PaseoAgentHandle, PaseoApi } from "@getpaseo/client";
import type { PluginSubscriptionContext } from "@getpaseo/plugin/server";
import type { AgentPermissionRequest, AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import type { BtwMode, BtwStreamEvent } from "../shared/btw";

const MAX_CONTEXT_CHARS = 24000;
const MAX_SINGLE_MESSAGE_CHARS = 3200;
const MIN_TEXT_MESSAGES_DESIRED = 6;
const MAX_TIMELINE_PAGES = 3;

const CONTEXT_SYSTEM_PROMPT = [
  "You are answering a quick, read-only /btw side question for the developer while another agent is working on their main task.",
  "Rules:",
  "- Answer directly in plain text right now using the <conversation_context> provided below.",
  "- Do NOT create plans, do NOT write artifacts, do NOT modify files, and do NOT run shell commands.",
  "- Do NOT call tools unless the answer is missing from <conversation_context> and a quick read-only lookup is strictly required.",
  "- Keep your response direct, accurate, and scannable (short paragraphs, inline code, or tight bullets).",
  "- If the provided conversation context doesn't mention the answer, say so briefly and directly in your text reply.",
].join("\n");

function buildPureSystemPrompt(): string {
  const now = new Date();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const localFormatted = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(now);

  return [
    "You are answering a quick, standalone general question with zero project or chat context.",
    `Current time: ${localFormatted} (ISO: ${now.toISOString()}, Timezone: ${tz}).`,
    "Rules:",
    "- Answer directly in plain text right now, accurately and concisely.",
    "- Do NOT inspect local files, do NOT create plans or artifacts, do NOT edit files, and do NOT run shell commands.",
    "- If web search is available and needed for live facts (holidays, live prices, recent news), you may use read-only web search.",
    "- Keep your answer tight and scannable.",
  ].join("\n");
}

async function ensureNeutralCwd(): Promise<string> {
  const paseoHome = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
  const neutralDir = path.join(paseoHome, "plugin-data", "adhd", "pure-cwd");
  await mkdir(neutralDir, { recursive: true });
  return neutralDir;
}

function isReadOnlyWebSearchPermission(request: AgentPermissionRequest): boolean {
  const name = (request.name || "").toLowerCase();
  const title = (request.title || "").toLowerCase();
  return (
    /web[_ -]?search|search[_ -]?web|google_search|brave_search|perplexity/.test(name) ||
    /web search/.test(title)
  );
}

function isReadOnlyLocalInspectionPermission(request: AgentPermissionRequest): boolean {
  if (request.kind === "plan" || request.kind === "mode") return false;
  const name = (request.name || "").toLowerCase();
  return /^(read[_ -]?file|view[_ -]?file|grep|grep[_ -]?search|glob|find[_ -]?by[_ -]?name|list[_ -]?dir|ls|search)$/.test(
    name,
  );
}

function truncate(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  return `${value.slice(0, maxLen - 14).trimEnd()}\n…[truncated]`;
}

function summarizeTimelineItem(item: AgentTimelineItem): {
  text: string;
  isConversationText: boolean;
} | null {
  switch (item.type) {
    case "user_message": {
      const text = item.text.trim();
      if (!text) return null;
      return {
        text: `User: ${truncate(text, MAX_SINGLE_MESSAGE_CHARS)}`,
        isConversationText: true,
      };
    }
    case "assistant_message": {
      const text = item.text.trim();
      if (!text) return null;
      return {
        text: `Assistant: ${truncate(text, MAX_SINGLE_MESSAGE_CHARS)}`,
        isConversationText: true,
      };
    }
    case "tool_call": {
      const record = item as Record<string, unknown>;
      const name = typeof record.name === "string" ? record.name : "tool";
      const detail = record.detail as Record<string, unknown> | undefined;
      const summary =
        (typeof detail?.summary === "string" && detail.summary) ||
        (typeof detail?.path === "string" && detail.path) ||
        (typeof detail?.command === "string" && detail.command) ||
        "";
      return {
        text: summary ? `[Tool: ${name} — ${truncate(summary, 140)}]` : `[Tool: ${name}]`,
        isConversationText: false,
      };
    }
    default:
      return null;
  }
}

function buildContextSnapshot(entries: readonly { item: AgentTimelineItem }[]): string {
  const formatted: { text: string; isConversationText: boolean }[] = [];
  for (const entry of entries) {
    const summary = summarizeTimelineItem(entry.item);
    if (summary) formatted.push(summary);
  }

  // Prefer conversation text messages; keep tool calls only when they don't crowd out real dialogue.
  const textOnly = formatted.filter((f) => f.isConversationText);
  const source = textOnly.length >= 2 ? formatted : formatted;

  // Deduplicate consecutive tool summaries if there are many tool calls between messages.
  const compacted: string[] = [];
  let consecutiveTools = 0;
  for (const entry of source) {
    if (entry.isConversationText) {
      consecutiveTools = 0;
      compacted.push(entry.text);
    } else {
      consecutiveTools += 1;
      if (consecutiveTools <= 2) {
        compacted.push(entry.text);
      }
    }
  }

  const kept: string[] = [];
  let total = 0;
  for (let i = compacted.length - 1; i >= 0; i -= 1) {
    const chunk = compacted[i];
    if (total + chunk.length + 2 > MAX_CONTEXT_CHARS && kept.length > 0) {
      break;
    }
    kept.push(chunk);
    total += chunk.length + 2;
  }

  kept.reverse();
  return kept.join("\n\n");
}

function buildContextPrompt(input: {
  question: string;
  contextSnapshot: string;
  selectedText?: string;
  agentTitle?: string | null;
}): string {
  const sections: string[] = [];

  if (input.contextSnapshot) {
    const heading = input.agentTitle
      ? `Recent conversation context from "${input.agentTitle}":`
      : "Recent conversation context from the active agent:";
    sections.push(
      `<conversation_context>\n${heading}\n\n${input.contextSnapshot}\n</conversation_context>`,
    );
  }

  if (input.selectedText?.trim()) {
    sections.push(`<highlighted_excerpt>\n${input.selectedText.trim()}\n</highlighted_excerpt>`);
  }

  sections.push(`<side_question>\n${input.question.trim()}\n</side_question>`);
  sections.push(
    "Reply directly with a concise plain-text answer. Do not write a plan or modify files.",
  );

  return sections.join("\n\n");
}

/**
 * Only pick an explicit ask/chat/read-only mode — NEVER "plan", because providers like
 * Antigravity and Claude Code treat "plan" mode as a multi-step planning workflow that
 * pauses for plan approval instead of returning a direct answer.
 */
async function resolveAskOnlyModeId(
  paseo: PaseoApi,
  baseProvider: string,
  cwd: string,
): Promise<string | undefined> {
  try {
    const res = await paseo.providers.listModes(baseProvider, { cwd });
    const modes = (res as { modes?: readonly { id: string; label?: string }[] }).modes ?? [];
    const preferred = modes.find(
      (m) =>
        /^(ask|chat|read[_-]?only)$/i.test(m.id) ||
        /^(ask|read[- ]?only)$/i.test(m.label ?? ""),
    );
    return preferred?.id;
  } catch {
    return undefined;
  }
}

function buildProviderSpec(
  provider: string,
  model: string | null,
): {
  providerSpec: string;
  baseProvider: string;
  modelLabel: string;
} {
  if (provider.includes("/")) {
    const [base, ...rest] = provider.split("/");
    const parsedModel = rest.join("/");
    return {
      providerSpec: provider,
      baseProvider: base,
      modelLabel: parsedModel || provider,
    };
  }
  if (model && model.trim()) {
    const cleanModel = model.trim();
    const providerSpec = cleanModel.includes("/") ? cleanModel : `${provider}/${cleanModel}`;
    return {
      providerSpec,
      baseProvider: provider,
      modelLabel: cleanModel,
    };
  }
  return {
    providerSpec: provider,
    baseProvider: provider,
    modelLabel: provider,
  };
}

async function fetchRichRecentEntries(
  paseo: PaseoApi,
  agentId: string,
  signal: AbortSignal,
) {
  const firstPage = await paseo.agents.ref(agentId).timeline.refetch({
    direction: "tail",
    limit: 120,
    wholeTurns: true,
  });

  const collected = [...(firstPage.entries ?? [])];
  const countTextMessages = (entries: readonly { item: AgentTimelineItem }[]) =>
    entries.filter(
      (e) => e.item.type === "user_message" || e.item.type === "assistant_message",
    ).length;

  let cursor = firstPage.startCursor;
  let hasOlder = firstPage.hasOlder;
  let pageCount = 1;

  while (
    !signal.aborted &&
    hasOlder &&
    cursor &&
    pageCount < MAX_TIMELINE_PAGES &&
    countTextMessages(collected) < MIN_TEXT_MESSAGES_DESIRED
  ) {
    try {
      const older = await paseo.agents.ref(agentId).timeline.refetch({
        direction: "before",
        cursor,
        limit: 120,
        wholeTurns: true,
      });
      if (!older.entries || older.entries.length === 0) break;
      collected.unshift(...older.entries);
      cursor = older.startCursor;
      hasOlder = older.hasOlder;
      pageCount += 1;
    } catch {
      break;
    }
  }

  return {
    agent: firstPage.agent,
    entries: collected,
  };
}

export async function handleBtwAsk(
  input: {
    question: string;
    mode: BtwMode;
    agentId: string;
    workspaceId?: string | null;
    selectedText?: string;
  },
  context: PluginSubscriptionContext<BtwStreamEvent>,
): Promise<void> {
  const { paseo, signal } = context;
  const isPure = input.mode === "pure";

  const pushSafe = async (event: BtwStreamEvent) => {
    if (signal.aborted) return;
    try {
      await context.push(event);
    } catch {
      // Client disconnected.
    }
  };

  let helper: PaseoAgentHandle | null = null;
  let unsubscribeTimeline: (() => void) | null = null;

  const cleanupHelper = async () => {
    try {
      unsubscribeTimeline?.();
    } catch {
      // Ignore cleanup errors.
    }
    unsubscribeTimeline = null;
    if (helper) {
      const target = helper;
      helper = null;
      await target.archive().catch(() => {});
    }
  };

  try {
    let sourceProvider = "";
    let sourceModel: string | null = null;
    let sourceCwd = "";
    let sourceTitle: string | null = null;
    let contextSnapshot = "";

    if (isPure) {
      const agentsRes = await paseo.agents.list().catch(() => null);
      const found = agentsRes?.entries.find((e) => e.agent.id === input.agentId)?.agent;
      if (found) {
        sourceProvider = found.provider;
        sourceModel = found.model;
      } else if (agentsRes?.entries[0]?.agent) {
        sourceProvider = agentsRes.entries[0].agent.provider;
        sourceModel = agentsRes.entries[0].agent.model;
      }
      sourceCwd = await ensureNeutralCwd();
    } else {
      await pushSafe({
        type: "status",
        phase: "reading_context",
        modelLabel: null,
      });

      const timelineData = await fetchRichRecentEntries(paseo, input.agentId, signal);
      if (signal.aborted) return;

      sourceProvider = timelineData.agent?.provider ?? "";
      sourceModel = timelineData.agent?.model ?? null;
      sourceCwd = timelineData.agent?.cwd ?? "";
      sourceTitle = (timelineData.agent as { title?: string | null } | null)?.title ?? null;

      if (!sourceProvider || !sourceCwd) {
        const agentsRes = await paseo.agents.list().catch(() => null);
        const found = agentsRes?.entries.find((e) => e.agent.id === input.agentId)?.agent;
        if (found) {
          sourceProvider = sourceProvider || found.provider;
          sourceModel = sourceModel ?? found.model;
          sourceCwd = sourceCwd || found.cwd;
          sourceTitle = sourceTitle ?? found.title;
        }
      }

      contextSnapshot = buildContextSnapshot(timelineData.entries);
    }

    if (signal.aborted) return;

    if (!sourceProvider || !sourceCwd) {
      await pushSafe({
        type: "error",
        message: "Could not resolve an active provider to answer this question.",
      });
      return;
    }

    const { providerSpec, baseProvider, modelLabel } = buildProviderSpec(
      sourceProvider,
      sourceModel,
    );

    const prompt = isPure
      ? input.question.trim()
      : buildContextPrompt({
          question: input.question,
          contextSnapshot,
          selectedText: input.selectedText,
          agentTitle: sourceTitle,
        });

    await pushSafe({
      type: "status",
      phase: "starting",
      modelLabel,
    });

    const askModeId = await resolveAskOnlyModeId(paseo, baseProvider, sourceCwd);
    if (signal.aborted) return;

    // Do NOT set autoArchive: true — we archive explicitly in finally after reading final text.
    helper = await paseo.agents.create({
      background: true,
      cwd: sourceCwd,
      title: `${isPure ? "ask" : "btw"}: ${input.question.trim().slice(0, 48)}`,
      config: {
        provider: providerSpec,
        ...(askModeId ? { modeId: askModeId } : {}),
        systemPrompt: isPure ? buildPureSystemPrompt() : CONTEXT_SYSTEM_PROMPT,
      },
    });

    if (signal.aborted) {
      await cleanupHelper();
      return;
    }

    await pushSafe({
      type: "status",
      phase: "thinking",
      modelLabel,
    });

    let accumulated = "";
    let currentMsgId: string | undefined;
    let currentMsgBuffer = "";
    let finished = false;

    await new Promise<void>((resolve) => {
      const settle = () => {
        if (finished) return;
        finished = true;
        resolve();
      };

      const onAbort = () => {
        settle();
      };
      if (signal.aborted) {
        settle();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });

      const sub = helper!.timeline.subscribe((payload) => {
        if (finished || signal.aborted) return;
        const ev = payload.event;

        if (ev.type === "permission_requested") {
          const allow = isPure
            ? isReadOnlyWebSearchPermission(ev.request)
            : isReadOnlyLocalInspectionPermission(ev.request);
          void helper
            ?.respondToPermission({
              requestId: ev.request.id,
              response: allow
                ? { behavior: "allow" }
                : {
                    behavior: "deny",
                    interrupt: false,
                    message:
                      "This is a read-only side question. Please answer directly in text without modifying files or running commands.",
                  },
            })
            .catch(() => {});
          return;
        }

        if (ev.type === "timeline" && ev.item.type === "assistant_message") {
          const chunk = ev.item.text;
          if (!chunk) return;
          const msgId = ev.item.messageId;

          if (msgId && msgId === currentMsgId) {
            if (chunk.startsWith(currentMsgBuffer)) {
              const delta = chunk.slice(currentMsgBuffer.length);
              currentMsgBuffer = chunk;
              accumulated += delta;
            } else {
              currentMsgBuffer += chunk;
              accumulated += chunk;
            }
          } else if (msgId && currentMsgId && msgId !== currentMsgId) {
            currentMsgId = msgId;
            currentMsgBuffer = chunk;
            accumulated = accumulated ? `${accumulated}\n\n${chunk}` : chunk;
          } else {
            currentMsgId = msgId ?? currentMsgId;
            currentMsgBuffer += chunk;
            accumulated += chunk;
          }

          void pushSafe({
            type: "text",
            text: accumulated,
            modelLabel,
          });
          return;
        }

        if (ev.type === "turn_completed") {
          void (async () => {
            let finalText = accumulated.trim();
            try {
              const tail = await helper?.timeline.refetch({ direction: "tail", limit: 15 });
              const assistantParts = (tail?.entries ?? [])
                .filter((e) => e.item.type === "assistant_message")
                .map((e) => (e.item.type === "assistant_message" ? e.item.text.trim() : ""))
                .filter(Boolean);
              if (assistantParts.length > 0) {
                const canonical = assistantParts.join("\n\n");
                if (canonical.length >= finalText.length) {
                  finalText = canonical;
                }
              }
            } catch {
              // Keep streamed accumulated text.
            }

            if (finalText) {
              await pushSafe({
                type: "done",
                text: finalText,
                modelLabel,
              });
            } else {
              await pushSafe({
                type: "error",
                message:
                  "The model finished without returning text (it may have tried to run a blocked action). Try re-asking or switching mode.",
              });
            }
            signal.removeEventListener("abort", onAbort);
            settle();
          })();
          return;
        }

        if (ev.type === "turn_failed") {
          void pushSafe({
            type: "error",
            message: ev.error || "Side question failed.",
          }).finally(() => {
            signal.removeEventListener("abort", onAbort);
            settle();
          });
          return;
        }

        if (ev.type === "turn_canceled") {
          void pushSafe({
            type: "error",
            message: ev.reason || "Side question was canceled.",
          }).finally(() => {
            signal.removeEventListener("abort", onAbort);
            settle();
          });
        }
      });

      unsubscribeTimeline = () => sub();

      void sub.ready
        .then(() => {
          if (finished || signal.aborted) return;
          return helper?.send(prompt);
        })
        .catch((err) => {
          if (finished || signal.aborted) return;
          void pushSafe({
            type: "error",
            message: err instanceof Error ? err.message : "Failed to send side question.",
          }).finally(() => {
            signal.removeEventListener("abort", onAbort);
            settle();
          });
        });
    });
  } catch (err) {
    await pushSafe({
      type: "error",
      message: err instanceof Error ? err.message : "Failed to run side question.",
    });
  } finally {
    await cleanupHelper();
  }
}
