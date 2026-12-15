import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const cpuCoreSampleSchema = z.object({
  id: z.number().int().nonnegative(),
  usagePct: z.number().min(0).max(100),
  ioWaitPct: z.number().min(0).max(100).default(0),
});

export type CpuCoreSample = z.infer<typeof cpuCoreSampleSchema>;

export const vitalsHistoryPointSchema = z.object({
  ts: z.number(),
  cpuAvgPct: z.number().min(0).max(100),
  cpuPeakPct: z.number().min(0).max(100),
  memPct: z.number().min(0).max(100),
});

export type VitalsHistoryPoint = z.infer<typeof vitalsHistoryPointSchema>;

export const diskUsageSchema = z.object({
  mount: z.string(),
  usedBytes: z.number().nonnegative(),
  totalBytes: z.number().nonnegative(),
  usedPct: z.number().min(0).max(100),
});

export type DiskUsage = z.infer<typeof diskUsageSchema>;

export const hostVitalsSnapshotSchema = z.object({
  timestamp: z.number(),
  hostname: z.string(),
  platform: z.string(),
  arch: z.string(),
  uptimeSec: z.number().nonnegative(),
  cpu: z.object({
    coreCount: z.number().int().positive(),
    model: z.string(),
    avgPct: z.number().min(0).max(100),
    ioWaitPct: z.number().min(0).max(100),
    peakCoreId: z.number().int().nonnegative(),
    peakCorePct: z.number().min(0).max(100),
    busyCoreCount: z.number().int().nonnegative(),
    cores: z.array(cpuCoreSampleSchema),
    loadAvg: z.tuple([z.number(), z.number(), z.number()]),
    loadRatio: z.number().nonnegative(),
  }),
  memory: z.object({
    usedBytes: z.number().nonnegative(),
    totalBytes: z.number().nonnegative(),
    usedPct: z.number().min(0).max(100),
    swapUsedBytes: z.number().nonnegative(),
    swapTotalBytes: z.number().nonnegative(),
  }),
  disks: z.array(diskUsageSchema),
  network: z.object({
    rxBytesPerSec: z.number().nonnegative(),
    txBytesPerSec: z.number().nonnegative(),
    available: z.boolean(),
  }),
  history: z.array(vitalsHistoryPointSchema),
});

export type HostVitalsSnapshot = z.infer<typeof hostVitalsSnapshotSchema>;

export const getHostVitalsRpc = defineRpc({
  name: "adhd.vitals.snapshot",
  input: z.object({}),
  output: hostVitalsSnapshotSchema,
});

export const subscribeHostVitalsContract = defineSubscription({
  name: "adhd.vitals.subscribe",
  input: z.object({}),
  event: hostVitalsSnapshotSchema,
});
