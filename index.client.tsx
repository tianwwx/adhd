import type { PluginClientContext } from "@getpaseo/plugin/client";
import { dismissBtwCard, openBtwCard } from "./client/btw-card";
import { setPluginClient } from "./client/runtime-bridge";
import { TodoWorkspacePanel } from "./client/todo-panel";
import { startTodoStoreSubscription } from "./client/todo-store";
import { startVitalsStoreSubscription } from "./client/vitals-store";
import { HostVitalsFooterItem } from "./client/vitals-ui";
import { startSelectionCaptureRuntime } from "./client/web";
import { TodoWorkspaceRowBadge } from "./client/workspace-badge";
import { createTodoRpc } from "./shared/todos";

export default function contribute(client: PluginClientContext) {
  setPluginClient(client);

  const stopTodoStore = startTodoStoreSubscription(client);
  const stopVitalsStore = startVitalsStoreSubscription(client);
  const stopSelectionRuntime = startSelectionCaptureRuntime(client);

  // Separate sidebar tab alongside Files and Changes (plus openable as a workspace tab).
  const removePanel = client.addWorkspacePanel({
    id: "adhd-todos",
    title: "Todo",
    icon: "ListTodo",
    locations: ["explorer", "workspace"],
    Component: TodoWorkspacePanel,
  });

  // Compact multi-core host vitals strip in the sidebar footer with clickable detail popover.
  const removeVitalsFooter = client.addSidebarFooterItem({
    id: "adhd-host-vitals",
    title: "Host Vitals",
    Component: HostVitalsFooterItem,
  });

  // Subtle badge on workspaces that have open bookmarks/todos.
  const removeBadge = client.addWorkspaceRowBadgeItem({
    id: "adhd-open-count",
    title: "ADHD Todos",
    icon: "ListTodo",
    Component: TodoWorkspaceRowBadge,
  });

  // Command Center shortcut to open the Todo tab in the explorer sidebar.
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

  // Command Center shortcut for /btw side question (with chat context).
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

  // Command Center shortcut for /ask pure question (zero context).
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

  // Quick /btw slash command (with current chat context).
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

  // Quick /ask slash command (zero chat & workspace context).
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

  // Quick /todo slash command in any agent chat.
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
    dismissBtwCard();
    removeSlashCmd();
    removeAskSlash();
    removeBtwSlash();
    removeAskCmd();
    removeBtwCmd();
    removeOpenCmd();
    removeBadge();
    removeVitalsFooter();
    removePanel();
    stopSelectionRuntime();
    stopVitalsStore();
    stopTodoStore();
    setPluginClient(null);
  };
}
