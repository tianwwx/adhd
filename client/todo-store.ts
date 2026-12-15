import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import { listTodosRpc, subscribeTodosContract, type TodoItem } from "../shared/todos";

interface TodoStoreSnapshot {
  items: readonly TodoItem[];
  loaded: boolean;
  error: string | null;
}

let snapshot: TodoStoreSnapshot = {
  items: [],
  loaded: false,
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

function setSnapshot(next: TodoStoreSnapshot): void {
  snapshot = next;
  emit();
}

export function applyTodoItems(items: readonly TodoItem[]): void {
  setSnapshot({
    items,
    loaded: true,
    error: null,
  });
}

export function startTodoStoreSubscription(client: PluginClientContext): () => void {
  let active = true;

  void client
    .rpc(listTodosRpc, {})
    .then((result) => {
      if (!active) return;
      applyTodoItems(result.items);
    })
    .catch((err) => {
      if (!active) return;
      setSnapshot({
        ...snapshot,
        loaded: true,
        error: err instanceof Error ? err.message : "Failed to load todos",
      });
    });

  const handle = client.subscribe(
    subscribeTodosContract,
    {},
    (event) => {
      if (!active) return;
      applyTodoItems(event.items);
    },
    {
      onClosed(closed) {
        if (!active || !closed.error) return;
        setSnapshot({
          ...snapshot,
          error: closed.error.message,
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

function getSnapshot(): TodoStoreSnapshot {
  return snapshot;
}

export function useTodos(): TodoStoreSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
