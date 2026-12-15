import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const todoAnchorSchema = z.object({
  selectedText: z.string(),
  prefix: z.string().default(""),
  suffix: z.string().default(""),
  agentId: z.string().nullable().default(null),
  agentTitle: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
  workspaceName: z.string().nullable().default(null),
  hostId: z.string().nullable().default(null),
  pageUrl: z.string().nullable().default(null),
});

export type TodoAnchor = z.infer<typeof todoAnchorSchema>;

export const todoItemSchema = z.object({
  id: z.string(),
  note: z.string(),
  done: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
  doneAt: z.string().nullable().default(null),
  anchor: todoAnchorSchema,
});

export type TodoItem = z.infer<typeof todoItemSchema>;

export const todoListPayloadSchema = z.object({
  items: z.array(todoItemSchema),
});

export type TodoListPayload = z.infer<typeof todoListPayloadSchema>;

export const listTodosRpc = defineRpc({
  name: "adhd.todos.list",
  input: z.object({}),
  output: todoListPayloadSchema,
});

export const createTodoRpc = defineRpc({
  name: "adhd.todos.create",
  input: z.object({
    note: z.string().default(""),
    selectedText: z.string().default(""),
    prefix: z.string().default(""),
    suffix: z.string().default(""),
    agentId: z.string().nullable().optional(),
    agentTitle: z.string().nullable().optional(),
    workspaceId: z.string().nullable().optional(),
    workspaceName: z.string().nullable().optional(),
    hostId: z.string().nullable().optional(),
    pageUrl: z.string().nullable().optional(),
  }),
  output: z.object({
    item: todoItemSchema,
  }),
});

export const updateTodoRpc = defineRpc({
  name: "adhd.todos.update",
  input: z.object({
    id: z.string().min(1),
    note: z.string().optional(),
    done: z.boolean().optional(),
  }),
  output: z.object({
    item: todoItemSchema.nullable(),
  }),
});

export const deleteTodoRpc = defineRpc({
  name: "adhd.todos.delete",
  input: z.object({
    id: z.string().min(1),
  }),
  output: z.object({
    deleted: z.boolean(),
  }),
});

export const clearCompletedTodosRpc = defineRpc({
  name: "adhd.todos.clear_completed",
  input: z.object({
    workspaceId: z.string().nullable().optional(),
  }),
  output: z.object({
    removedCount: z.number().int().nonnegative(),
  }),
});

export const subscribeTodosContract = defineSubscription({
  name: "adhd.todos.subscribe",
  input: z.object({}),
  event: todoListPayloadSchema,
});
