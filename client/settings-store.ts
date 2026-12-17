import { Platform } from "react-native";
import {
  type AdhdSettings,
  adhdSettingsSchema,
  DEFAULT_ADHD_SETTINGS,
} from "../shared/settings";

const STORAGE_KEY = "paseo.adhd.settings.v1";

function loadCachedSettings(): AdhdSettings {
  if (Platform.OS !== "web") return DEFAULT_ADHD_SETTINGS;
  try {
    const g = globalThis as unknown as {
      window?: { localStorage?: { getItem(key: string): string | null } };
    };
    const raw = g.window?.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ADHD_SETTINGS;
    const parsed = adhdSettingsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // Ignore storage read errors.
  }
  return DEFAULT_ADHD_SETTINGS;
}

function saveCachedSettings(settings: AdhdSettings): void {
  if (Platform.OS !== "web") return;
  try {
    const g = globalThis as unknown as {
      window?: { localStorage?: { setItem(key: string, value: string): void } };
    };
    g.window?.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage write errors.
  }
}

let currentSettings: AdhdSettings = loadCachedSettings();
const listeners = new Set<(settings: AdhdSettings) => void>();

export function getAdhdSettings(): AdhdSettings {
  return currentSettings;
}

export function setAdhdSettings(next: AdhdSettings): void {
  const same =
    next.bookmarksEnabled === currentSettings.bookmarksEnabled &&
    next.btwEnabled === currentSettings.btwEnabled &&
    next.vitalsEnabled === currentSettings.vitalsEnabled &&
    next.progressEnabled === currentSettings.progressEnabled &&
    next.progressPosition === currentSettings.progressPosition;
  if (same) return;

  currentSettings = next;
  saveCachedSettings(next);
  for (const listener of listeners) {
    try {
      listener(currentSettings);
    } catch {
      // Ignore individual listener errors.
    }
  }
}

export function subscribeAdhdSettings(listener: (settings: AdhdSettings) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
