import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const progressPositionSchema = z.enum(["composer-pill", "above-composer"]);
export type ProgressPosition = z.infer<typeof progressPositionSchema>;

export const adhdSettingsSchema = z.object({
  bookmarksEnabled: z.boolean().default(true),
  btwEnabled: z.boolean().default(true),
  vitalsEnabled: z.boolean().default(true),
  progressEnabled: z.boolean().default(true),
  progressPosition: progressPositionSchema.default("composer-pill"),
});

export type AdhdSettings = z.infer<typeof adhdSettingsSchema>;

export const DEFAULT_ADHD_SETTINGS: AdhdSettings = {
  bookmarksEnabled: true,
  btwEnabled: true,
  vitalsEnabled: true,
  progressEnabled: true,
  progressPosition: "composer-pill",
};

export const adhdSettings = defineSettings({
  id: "adhd",
  scope: "host",
  version: 1,
  schema: adhdSettingsSchema,
});
