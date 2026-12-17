import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { dismissBtwCard, openBtwCard } from "./client/btw-card";
import { startProgressCapsuleRuntime } from "./client/progress-capsule";
import { startProgressComposerPillManager } from "./client/progress-composer-pill";
import { startProgressStoreSubscription } from "./client/progress-store";
import { setPluginClient } from "./client/runtime-bridge";
import { AdhdSettingsScreen } from "./client/settings-screen";
import {
  getAdhdSettings,
  setAdhdSettings,
  subscribeAdhdSettings,
} from "./client/settings-store";
import { TodoWorkspacePanel } from "./client/todo-panel";
import { startTodoStoreSubscription } from "./client/todo-store";
import { startVitalsStoreSubscription } from "./client/vitals-store";
import { HostVitalsFooterItem } from "./client/vitals-ui";
import { startSelectionCaptureRuntime } from "./client/web";
import { TodoWorkspaceRowBadge } from "./client/workspace-badge";
import {
  type AdhdSettings,
  adhdSettings,
  adhdSettingsSchema,
  type ProgressPosition,
} from "./shared/settings";
import { createTodoRpc } from "./shared/todos";

function mountBookmarksFeature(client: PluginClientContext): () => void {
  const stopTodoStore = startTodoStoreSubscription(client);
  const stopSelectionRuntime = startSelectionCaptureRuntime(client);

  const removePanel = client.addWorkspacePanel({
    id: "adhd-todos",
    title: "Todo",
    icon: "ListTodo",
    locations: ["explorer", "workspace"],
    Component: TodoWorkspacePanel,
  });

  const removeBadge = client.addWorkspaceRowBadgeItem({
    id: "adhd-open-count",
    title: "ADHD Todos",
    icon: "ListTodo",
    Component: TodoWorkspaceRowBadge,
  });

  const removeOpenCmd = client.addCommandCenterItem({
    id: "open-todo-panel",
    title: "ADHD: Open Todo Tab (Ctrl+Shift+L)",
    icon: "ListTodo",
    keywords: ["todo", "adhd", "reminder", "bookmark", "note"],
    context: "workspace",
    onSelect(ctx) {
      ctx.openPanel("adhd-todos", { location: "explorer" });
    },
  });

  const removeSlashCmd = client.addSlashCommand({
    name: "todo",
    description: "Add a reminder to your ADHD Todo sidebar",
    argumentHint: "<note>",
    context: "agent",
    async onSubmit(ctx) {
      const note = ctx.args.trim();
      if (!note) {
        ctx.openPanel("adhd-todos", { location: "explorer" });
        return;
      }
      await ctx.rpc(createTodoRpc, {
        note,
        selectedText: "",
        prefix: "",
        suffix: "",
        agentId: ctx.agent.id,
        agentTitle: ctx.agent.title ?? ctx.agent.provider,
        workspaceId: ctx.workspace.id,
        workspaceName: ctx.workspace.title ?? ctx.workspace.name,
        hostId: ctx.agent.hostId,
      });
      ctx.openPanel("adhd-todos", { location: "explorer" });
    },
  });

  return () => {
    removeSlashCmd();
    removeOpenCmd();
    removeBadge();
    removePanel();
    stopSelectionRuntime();
    stopTodoStore();
  };
}

function mountBtwFeature(client: PluginClientContext): () => void {
  const removeBtwCmd = client.addCommandCenterItem({
    id: "ask-btw",
    title: "ADHD: /btw Side Question (This Chat)",
    icon: "MessageCircleQuestion",
    keywords: ["btw", "side", "question", "quick", "adhd"],
    context: "agent",
    onSelect(ctx) {
      openBtwCard(client, {
        agentId: ctx.agent.id,
        agentTitle: ctx.agent.title ?? ctx.agent.provider,
        workspaceId: ctx.workspace.id,
        workspaceName: ctx.workspace.title ?? ctx.workspace.name,
        hostId: ctx.agent.hostId,
        initialMode: "context",
      });
    },
  });

  const removeAskCmd = client.addCommandCenterItem({
    id: "ask-pure",
    title: "ADHD: /ask Random Question (No Context)",
    icon: "Sparkles",
    keywords: ["ask", "random", "pure", "no context", "btw", "question"],
    context: "agent",
    onSelect(ctx) {
      openBtwCard(client, {
        agentId: ctx.agent.id,
        agentTitle: ctx.agent.title ?? ctx.agent.provider,
        workspaceId: ctx.workspace.id,
        workspaceName: ctx.workspace.title ?? ctx.workspace.name,
        hostId: ctx.agent.hostId,
        initialMode: "pure",
      });
    },
  });

  const removeBtwSlash = client.addSlashCommand({
    name: "btw",
    description: "Ask a read-only side question using this chat's context",
    argumentHint: "<question>",
    context: "agent",
    onSubmit(ctx) {
      openBtwCard(client, {
        agentId: ctx.agent.id,
        agentTitle: ctx.agent.title ?? ctx.agent.provider,
        workspaceId: ctx.workspace.id,
        workspaceName: ctx.workspace.title ?? ctx.workspace.name,
        hostId: ctx.agent.hostId,
        initialMode: "context",
        initialQuestion: ctx.args.trim() || undefined,
      });
    },
  });

  const removeAskSlash = client.addSlashCommand({
    name: "ask",
    description: "Ask a standalone random question with zero chat/project context",
    argumentHint: "<question>",
    context: "agent",
    onSubmit(ctx) {
      openBtwCard(client, {
        agentId: ctx.agent.id,
        agentTitle: ctx.agent.title ?? ctx.agent.provider,
        workspaceId: ctx.workspace.id,
        workspaceName: ctx.workspace.title ?? ctx.workspace.name,
        hostId: ctx.agent.hostId,
        initialMode: "pure",
        initialQuestion: ctx.args.trim() || undefined,
      });
    },
  });

  return () => {
    dismissBtwCard();
    removeAskSlash();
    removeBtwSlash();
    removeAskCmd();
    removeBtwCmd();
  };
}

function mountVitalsFeature(client: PluginClientContext): () => void {
  const stopVitalsStore = startVitalsStoreSubscription(client);
  const removeVitalsFooter = client.addSidebarFooterItem({
    id: "adhd-host-vitals",
    title: "Host Vitals",
    Component: HostVitalsFooterItem,
  });

  return () => {
    removeVitalsFooter();
    stopVitalsStore();
  };
}

function mountProgressFeature(
  client: PluginClientContext,
  position: ProgressPosition,
): () => void {
  const stopProgressStore = startProgressStoreSubscription(client);
  const stopUi =
    position === "above-composer"
      ? startProgressCapsuleRuntime()
      : startProgressComposerPillManager(client);

  return () => {
    stopUi();
    stopProgressStore();
  };
}

export default function contribute(client: PluginClientContext) {
  setPluginClient(client);

  const removeSettingsScreen = client.addSettingsScreen({
    id: "adhd",
    title: "ADHD",
    icon: "ListTodo",
    Component: AdhdSettingsScreen,
  });

  let stopBookmarks: (() => void) | null = null;
  let stopBtw: (() => void) | null = null;
  let stopVitals: (() => void) | null = null;
  let stopProgress: (() => void) | null = null;
  let mountedProgressPosition: ProgressPosition | null = null;

  const reconcile = (settings: AdhdSettings) => {
    // 1. Bookmarks & Selection Capture
    if (settings.bookmarksEnabled && !stopBookmarks) {
      stopBookmarks = mountBookmarksFeature(client);
    } else if (!settings.bookmarksEnabled && stopBookmarks) {
      stopBookmarks();
      stopBookmarks = null;
    }

    // 2. /btw & /ask Side Questions
    if (settings.btwEnabled && !stopBtw) {
      stopBtw = mountBtwFeature(client);
    } else if (!settings.btwEnabled && stopBtw) {
      stopBtw();
      stopBtw = null;
    }

    // 3. Multi-Core Host Vitals
    if (settings.vitalsEnabled && !stopVitals) {
      stopVitals = mountVitalsFeature(client);
    } else if (!settings.vitalsEnabled && stopVitals) {
      stopVitals();
      stopVitals = null;
    }

    // 4. Task Progress Tracker + Position ("composer-pill" vs "above-composer")
    if (settings.progressEnabled) {
      if (!stopProgress || mountedProgressPosition !== settings.progressPosition) {
        stopProgress?.();
        stopProgress = mountProgressFeature(client, settings.progressPosition);
        mountedProgressPosition = settings.progressPosition;
      }
    } else if (stopProgress) {
      stopProgress();
      stopProgress = null;
      mountedProgressPosition = null;
    }
  };

  // Mount immediately from cached/default settings, then sync authoritative daemon settings.
  reconcile(getAdhdSettings());
  const unsubscribeSettings = subscribeAdhdSettings(reconcile);

  const rpc = settingsRpc(adhdSettings.id);
  void client
    .rpc(rpc.read, {})
    .then((result) => {
      if (result.status !== "ready") return;
      const parsed = adhdSettingsSchema.safeParse(result.values);
      if (parsed.success) {
        setAdhdSettings(parsed.data);
      }
    })
    .catch(() => {
      // Keep cached/default settings if host is temporarily unreachable.
    });

  return () => {
    unsubscribeSettings();
    stopProgress?.();
    stopVitals?.();
    stopBtw?.();
    stopBookmarks?.();
    removeSettingsScreen();
    setPluginClient(null);
  };
}
