import type {
  PluginButtonContentProps,
  PluginButtonIconProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { AgentProgressState } from "../shared/progress";
import { ADHD_PALETTE as UI } from "./palette";
import {
  formatProgressDuration,
  formatProgressEta,
  formatProgressWallClock,
  getProgressMap,
  subscribeProgressMap,
  useAgentProgress,
} from "./progress-store";

const MONO_FONT =
  Platform.OS === "web" ? '"JetBrains Mono", "Fira Code", ui-monospace, monospace' : "monospace";

function truncateLabel(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function buildCompactPillLabel(state: AgentProgressState, now: number): string {
  const elapsed = formatProgressDuration(now - state.startedAtMs);

  if (state.activity === "executing") {
    const parts: string[] = ["EXEC"];
    if (state.pct !== null) {
      parts.push(`${Math.round(state.pct)}%`);
    }
    const shortName = state.label || state.activeToolSummary || state.activeToolName;
    if (shortName) {
      parts.push(truncateLabel(shortName, 20));
    }
    if (state.etaTargetMs !== null) {
      const eta = formatProgressEta(state.etaTargetMs - now);
      parts.push(eta.text);
    } else {
      parts.push(elapsed);
    }
    return parts.join(" · ");
  }

  if (state.activity === "generating") {
    return `TOKENS · ${elapsed}`;
  }

  return `THINK · ${elapsed}`;
}

function ProgressPillIcon(props: PluginButtonIconProps) {
  const agentId = props.context === "agent" ? props.agentId : "";
  const state = useAgentProgress(agentId);
  const now = Date.now();

  if (!state) {
    return <Icon name="Activity" size={props.size} color={UI.muted} />;
  }

  if (state.activity === "executing") {
    const overdue = state.etaTargetMs !== null && now > state.etaTargetMs;
    return <Icon name="Terminal" size={props.size} color={overdue ? UI.peak : UI.warn} />;
  }

  if (state.activity === "generating") {
    return <Icon name="Sparkles" size={props.size} color={UI.accent} />;
  }

  return <Icon name="Brain" size={props.size} color={UI.secondary} />;
}

function ProgressDetailPopover(props: PluginButtonContentProps) {
  const agentId = props.context === "agent" ? props.agentId : "";
  const state = useAgentProgress(agentId);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!state || state.activity === "idle") {
    return (
      <View
        testID="adhd-todo-panel"
        style={{
          width: props.layout.compact ? undefined : 320,
          backgroundColor: UI.canvas,
          padding: 13,
          gap: 6,
        }}
      >
        <Text style={{ fontSize: 12, fontFamily: MONO_FONT, color: UI.muted }}>
          No active task right now.
        </Text>
      </View>
    );
  }

  const isExec = state.activity === "executing";
  const isGen = state.activity === "generating";
  const elapsed = formatProgressDuration(now - state.startedAtMs);
  const etaInfo = isExec && state.etaTargetMs !== null ? formatProgressEta(state.etaTargetMs - now) : null;
  const accentColor = isExec ? (etaInfo?.overdue ? UI.peak : UI.warn) : isGen ? UI.accent : UI.secondary;
  const modeLabel = isExec ? "EXEC" : isGen ? "TOKENS" : "THINK";

  const title =
    state.label ||
    (isExec
      ? state.activeToolName || "Running code"
      : isGen
        ? "Streaming tokens"
        : "Reasoning");
  const detail = state.detail || (isExec ? state.activeToolSummary : null);
  const estClock =
    isExec && state.etaTargetMs !== null && !etaInfo?.overdue
      ? `est. ${formatProgressWallClock(state.etaTargetMs)}`
      : etaInfo?.overdue
        ? etaInfo.text
        : null;

  return (
    <View
      testID="adhd-todo-panel"
      style={{
        width: props.layout.compact ? undefined : 340,
        backgroundColor: UI.canvas,
        padding: 12,
        gap: 9,
      }}
    >
      {/* Top row: Mode + Step + Close */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              backgroundColor: accentColor,
            }}
          />
          <Text
            style={{
              fontSize: 11,
              fontWeight: "700",
              fontFamily: MONO_FONT,
              color: accentColor,
              letterSpacing: 0.5,
            }}
          >
            {modeLabel}
            {state.step && state.totalSteps ? ` · STEP ${state.step}/${state.totalSteps}` : ""}
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close progress details"
          onPress={props.close}
          style={{ padding: 3, borderRadius: 4 }}
        >
          <Icon name="X" size={13} color={UI.muted} />
        </Pressable>
      </View>

      {/* Task Title & Optional Detail */}
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 13, fontWeight: "700", color: UI.fg, lineHeight: 18 }}>
          {title}
        </Text>
        {detail ? (
          <Text style={{ fontSize: 12, color: UI.secondary, lineHeight: 17 }}>{detail}</Text>
        ) : null}
      </View>

      {/* Determinate Progress Bar when pct is reported */}
      {state.pct !== null ? (
        <View style={{ gap: 4 }}>
          <View
            style={{
              height: 5,
              borderRadius: 3,
              backgroundColor: UI.track,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                width: `${Math.max(2, Math.round(state.pct))}%`,
                height: "100%",
                borderRadius: 3,
                backgroundColor: accentColor,
              }}
            />
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: UI.fg, fontWeight: "700" }}>
              {Math.round(state.pct)}%
            </Text>
            {etaInfo ? (
              <Text
                style={{
                  fontSize: 10.5,
                  fontFamily: MONO_FONT,
                  color: etaInfo.overdue ? UI.peak : UI.secondary,
                }}
              >
                {etaInfo.text}
                {estClock && !etaInfo.overdue ? ` (${estClock})` : ""}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Footer Metadata */}
      <View
        style={{
          paddingTop: 7,
          borderTopWidth: 1,
          borderTopColor: UI.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: UI.muted }}>
          elapsed {elapsed}
        </Text>
        <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: UI.muted }}>
          {state.activeToolName ?? (isExec ? "long task" : isGen ? "streaming" : "thinking")}
        </Text>
      </View>
    </View>
  );
}

/**
 * Position 2 (Default): Native Paseo Composer Pill (`client.addComposerPill`).
 * Renders cleanly inside the composer toolbar with zero DOM overlays and works across Desktop, Web, and Mobile.
 */
export function startProgressComposerPillManager(client: PluginClientContext): () => void {
  const registrations = new Map<string, PluginButtonRegistration>();
  const resolvedWorkspaces = new Map<string, string>();
  let disposed = false;

  const resolveWorkspaceForAgent = async (agentId: string): Promise<string | null> => {
    const cached = resolvedWorkspaces.get(agentId);
    if (cached) return cached;
    try {
      const res = await client.paseo.agents.list();
      for (const entry of res.entries) {
        const id = entry.agent?.id;
        const wsId = (entry.agent as { workspaceId?: string } | undefined)?.workspaceId;
        if (id && wsId) {
          resolvedWorkspaces.set(id, wsId);
        }
      }
      return resolvedWorkspaces.get(agentId) ?? null;
    } catch {
      return null;
    }
  };

  const sync = () => {
    if (disposed) return;
    const map = getProgressMap();
    const now = Date.now();
    const activeIds = new Set<string>();

    for (const [agentId, state] of map) {
      if (state.activity === "idle") continue;
      activeIds.add(agentId);

      const label = buildCompactPillLabel(state, now);
      const existing = registrations.get(agentId);
      if (existing) {
        existing.update({
          title: state.label ?? label,
          label,
          visible: true,
        });
        continue;
      }

      const workspaceId = state.workspaceId ?? resolvedWorkspaces.get(agentId) ?? null;
      if (!workspaceId) {
        void resolveWorkspaceForAgent(agentId).then((ws) => {
          if (ws && !disposed) sync();
        });
        continue;
      }

      const reg = client.addComposerPill({
        id: "adhd-progress",
        workspaceId,
        agentId,
        button: {
          title: state.label ?? label,
          label,
          icon: ProgressPillIcon,
          visible: true,
          behavior: {
            kind: "popover",
            Content: ProgressDetailPopover,
          },
        },
      });
      registrations.set(agentId, reg);
    }

    for (const [agentId, reg] of registrations) {
      if (!activeIds.has(agentId)) {
        reg.remove();
        registrations.delete(agentId);
      }
    }
  };

  const unsub = subscribeProgressMap(sync);
  const timer = setInterval(() => {
    if (registrations.size > 0) sync();
  }, 1000);

  sync();

  return () => {
    disposed = true;
    clearInterval(timer);
    unsub();
    for (const reg of registrations.values()) {
      reg.remove();
    }
    registrations.clear();
  };
}
