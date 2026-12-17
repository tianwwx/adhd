import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const progressActivitySchema = z.enum([
  "idle",
  "thinking",
  "generating",
  "executing",
]);

export type ProgressActivity = z.infer<typeof progressActivitySchema>;

export const agentProgressStateSchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().nullable().default(null),
  activity: progressActivitySchema,
  startedAtMs: z.number(),
  updatedAtMs: z.number(),
  // Agent-reported structured progress via adhd_report_progress tool
  label: z.string().nullable().default(null),
  detail: z.string().nullable().default(null),
  pct: z.number().min(0).max(100).nullable().default(null),
  etaTargetMs: z.number().nullable().default(null),
  step: z.number().int().positive().nullable().default(null),
  totalSteps: z.number().int().positive().nullable().default(null),
  // Auto-detected tool/command context from Paseo stream
  activeToolName: z.string().nullable().default(null),
  activeToolSummary: z.string().nullable().default(null),
  backgroundWorkCount: z.number().int().nonnegative().default(0),
});

export type AgentProgressState = z.infer<typeof agentProgressStateSchema>;

export const progressSnapshotSchema = z.object({
  states: z.array(agentProgressStateSchema),
});

export type ProgressSnapshot = z.infer<typeof progressSnapshotSchema>;

export const listProgressRpc = defineRpc({
  name: "adhd.progress.list",
  input: z.object({}),
  output: progressSnapshotSchema,
});

export const subscribeProgressContract = defineSubscription({
  name: "adhd.progress.subscribe",
  input: z.object({}),
  event: progressSnapshotSchema,
});
