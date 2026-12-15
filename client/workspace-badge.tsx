import type { PluginWorkspaceRowBadgeItemProps } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { useTodos } from "./todo-store";

export function TodoWorkspaceRowBadge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const { items } = useTodos();

  const openCount = useMemo(() => {
    let count = 0;
    for (const item of items) {
      if (!item.done && item.anchor.workspaceId === workspaceId) {
        count += 1;
      }
    }
    return count;
  }, [items, workspaceId]);

  if (openCount === 0) return null;

  return (
    <WorkspaceRowBadge
      icon="ListTodo"
      label={`${openCount} todo${openCount === 1 ? "" : "s"}`}
      tone="warning"
    />
  );
}
