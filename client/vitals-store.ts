import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import {
  getHostVitalsRpc,
  type HostVitalsSnapshot,
  subscribeHostVitalsContract,
} from "../shared/vitals";

interface VitalsStoreState {
  snapshot: HostVitalsSnapshot | null;
  error: string | null;
}

let state: VitalsStoreState = {
  snapshot: null,
  error: null,
};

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

function setState(next: VitalsStoreState): void {
  state = next;
  emit();
}

export function startVitalsStoreSubscription(client: PluginClientContext): () => void {
  let active = true;

  void client
    .rpc(getHostVitalsRpc, {})
    .then((snapshot) => {
      if (!active) return;
      setState({ snapshot, error: null });
    })
    .catch((err) => {
      if (!active) return;
      setState({
        snapshot: state.snapshot,
        error: err instanceof Error ? err.message : "Failed to read host vitals",
      });
    });

  const handle = client.subscribe(
    subscribeHostVitalsContract,
    {},
    (snapshot) => {
      if (!active) return;
      setState({ snapshot, error: null });
    },
    {
      onClosed(info) {
        if (!active || !info.error) return;
        setState({
          snapshot: state.snapshot,
          error: info.error.message,
        });
      },
    },
  );

  return () => {
    active = false;
    handle();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): VitalsStoreState {
  return state;
}

export function useHostVitals(): VitalsStoreState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
