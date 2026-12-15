import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import {
  clearCompletedTodosRpc,
  createTodoRpc,
  deleteTodoRpc,
  type TodoItem,
  updateTodoRpc,
} from "../shared/todos";
import { ADHD_PALETTE as UI } from "./palette";
import { getPluginClient, setActiveContext } from "./runtime-bridge";
import { useTodos } from "./todo-store";
import { jumpToDomReference } from "./web";

type ScopeFilter = "workspace" | "all";
type StatusFilter = "open" | "done" | "all";

const MONO_FONT =
  Platform.OS === "web" ? '"JetBrains Mono", "Fira Code", ui-monospace, monospace' : "monospace";

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

function formatQuotePrompt(item: TodoItem): string {
  const lines: string[] = [];
  if (item.anchor.selectedText) {
    const quoted = item.anchor.selectedText
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join("\n");
    lines.push(quoted);
  }
  if (item.note) {
    lines.push(item.note);
  }
  return `${lines.join("\n\n")}\n\n`;
}

export function TodoWorkspacePanel({
  workspaceId,
  host,
  navigation,
}: PluginWorkspacePanelProps) {
  const { items, loaded, error } = useTodos();
  const createTodo = useRpc(createTodoRpc);
  const updateTodo = useRpc(updateTodoRpc);
  const deleteTodo = useRpc(deleteTodoRpc);
  const clearCompleted = useRpc(clearCompletedTodosRpc);
  const toast = useToast();

  const [scope, setScope] = useState<ScopeFilter>("workspace");
  const [status, setStatus] = useState<StatusFilter>("open");
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickNote, setQuickNote] = useState("");
  const [addingQuick, setAddingQuick] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [jumpingId, setJumpingId] = useState<string | null>(null);

  useEffect(() => {
    setActiveContext({ workspaceId, hostId: host.id });
  }, [workspaceId, host.id]);

  const counts = useMemo(() => {
    let wsOpen = 0;
    let allOpen = 0;
    let doneInScope = 0;

    for (const item of items) {
      const inWs = item.anchor.workspaceId === workspaceId;
      if (!item.done) {
        allOpen += 1;
        if (inWs) wsOpen += 1;
      } else if (scope === "all" || inWs) {
        doneInScope += 1;
      }
    }
    const scopeOpen = scope === "workspace" ? wsOpen : allOpen;
    return { wsOpen, allOpen, doneInScope, scopeOpen };
  }, [items, workspaceId, scope]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (scope === "workspace" && item.anchor.workspaceId !== workspaceId) {
        return false;
      }
      if (status === "open" && item.done) return false;
      if (status === "done" && !item.done) return false;
      return true;
    });
  }, [items, scope, status, workspaceId]);

  const handleToggleDone = async (item: TodoItem) => {
    try {
      await updateTodo({ id: item.id, done: !item.done });
    } catch {
      toast.error("Could not update todo.");
    }
  };

  const handleDelete = async (item: TodoItem) => {
    try {
      await deleteTodo({ id: item.id });
    } catch {
      toast.error("Could not delete todo.");
    }
  };

  const handleSaveEdit = async (id: string) => {
    try {
      await updateTodo({ id, note: editDraft });
      setEditingId(null);
      setEditDraft("");
    } catch {
      toast.error("Could not save note.");
    }
  };

  const handleQuickAdd = async () => {
    const trimmed = quickNote.trim();
    if (!trimmed || addingQuick) return;
    setAddingQuick(true);
    try {
      await createTodo({
        note: trimmed,
        selectedText: "",
        prefix: "",
        suffix: "",
        workspaceId,
        hostId: host.id,
      });
      setQuickNote("");
      setShowQuickAdd(false);
    } catch {
      toast.error("Could not create todo.");
    } finally {
      setAddingQuick(false);
    }
  };

  const handleJump = async (item: TodoItem) => {
    const { anchor } = item;
    if (!anchor.agentId && !anchor.workspaceId && !anchor.selectedText) {
      toast.show("This item has no conversation reference attached.", { variant: "info" });
      return;
    }

    setJumpingId(item.id);
    try {
      if (navigation) {
        if (anchor.agentId) {
          navigation.openAgent({
            agentId: anchor.agentId,
            serverId: anchor.hostId ?? undefined,
            focusHost: true,
          });
        } else if (anchor.workspaceId) {
          navigation.openWorkspace({
            workspaceId: anchor.workspaceId,
            serverId: anchor.hostId ?? undefined,
            focusHost: true,
          });
        }
      }

      if (anchor.selectedText) {
        const result = await jumpToDomReference(anchor);
        if (result === "found") {
          toast.show("Jumped to reference point", { variant: "success", durationMs: 1800 });
        } else if (result === "not_found") {
          toast.show(
            "Opened conversation — message may be scrolled further up. Try Quote to follow up.",
            { variant: "info", durationMs: 3200 },
          );
        }
      }
    } finally {
      setJumpingId((prev) => (prev === item.id ? null : prev));
    }
  };

  const handleQuoteIntoComposer = async (item: TodoItem) => {
    const pluginClient = getPluginClient();
    if (!pluginClient) {
      toast.error("Composer access is unavailable.");
      return;
    }

    const candidates = item.anchor.agentId
      ? pluginClient.composers({ agentId: item.anchor.agentId })
      : pluginClient.composers({ focused: true });

    const composer = candidates[0] ?? pluginClient.composers({ focused: true })[0];
    if (!composer) {
      if (navigation && item.anchor.agentId) {
        navigation.openAgent({
          agentId: item.anchor.agentId,
          serverId: item.anchor.hostId ?? undefined,
          focusHost: true,
        });
      }
      toast.show("Open an agent conversation first to insert the quote.", { variant: "info" });
      return;
    }

    const text = formatQuotePrompt(item);
    composer.insertText(text);
    try {
      await composer.focus();
    } catch {
      // Focus may reject if tab isn't focusable yet; text is already inserted.
    }
    toast.show("Inserted reference into composer", { variant: "success", durationMs: 1800 });
  };

  const handleClearCompleted = async () => {
    try {
      const res = await clearCompleted({
        workspaceId: scope === "workspace" ? workspaceId : null,
      });
      if (res.removedCount > 0) {
        toast.show(
          `Cleared ${res.removedCount} completed item${res.removedCount === 1 ? "" : "s"}`,
          { variant: "info" },
        );
      }
    } catch {
      toast.error("Could not clear completed todos.");
    }
  };

  if (!loaded) {
    return (
      <View testID="adhd-todo-panel" style={{ flex: 1, backgroundColor: UI.canvas }}>
        <Loading />
      </View>
    );
  }

  return (
    <View testID="adhd-todo-panel" style={{ flex: 1, backgroundColor: UI.canvas }}>
      {/* Header */}
      <View
        style={{
          paddingHorizontal: 12,
          paddingTop: 11,
          paddingBottom: 10,
          backgroundColor: UI.canvas,
          borderBottomWidth: 1,
          borderBottomColor: UI.border,
          gap: 10,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
            <Text
              style={{
                fontSize: 13.5,
                fontWeight: "700",
                color: UI.fg,
                letterSpacing: -0.2,
              }}
            >
              Bookmarks
            </Text>
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 1.5,
                borderRadius: 6,
                backgroundColor: UI.accentSoft,
              }}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontWeight: "600",
                  color: UI.secondary,
                  fontFamily: MONO_FONT,
                }}
              >
                {counts.scopeOpen}
              </Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add manual todo"
            onPress={() => setShowQuickAdd((prev) => !prev)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 9,
              paddingVertical: 4.5,
              borderRadius: 6,
              backgroundColor: showQuickAdd ? UI.accent : UI.surfaceHover,
              borderWidth: 1,
              borderColor: showQuickAdd ? UI.accent : UI.border,
            }}
          >
            <Icon
              name={showQuickAdd ? "X" : "Plus"}
              size={11}
              color={showQuickAdd ? UI.accentFg : UI.fg}
            />
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: showQuickAdd ? UI.accentFg : UI.fg,
              }}
            >
              {showQuickAdd ? "Close" : "Add"}
            </Text>
          </Pressable>
        </View>

        {/* Scope & Status Controls */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              backgroundColor: UI.canvas,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: UI.border,
              padding: 2,
              gap: 2,
            }}
          >
            {(
              [
                ["workspace", `Here (${counts.wsOpen})`],
                ["all", `All (${counts.allOpen})`],
              ] as const
            ).map(([key, label]) => {
              const active = scope === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => setScope(key)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 4,
                    backgroundColor: active ? UI.accent : "transparent",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: active ? "700" : "500",
                      color: active ? UI.accentFg : UI.muted,
                      fontFamily: MONO_FONT,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {(["open", "done", "all"] as const).map((tab) => {
              const active = status === tab;
              const label = tab === "open" ? "Open" : tab === "done" ? "Done" : "All";
              return (
                <Pressable
                  key={tab}
                  accessibilityRole="button"
                  onPress={() => setStatus(tab)}
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 3,
                    borderRadius: 5,
                    backgroundColor: active ? UI.surfaceHover : "transparent",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10.5,
                      fontWeight: active ? "600" : "400",
                      color: active ? UI.fg : UI.muted,
                      fontFamily: MONO_FONT,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
            {counts.doneInScope > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleClearCompleted()}
                style={{ paddingHorizontal: 4, paddingVertical: 3 }}
              >
                <Text style={{ fontSize: 10.5, color: UI.muted }}>Clear</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Manual Quick Add Box */}
        {showQuickAdd ? (
          <View
            style={{
              gap: 7,
              padding: 9,
              borderRadius: 7,
              backgroundColor: UI.surface,
              borderWidth: 1,
              borderColor: UI.border,
            }}
          >
            <TextInput
              value={quickNote}
              onChangeText={setQuickNote}
              placeholder="Write a reminder for later..."
              placeholderTextColor={UI.muted}
              multiline
              style={{
                minHeight: 48,
                color: UI.fg,
                fontSize: 12.5,
                padding: 7,
                borderRadius: 6,
                backgroundColor: UI.canvas,
                borderWidth: 1,
                borderColor: UI.border,
              }}
            />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setShowQuickAdd(false);
                  setQuickNote("");
                }}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 4.5,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: UI.border,
                }}
              >
                <Text style={{ fontSize: 11, color: UI.muted }}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={addingQuick || !quickNote.trim()}
                onPress={() => void handleQuickAdd()}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4.5,
                  borderRadius: 6,
                  backgroundColor: UI.accent,
                  opacity: addingQuick || !quickNote.trim() ? 0.45 : 1,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: UI.accentFg }}>
                  {addingQuick ? "Saving..." : "Save"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      {error ? (
        <View
          style={{
            margin: 12,
            padding: 10,
            borderRadius: 6,
            backgroundColor: UI.surface,
            borderWidth: 1,
            borderColor: UI.peak,
          }}
        >
          <Text style={{ fontSize: 12, color: UI.peak }}>{error}</Text>
        </View>
      ) : null}

      {/* Borderless Hairline-Divided Rows */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
        {filteredItems.length === 0 ? (
          <View
            style={{
              paddingVertical: 36,
              paddingHorizontal: 18,
              alignItems: "center",
              gap: 8,
            }}
          >
            <Icon name="Bookmark" size={20} color={UI.muted} />
            <Text
              style={{
                fontSize: 13,
                fontWeight: "600",
                color: UI.fg,
                textAlign: "center",
              }}
            >
              {status === "done"
                ? "No completed bookmarks"
                : scope === "workspace" && counts.allOpen > 0
                  ? "No open bookmarks in this workspace"
                  : "No bookmarks yet"}
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: UI.muted,
                textAlign: "center",
                lineHeight: 17,
              }}
            >
              Select text in any AI response and click the bookmark icon to attach a note and jump
              back later.
            </Text>
            {scope === "workspace" && counts.allOpen > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setScope("all")}
                style={{
                  marginTop: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 5.5,
                  borderRadius: 6,
                  backgroundColor: UI.surfaceHover,
                  borderWidth: 1,
                  borderColor: UI.border,
                }}
              >
                <Text style={{ fontSize: 11.5, fontWeight: "600", color: UI.fg }}>
                  Show {counts.allOpen} across all workspaces
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          filteredItems.map((item) => {
            const isEditing = editingId === item.id;
            const hasReference = Boolean(
              item.anchor.selectedText || item.anchor.agentId || item.anchor.workspaceId,
            );
            const isJumping = jumpingId === item.id;

            return (
              <View
                key={item.id}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 11,
                  borderBottomWidth: 1,
                  borderBottomColor: UI.border,
                  gap: 8,
                  opacity: item.done ? 0.58 : 1,
                }}
              >
                {/* Row 1: Hollow Check Ring + Note + Mono Metadata */}
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: item.done }}
                    accessibilityLabel={item.done ? "Mark bookmark open" : "Mark bookmark done"}
                    onPress={() => void handleToggleDone(item)}
                    style={{
                      width: 17,
                      height: 17,
                      marginTop: 1.5,
                      borderRadius: 999,
                      borderWidth: 1.5,
                      borderColor: item.done ? UI.success : UI.rail,
                      backgroundColor: item.done ? UI.success : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {item.done ? <Icon name="Check" size={11} color={UI.accentFg} /> : null}
                  </Pressable>

                  <View style={{ flex: 1, gap: 3 }}>
                    {isEditing ? (
                      <View style={{ gap: 6 }}>
                        <TextInput
                          value={editDraft}
                          onChangeText={setEditDraft}
                          placeholder="Update your note..."
                          placeholderTextColor={UI.muted}
                          multiline
                          style={{
                            minHeight: 46,
                            color: UI.fg,
                            fontSize: 12.5,
                            padding: 7,
                            borderRadius: 6,
                            backgroundColor: UI.surface,
                            borderWidth: 1,
                            borderColor: UI.rail,
                          }}
                        />
                        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                              setEditingId(null);
                              setEditDraft("");
                            }}
                            style={{
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              borderRadius: 5,
                              borderWidth: 1,
                              borderColor: UI.border,
                            }}
                          >
                            <Text style={{ fontSize: 11, color: UI.muted }}>Cancel</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => void handleSaveEdit(item.id)}
                            style={{
                              paddingHorizontal: 9,
                              paddingVertical: 4,
                              borderRadius: 5,
                              backgroundColor: UI.accent,
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: UI.accentFg }}>
                              Save
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: "600",
                          color: item.note ? UI.fg : UI.muted,
                          textDecorationLine: item.done ? "line-through" : "none",
                          lineHeight: 18,
                        }}
                      >
                        {item.note || "Saved reference (no comment)"}
                      </Text>
                    )}

                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 6,
                      }}
                    >
                      {item.anchor.agentTitle ? (
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 10.5,
                            color: UI.muted,
                            fontFamily: MONO_FONT,
                            maxWidth: 170,
                          }}
                        >
                          {item.anchor.agentTitle}
                        </Text>
                      ) : null}
                      {scope === "all" && item.anchor.workspaceName ? (
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 10,
                            color: UI.secondary,
                            backgroundColor: UI.surfaceHover,
                            paddingHorizontal: 5,
                            paddingVertical: 1,
                            borderRadius: 4,
                            fontFamily: MONO_FONT,
                            maxWidth: 120,
                          }}
                        >
                          {item.anchor.workspaceName}
                        </Text>
                      ) : null}
                      <Text
                        style={{
                          fontSize: 10,
                          color: UI.muted,
                          fontFamily: MONO_FONT,
                        }}
                      >
                        {formatRelativeTime(item.createdAt)}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Row 2: Inset Quote Strip */}
                {item.anchor.selectedText ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Jump to referenced text"
                    onPress={() => void handleJump(item)}
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 7,
                      borderRadius: 5,
                      backgroundColor: UI.surface,
                      borderLeftWidth: 2,
                      borderLeftColor: UI.rail,
                    }}
                  >
                    <Text
                      numberOfLines={3}
                      style={{
                        fontSize: 12,
                        lineHeight: 17,
                        color: UI.secondary,
                      }}
                    >
                      {item.anchor.selectedText}
                    </Text>
                  </Pressable>
                ) : null}

                {/* Row 3: Minimal Action Bar */}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {hasReference ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={isJumping}
                        onPress={() => void handleJump(item)}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 6,
                          backgroundColor: UI.accentSoft,
                        }}
                      >
                        <Icon name="CornerDownRight" size={11} color={UI.fg} />
                        <Text style={{ fontSize: 11, fontWeight: "600", color: UI.fg }}>
                          {isJumping ? "Opening..." : "Open"}
                        </Text>
                      </Pressable>
                    ) : null}

                    {item.anchor.selectedText || item.note ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void handleQuoteIntoComposer(item)}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 6,
                          backgroundColor: UI.surfaceHover,
                          borderWidth: 1,
                          borderColor: UI.border,
                        }}
                      >
                        <Icon name="Quote" size={10} color={UI.muted} />
                        <Text style={{ fontSize: 11, fontWeight: "500", color: UI.secondary }}>
                          Quote
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Edit note"
                      onPress={() => {
                        setEditingId(item.id);
                        setEditDraft(item.note);
                      }}
                      style={{ padding: 5, borderRadius: 5 }}
                    >
                      <Icon name="Pencil" size={12} color={UI.muted} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Delete bookmark"
                      onPress={() => void handleDelete(item)}
                      style={{ padding: 5, borderRadius: 5 }}
                    >
                      <Icon name="Trash2" size={12} color={UI.muted} />
                    </Pressable>
                  </View>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}
