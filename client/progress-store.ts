import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import {
  type AgentProgressState,
  listProgressRpc,
  subscribeProgressContract,
} from "../shared/progress";

let currentMap = new Map<string, AgentProgressState>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

function applyStates(states: readonly AgentProgressState[]): void {
  const next = new Map<string, AgentProgressState>();
  for (const st of states) {
    next.set(st.agentId, st);
  }
  currentMap = next;
  emit();
}

export function startProgressStoreSubscription(client: PluginClientContext): () => void {
  let active = true;

  void client
    .rpc(listProgressRpc, {})
    .then((res) => {
      if (active) applyStates(res.states);
    })
    .catch(() => {});

  const sub = client.subscribe(subscribeProgressContract, {}, (payload) => {
    if (active) applyStates(payload.states);
  });

  return () => {
    active = false;
    sub();
    currentMap = new Map();
    emit();
  };
}

export function getProgressMap(): ReadonlyMap<string, AgentProgressState> {
  return currentMap;
}

export function subscribeProgressMap(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAgentProgress(agentId: string): AgentProgressState | null {
  const map = useSyncExternalStore(subscribeProgressMap, getProgressMap, getProgressMap);
  return map.get(agentId) ?? null;
}

export function formatProgressDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

export function formatProgressEta(remainingMs: number): { text: string; overdue: boolean } {
  if (remainingMs >= 0) {
    const sec = Math.ceil(remainingMs / 1000);
    if (sec < 60) return { text: `~${sec}s left`, overdue: false };
    const mins = Math.ceil(sec / 60);
    if (mins < 60) return { text: `~${mins}m left`, overdue: false };
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    return { text: `~${hrs}h ${remM}m left`, overdue: false };
  }
  const overSec = Math.floor(Math.abs(remainingMs) / 1000);
  if (overSec < 60) return { text: `+${overSec}s over`, overdue: true };
  const overMin = Math.floor(overSec / 60);
  return { text: `+${overMin}m over`, overdue: true };
}

export function formatProgressWallClock(epochMs: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(epochMs));
  } catch {
    return "";
  }
}
