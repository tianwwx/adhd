import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const btwModeSchema = z.enum(["context", "pure"]);
export type BtwMode = z.infer<typeof btwModeSchema>;

export const btwEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("status"),
    phase: z.enum(["reading_context", "starting", "thinking"]),
    modelLabel: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal("text"),
    text: z.string(),
    modelLabel: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal("done"),
    text: z.string(),
    modelLabel: z.string().nullable().default(null),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
]);

export type BtwStreamEvent = z.infer<typeof btwEventSchema>;

export const btwAskSubscription = defineSubscription({
  name: "adhd.btw.ask",
  input: z.object({
    question: z.string().min(1),
    mode: btwModeSchema.default("context"),
    agentId: z.string().min(1),
    workspaceId: z.string().nullable().optional(),
    selectedText: z.string().optional(),
  }),
  event: btwEventSchema,
});
