import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import {
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import {
  type AdhdSettings,
  adhdSettings,
  DEFAULT_ADHD_SETTINGS,
  type ProgressPosition,
} from "../shared/settings";
import { getAdhdSettings, setAdhdSettings } from "./settings-store";

const PROGRESS_POSITION_OPTIONS: readonly { label: string; value: ProgressPosition }[] = [
  { label: "Composer Pill (Native · Default)", value: "composer-pill" },
  { label: "Above Composer (Right-Aligned Capsule)", value: "above-composer" },
];

export function AdhdSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(adhdSettings);
  const toast = useToast();

  const [values, setValues] = useState<AdhdSettings>(() => getAdhdSettings());
  const pendingSaveRef = useRef<AdhdSettings | null>(null);
  const savingRef = useRef(false);
  const revisionRef = useRef<string | null>(null);

  if (settings.status === "ready") {
    revisionRef.current = settings.revision;
  }

  useEffect(() => {
    if (settings.status === "ready" && !savingRef.current && !pendingSaveRef.current) {
      setValues(settings.values);
      setAdhdSettings(settings.values);
    }
  }, [settings.status, settings.status === "ready" ? settings.values : null]);

  const flushSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      while (pendingSaveRef.current) {
        const next = pendingSaveRef.current;
        pendingSaveRef.current = null;
        const rev = revisionRef.current;
        if (rev === null) {
          await settings.reload();
          break;
        }
        const ok = await settings.save(next, rev);
        if (!ok) {
          await settings.reload();
          break;
        }
      }
    } finally {
      savingRef.current = false;
    }
  };

  const patch = (partial: Partial<AdhdSettings>) => {
    setValues((prev) => {
      const next: AdhdSettings = { ...prev, ...partial };
      setAdhdSettings(next);
      pendingSaveRef.current = next;
      void flushSave();
      return next;
    });
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 16 : 24,
        gap: 20,
      }}
    >
      {settings.saveError ? (
        <View
          style={{
            padding: 12,
            borderRadius: 10,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.statusDanger,
          }}
        >
          <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>
            Failed to save settings: {settings.saveError}
          </Text>
        </View>
      ) : null}

      <SettingsSection title="Features">
        <SettingsCard>
          <SettingsSwitch
            label="Bookmarks & Selection Capture"
            hint="Highlight AI response text to save notes with jump-back references in the Explorer Todo tab (Ctrl+Shift+L) and /todo command."
            value={values.bookmarksEnabled}
            onValueChange={(bookmarksEnabled) => patch({ bookmarksEnabled })}
          />
          <SettingsSwitch
            label="/btw & /ask Side Questions"
            hint="Stream read-only side answers in a dismissible overlay card with [This chat | No context] toggle and add-to-chat controls."
            value={values.btwEnabled}
            onValueChange={(btwEnabled) => patch({ btwEnabled })}
          />
          <SettingsSwitch
            label="Multi-Core Host Vitals"
            hint="Compact CPU, memory, mounted storage, and network strip in the sidebar footer with a 32/64-core heatmap popover."
            value={values.vitalsEnabled}
            onValueChange={(vitalsEnabled) => patch({ vitalsEnabled })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Task Progress Tracker">
        <SettingsCard>
          <SettingsSwitch
            label="Enable Progress & Activity Indicator"
            hint="Distinguishes running code (EXEC) from streaming tokens (TOKENS) and injects the adhd_report_progress tool so agents report % and ETA on long jobs."
            value={values.progressEnabled}
            onValueChange={(progressEnabled) => patch({ progressEnabled })}
          />
          <SettingsSelect
            label="Indicator Placement"
            hint="Composer Pill uses Paseo's native composer bar (works on Desktop, Web, and Mobile). Above Composer renders a right-aligned capsule opposite the diff pill on Desktop/Web."
            value={values.progressPosition}
            options={PROGRESS_POSITION_OPTIONS}
            disabled={!values.progressEnabled}
            onValueChange={(progressPosition) => patch({ progressPosition })}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Reset">
        <SettingsCard>
          <SettingsAction
            label="Reset ADHD Settings"
            hint="Re-enable all features and restore default progress indicator placement."
            actionLabel="Reset"
            onPress={() => {
              setValues(DEFAULT_ADHD_SETTINGS);
              setAdhdSettings(DEFAULT_ADHD_SETTINGS);
              pendingSaveRef.current = null;
              void settings.reset();
              toast.show("ADHD settings reset to defaults.", { variant: "info" });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
