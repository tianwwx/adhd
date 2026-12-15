import type { PluginClientContext } from "@getpaseo/plugin/client";

export interface ActiveClientContext {
  workspaceId: string | null;
  hostId: string | null;
}

let currentClient: PluginClientContext | null = null;
let currentContext: ActiveClientContext = {
  workspaceId: null,
  hostId: null,
};

export function setPluginClient(client: PluginClientContext | null): void {
  currentClient = client;
}

export function getPluginClient(): PluginClientContext | null {
  return currentClient;
}

export function setActiveContext(partial: Partial<ActiveClientContext>): void {
  currentContext = {
    workspaceId:
      partial.workspaceId !== undefined ? partial.workspaceId : currentContext.workspaceId,
    hostId: partial.hostId !== undefined ? partial.hostId : currentContext.hostId,
  };
}

export function getActiveContext(): ActiveClientContext {
  return currentContext;
}
