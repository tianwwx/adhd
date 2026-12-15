import type { PaseoApi } from "@getpaseo/client";
import type { TodoAnchor } from "../shared/todos";

function normalizeForSearch(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function extractTimelineText(entry: unknown): string {
  if (!entry || typeof entry !== "object") return "";
  const record = entry as Record<string, unknown>;
  const item = (record.item && typeof record.item === "object"
    ? record.item
    : record) as Record<string, unknown>;
  const chunks: string[] = [];

  if (typeof item.text === "string") chunks.push(item.text);
  if (typeof item.content === "string") chunks.push(item.content);
  if (typeof item.markdown === "string") chunks.push(item.markdown);
  if (typeof item.message === "string") chunks.push(item.message);
  if (Array.isArray(item.parts)) {
    for (const part of item.parts) {
      if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
        chunks.push((part as { text: string }).text);
      }
    }
  }
  return chunks.join("\n");
}

function getAgentWorkspaceId(agent: unknown): string | null {
  if (!agent || typeof agent !== "object") return null;
  const record = agent as Record<string, unknown>;
  if (typeof record.workspaceId === "string" && record.workspaceId) return record.workspaceId;
  return null;
}

function getAgentTitle(agent: unknown): string | null {
  if (!agent || typeof agent !== "object") return null;
  const record = agent as Record<string, unknown>;
  if (typeof record.title === "string" && record.title.trim()) return record.title.trim();
  if (typeof record.provider === "string" && record.provider.trim()) return record.provider.trim();
  return null;
}

function getAgentActivityScore(agent: unknown): number {
  if (!agent || typeof agent !== "object") return 0;
  const record = agent as Record<string, unknown>;
  const raw =
    (typeof record.lastActivityAt === "string" && record.lastActivityAt) ||
    (typeof record.updatedAt === "string" && record.updatedAt) ||
    (typeof record.createdAt === "string" && record.createdAt) ||
    "";
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

function isBackgroundAgent(agent: unknown): boolean {
  if (!agent || typeof agent !== "object") return false;
  return Boolean((agent as { background?: unknown }).background);
}

/**
 * Enriches a TodoAnchor with canonical agent title, workspaceId, and workspaceName from the Paseo daemon.
 * If the client could not extract agentId from the DOM/URL, falls back to checking recent agents' timelines
 * for the selected text snippet so jump-back still lands on the exact conversation.
 */
export async function enrichAnchorFromPaseo(
  paseo: PaseoApi,
  raw: TodoAnchor,
): Promise<TodoAnchor> {
  const anchor: TodoAnchor = { ...raw };

  try {
    const [agentsResult, workspacesResult] = await Promise.all([
      paseo.agents.list().catch(() => null),
      paseo.workspaces.list().catch(() => null),
    ]);

    const agentEntries = agentsResult?.entries ?? [];
    const workspaceEntries = workspacesResult?.entries ?? [];

    const agentById = new Map<string, (typeof agentEntries)[number]["agent"]>();
    for (const entry of agentEntries) {
      if (entry.agent?.id) {
        agentById.set(entry.agent.id, entry.agent);
      }
    }

    const workspaceById = new Map<string, (typeof workspaceEntries)[number]>();
    for (const ws of workspaceEntries) {
      if (ws?.id) {
        workspaceById.set(ws.id, ws);
      }
    }

    // 1. Check pageUrl for any known agent or workspace id if missing.
    if (anchor.pageUrl) {
      if (!anchor.agentId) {
        for (const id of agentById.keys()) {
          if (anchor.pageUrl.includes(id)) {
            anchor.agentId = id;
            break;
          }
        }
      }
      if (!anchor.workspaceId) {
        for (const id of workspaceById.keys()) {
          if (anchor.pageUrl.includes(id)) {
            anchor.workspaceId = id;
            break;
          }
        }
      }
    }

    // 2. If agentId is still unknown and we have selectedText, search recent candidate agents' timelines.
    const needle = normalizeForSearch(anchor.selectedText).slice(0, 140);
    if (!anchor.agentId && needle.length >= 6 && agentEntries.length > 0) {
      const candidates = agentEntries
        .map((e) => e.agent)
        .filter((a) => Boolean(a?.id) && !isBackgroundAgent(a))
        .sort((a, b) => {
          const aInWs = anchor.workspaceId && getAgentWorkspaceId(a) === anchor.workspaceId ? 1 : 0;
          const bInWs = anchor.workspaceId && getAgentWorkspaceId(b) === anchor.workspaceId ? 1 : 0;
          if (aInWs !== bInWs) return bInWs - aInWs;
          return getAgentActivityScore(b) - getAgentActivityScore(a);
        })
        .slice(0, 6);

      for (const candidate of candidates) {
        try {
          const page = await paseo.agents.ref(candidate.id).timeline.refetch({
            direction: "tail",
            limit: 25,
          });
          const entries = (page as { entries?: unknown[] }).entries ?? [];
          const matched = entries.some((entry) => {
            const text = normalizeForSearch(extractTimelineText(entry));
            return text.length > 0 && text.includes(needle);
          });
          if (matched) {
            anchor.agentId = candidate.id;
            break;
          }
        } catch {
          // Skip unreachable or closed agent timelines.
        }
      }
    }

    // 3. Fill canonical metadata from resolved agent & workspace.
    if (anchor.agentId) {
      const matchedAgent = agentById.get(anchor.agentId);
      if (matchedAgent) {
        anchor.agentTitle = getAgentTitle(matchedAgent) ?? anchor.agentTitle;
        const wsId = getAgentWorkspaceId(matchedAgent);
        if (wsId) {
          anchor.workspaceId = wsId;
        }
      }
    }

    if (anchor.workspaceId) {
      const matchedWorkspace = workspaceById.get(anchor.workspaceId);
      if (matchedWorkspace) {
        const displayName =
          (typeof matchedWorkspace.title === "string" && matchedWorkspace.title.trim()) ||
          (typeof matchedWorkspace.name === "string" && matchedWorkspace.name.trim()) ||
          null;
        if (displayName) {
          anchor.workspaceName = displayName;
        }
      }
    }
  } catch {
    // Keep client-supplied anchor fields if enrichment fails.
  }

  return anchor;
}
