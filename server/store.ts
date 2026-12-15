import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { type TodoAnchor, type TodoItem, todoItemSchema } from "../shared/todos";

const storeFileSchema = z.object({
  version: z.literal(1),
  items: z.array(todoItemSchema),
});

function resolveStoreFilePath(): string {
  const paseoHome = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
  return path.join(paseoHome, "plugin-data", "adhd", "todos.json");
}

function sortTodos(items: TodoItem[]): TodoItem[] {
  return [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export class TodoStore {
  private readonly filePath: string;
  private items: TodoItem[] = [];
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(items: TodoItem[]) => void>();

  constructor(filePath = resolveStoreFilePath()) {
    this.filePath = filePath;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = storeFileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        this.items = sortTodos(parsed.data.items);
      }
    } catch {
      this.items = [];
    }
  }

  private persist(): Promise<void> {
    const snapshot = sortTodos(this.items);
    this.items = snapshot;
    const payload = JSON.stringify({ version: 1, items: snapshot }, null, 2);

    this.writeQueue = this.writeQueue.then(async () => {
      const dir = path.dirname(this.filePath);
      await mkdir(dir, { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmpPath, payload, "utf8");
      await rename(tmpPath, this.filePath);
    });

    return this.writeQueue;
  }

  private notify(): void {
    const snapshot = this.items.slice();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore individual subscriber failures.
      }
    }
  }

  subscribe(listener: (items: TodoItem[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async list(): Promise<TodoItem[]> {
    await this.ensureLoaded();
    return this.items.slice();
  }

  async create(input: { note: string; anchor: TodoAnchor }): Promise<TodoItem> {
    await this.ensureLoaded();
    const now = new Date().toISOString();
    const item: TodoItem = {
      id: randomUUID(),
      note: input.note.trim(),
      done: false,
      createdAt: now,
      updatedAt: now,
      doneAt: null,
      anchor: input.anchor,
    };
    this.items = sortTodos([item, ...this.items]);
    await this.persist();
    this.notify();
    return item;
  }

  async update(input: { id: string; note?: string; done?: boolean }): Promise<TodoItem | null> {
    await this.ensureLoaded();
    const index = this.items.findIndex((item) => item.id === input.id);
    if (index === -1) return null;

    const current = this.items[index];
    const now = new Date().toISOString();
    const nextDone = input.done ?? current.done;
    const updated: TodoItem = {
      ...current,
      note: input.note !== undefined ? input.note.trim() : current.note,
      done: nextDone,
      updatedAt: now,
      doneAt: nextDone ? (current.doneAt ?? now) : null,
    };

    const nextItems = this.items.slice();
    nextItems[index] = updated;
    this.items = sortTodos(nextItems);
    await this.persist();
    this.notify();
    return updated;
  }

  async delete(id: string): Promise<boolean> {
    await this.ensureLoaded();
    const nextItems = this.items.filter((item) => item.id !== id);
    if (nextItems.length === this.items.length) return false;
    this.items = nextItems;
    await this.persist();
    this.notify();
    return true;
  }

  async clearCompleted(workspaceId?: string | null): Promise<number> {
    await this.ensureLoaded();
    const before = this.items.length;
    this.items = this.items.filter((item) => {
      if (!item.done) return true;
      if (workspaceId && item.anchor.workspaceId !== workspaceId) return true;
      return false;
    });
    const removedCount = before - this.items.length;
    if (removedCount > 0) {
      await this.persist();
      this.notify();
    }
    return removedCount;
  }
}
