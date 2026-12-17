import type { PluginServerContext } from "@getpaseo/plugin/server";
import { handleBtwAsk } from "./server/btw";
import { AgentProgressTracker } from "./server/progress";
import { enrichAnchorFromPaseo } from "./server/resolve-context";
import { TodoStore } from "./server/store";
import { HostVitalsMonitor } from "./server/vitals";
import { btwAskSubscription } from "./shared/btw";
import { listProgressRpc, subscribeProgressContract } from "./shared/progress";
import { adhdSettings } from "./shared/settings";
import {
  clearCompletedTodosRpc,
  createTodoRpc,
  deleteTodoRpc,
  listTodosRpc,
  subscribeTodosContract,
  updateTodoRpc,
} from "./shared/todos";
import { getHostVitalsRpc, subscribeHostVitalsContract } from "./shared/vitals";

export default function contribute(server: PluginServerContext) {
  const store = new TodoStore();
  const vitals = new HostVitalsMonitor();
  const progress = new AgentProgressTracker();
  const settings = server.registerSettings(adhdSettings);

  void settings
    .read()
    .then((state) => {
      if (state.status === "ready") {
        progress.setEnabled(state.values.progressEnabled);
      }
    })
    .catch(() => {});

  const stopSettingsSub = settings.subscribe((state) => {
    if (state.status === "ready") {
      progress.setEnabled(state.values.progressEnabled);
    }
  });

  progress.register(server);

  server.handle(listTodosRpc, async () => {
    const items = await store.list();
    return { items };
  });

  server.handle(createTodoRpc, async (input, context) => {
    const rawAnchor = {
      selectedText: input.selectedText.trim(),
      prefix: input.prefix,
      suffix: input.suffix,
      agentId: input.agentId ?? null,
      agentTitle: input.agentTitle ?? null,
      workspaceId: input.workspaceId ?? null,
      workspaceName: input.workspaceName ?? null,
      hostId: input.hostId ?? null,
      pageUrl: input.pageUrl ?? null,
    };

    const anchor = await enrichAnchorFromPaseo(context.paseo, rawAnchor);
    const item = await store.create({
      note: input.note,
      anchor,
    });
    return { item };
  });

  server.handle(updateTodoRpc, async (input) => {
    const item = await store.update({
      id: input.id,
      note: input.note,
      done: input.done,
    });
    return { item };
  });

  server.handle(deleteTodoRpc, async (input) => {
    const deleted = await store.delete(input.id);
    return { deleted };
  });

  server.handle(clearCompletedTodosRpc, async (input) => {
    const removedCount = await store.clearCompleted(input.workspaceId ?? null);
    return { removedCount };
  });

  server.handle(subscribeTodosContract, async (_input, context) => {
    const initial = await store.list();
    if (!context.signal.aborted) {
      await context.push({ items: initial });
    }

    await new Promise<void>((resolve) => {
      const unsubscribe = store.subscribe((items) => {
        if (context.signal.aborted) return;
        void context.push({ items }).catch(() => {
          // Subscription closed.
        });
      });

      const onAbort = () => {
        unsubscribe();
        resolve();
      };

      if (context.signal.aborted) {
        onAbort();
        return;
      }
      context.signal.addEventListener("abort", onAbort, { once: true });
    });
  });

  server.handle(btwAskSubscription, async (input, context) => {
    await handleBtwAsk(input, context);
  });

  server.handle(getHostVitalsRpc, async () => {
    return vitals.getSnapshot();
  });

  server.handle(subscribeHostVitalsContract, async (_input, context) => {
    // Prime two quick samples if this is the very first read so CPU deltas aren't stuck at 0% on open.
    const initial = await vitals.getSnapshot();
    if (!context.signal.aborted) {
      await context.push(initial);
    }

    await new Promise<void>((resolve) => {
      const unsubscribe = vitals.subscribe((snapshot) => {
        if (context.signal.aborted) return;
        void context.push(snapshot).catch(() => {
          // Subscription closed.
        });
      });

      const onAbort = () => {
        unsubscribe();
        resolve();
      };

      if (context.signal.aborted) {
        onAbort();
        return;
      }
      context.signal.addEventListener("abort", onAbort, { once: true });
    });
  });

  server.handle(listProgressRpc, async (_input, context) => {
    await progress.syncRunningAgents(context.paseo);
    return { states: progress.list() };
  });

  server.handle(subscribeProgressContract, async (_input, context) => {
    await progress.syncRunningAgents(context.paseo);
    if (!context.signal.aborted) {
      await context.push({ states: progress.list() });
    }

    await new Promise<void>((resolve) => {
      const unsubscribe = progress.subscribe((states) => {
        if (context.signal.aborted) return;
        void context.push({ states }).catch(() => {
          // Subscription closed.
        });
      });

      const onAbort = () => {
        unsubscribe();
        resolve();
      };

      if (context.signal.aborted) {
        onAbort();
        return;
      }
      context.signal.addEventListener("abort", onAbort, { once: true });
    });
  });

  return () => {
    stopSettingsSub();
    progress.dispose();
    vitals.dispose();
  };
}
