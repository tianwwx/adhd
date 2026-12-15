import type { PluginPopoverProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { CpuCoreSample, VitalsHistoryPoint } from "../shared/vitals";
import { ADHD_PALETTE as UI } from "./palette";
import { useHostVitals } from "./vitals-store";

const MONO_FONT =
  Platform.OS === "web" ? '"JetBrains Mono", "Fira Code", ui-monospace, monospace' : "monospace";

type CpuViewMode = "grid" | "top";

function toneForPct(pct: number): string {
  if (pct >= 90) return UI.peak;
  if (pct >= 75) return UI.warn;
  return UI.accent;
}

function envelopeToneForPct(pct: number): string {
  if (pct >= 90) return UI.peakSoft;
  if (pct >= 75) return UI.warnSoft;
  return UI.accentEnvelope;
}

function heatFillForCore(pct: number): string {
  if (pct >= 90) return UI.heat[6];
  if (pct >= 75) return UI.heat[5];
  if (pct >= 55) return UI.heat[4];
  if (pct >= 35) return UI.heat[3];
  if (pct >= 18) return UI.heat[2];
  if (pct >= 6) return UI.heat[1];
  return UI.heat[0];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const decimals = value >= 100 || unit === 0 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[unit]}`;
}

function formatRateCompact(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec < 1024) {
    return `${Math.max(0, Math.round(bytesPerSec))}B`;
  }
  if (bytesPerSec < 1024 * 1024) {
    return `${Math.round(bytesPerSec / 1024)}K`;
  }
  if (bytesPerSec < 1024 * 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)}M`;
  }
  return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(1)}G`;
}

function formatUptime(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function pickGridColumns(coreCount: number): number {
  if (coreCount <= 4) return coreCount;
  if (coreCount <= 8) return 4;
  if (coreCount <= 32) return 8;
  if (coreCount <= 72) return 12;
  return 16;
}

function chunkRows<T>(items: readonly T[], cols: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }
  return rows;
}

function Sparkline({ history }: { history: readonly VitalsHistoryPoint[] }) {
  const points = history.slice(-40);
  const padCount = Math.max(0, 40 - points.length);

  return (
    <View
      style={{
        height: 36,
        borderRadius: 5,
        backgroundColor: UI.surface,
        borderWidth: 1,
        borderColor: UI.border,
        paddingHorizontal: 5,
        paddingVertical: 4,
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 2,
      }}
    >
      {Array.from({ length: padCount }).map((_, i) => (
        <View
          key={`pad-${i}`}
          style={{
            flex: 1,
            height: 2,
            borderRadius: 1,
            backgroundColor: UI.track,
          }}
        />
      ))}
      {points.map((pt, i) => {
        const avgH = Math.max(2, Math.round((pt.cpuAvgPct / 100) * 26));
        const peakH = Math.max(avgH, Math.round((pt.cpuPeakPct / 100) * 26));
        const avgColor = toneForPct(pt.cpuAvgPct);
        const peakColor = envelopeToneForPct(pt.cpuPeakPct);

        return (
          <View
            key={`${pt.ts}-${i}`}
            style={{
              flex: 1,
              height: 26,
              justifyContent: "flex-end",
              position: "relative",
            }}
          >
            {/* Peak single-core envelope behind average */}
            <View
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                height: peakH,
                borderRadius: 1,
                backgroundColor: peakColor,
              }}
            />
            {/* Aggregate average foreground bar */}
            <View
              style={{
                height: avgH,
                borderRadius: 1,
                backgroundColor: avgColor,
              }}
            />
          </View>
        );
      })}
    </View>
  );
}

function CoreHeatmapGrid({
  cores,
  peakCoreId,
}: {
  cores: readonly CpuCoreSample[];
  peakCoreId: number;
}) {
  const cols = pickGridColumns(cores.length);
  const rows = useMemo(() => chunkRows(cores, cols), [cores, cols]);
  const showNumbers = cores.length <= 16;
  const cellHeight = cores.length <= 16 ? 24 : cores.length <= 32 ? 15 : 12;

  return (
    <View
      style={{
        padding: 7,
        borderRadius: 6,
        backgroundColor: UI.surface,
        borderWidth: 1,
        borderColor: UI.border,
        gap: 3,
      }}
    >
      {rows.map((row, rowIdx) => (
        <View key={rowIdx} style={{ flexDirection: "row", gap: 3 }}>
          {row.map((core) => {
            const isPeak = core.id === peakCoreId && core.usagePct >= 15;
            const fill = heatFillForCore(core.usagePct);
            const pctInt = Math.round(core.usagePct);
            const brightTile = core.usagePct >= 55;

            return (
              <View
                key={core.id}
                accessibilityLabel={`Core ${core.id}: ${pctInt}%`}
                style={{
                  flex: 1,
                  height: cellHeight,
                  borderRadius: 3,
                  backgroundColor: fill,
                  borderWidth: 1,
                  borderColor: isPeak ? UI.fg : "rgba(255,255,255,0.04)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {showNumbers ? (
                  <Text
                    style={{
                      fontSize: 9.5,
                      fontWeight: "700",
                      fontFamily: MONO_FONT,
                      color: brightTile ? UI.accentFg : UI.secondary,
                    }}
                  >
                    {pctInt}
                  </Text>
                ) : null}
              </View>
            );
          })}
          {/* Fill trailing slots so the last row aligns cleanly */}
          {row.length < cols
            ? Array.from({ length: cols - row.length }).map((_, i) => (
                <View key={`empty-${i}`} style={{ flex: 1, height: cellHeight }} />
              ))
            : null}
        </View>
      ))}
    </View>
  );
}

function TopCoresList({ cores }: { cores: readonly CpuCoreSample[] }) {
  const topCores = useMemo(
    () => [...cores].sort((a, b) => b.usagePct - a.usagePct).slice(0, 6),
    [cores],
  );

  return (
    <View
      style={{
        padding: 8,
        borderRadius: 6,
        backgroundColor: UI.surface,
        borderWidth: 1,
        borderColor: UI.border,
        gap: 6,
      }}
    >
      {topCores.map((core) => {
        const pct = Math.round(core.usagePct);
        const barColor = toneForPct(core.usagePct);
        return (
          <View key={core.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              style={{
                width: 30,
                fontSize: 10.5,
                fontFamily: MONO_FONT,
                color: UI.muted,
              }}
            >
              C{String(core.id).padStart(2, "0")}
            </Text>
            <View
              style={{
                flex: 1,
                height: 6,
                borderRadius: 3,
                backgroundColor: UI.track,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  width: `${Math.max(pct > 0 ? 3 : 0, pct)}%`,
                  height: "100%",
                  borderRadius: 3,
                  backgroundColor: barColor,
                }}
              />
            </View>
            <Text
              style={{
                width: 36,
                textAlign: "right",
                fontSize: 10.5,
                fontWeight: "600",
                fontFamily: MONO_FONT,
                color: core.usagePct >= 75 ? barColor : UI.fg,
              }}
            >
              {pct}%
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export function HostVitalsPopover({ close, layout }: PluginPopoverProps) {
  const { snapshot, error } = useHostVitals();
  const [cpuView, setCpuView] = useState<CpuViewMode>("grid");

  if (!snapshot) {
    return (
      <View
        testID="adhd-todo-panel"
        style={{
          width: layout.compact ? undefined : 340,
          backgroundColor: UI.canvas,
          padding: 16,
          gap: 6,
        }}
      >
        <Text style={{ fontSize: 12, color: error ? UI.peak : UI.muted, fontFamily: MONO_FONT }}>
          {error ?? "Sampling host vitals…"}
        </Text>
      </View>
    );
  }

  const { cpu, memory, disks, network, history } = snapshot;
  const cpuAvgInt = Math.round(cpu.avgPct);
  const cpuPeakInt = Math.round(cpu.peakCorePct);
  const memInt = Math.round(memory.usedPct);
  const loadRatioTone = cpu.loadRatio >= 1.25 ? UI.peak : cpu.loadRatio >= 0.85 ? UI.warn : UI.secondary;

  return (
    <View
      testID="adhd-todo-panel"
      style={{
        width: layout.compact ? undefined : 356,
        maxHeight: 680,
        backgroundColor: UI.canvas,
      }}
    >
      {/* Header */}
      <View
        style={{
          paddingHorizontal: 12,
          paddingVertical: 9,
          borderBottomWidth: 1,
          borderBottomColor: UI.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text
              numberOfLines={1}
              style={{ fontSize: 13, fontWeight: "700", color: UI.fg, letterSpacing: -0.2 }}
            >
              {snapshot.hostname}
            </Text>
            <View
              style={{
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 4,
                backgroundColor: UI.accentSoft,
              }}
            >
              <Text style={{ fontSize: 10, fontFamily: MONO_FONT, color: UI.secondary }}>
                {cpu.coreCount}c
              </Text>
            </View>
          </View>
          <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: UI.muted }}>
            {snapshot.platform}/{snapshot.arch} · up {formatUptime(snapshot.uptimeSec)}
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close host vitals"
          onPress={close}
          style={{ padding: 5, borderRadius: 5 }}
        >
          <Icon name="X" size={14} color={UI.muted} />
        </Pressable>
      </View>

      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 12, gap: 10 }}>
        {/* Multi-Core CPU Section */}
        <View style={{ gap: 8 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <Text style={{ fontSize: 11, fontWeight: "700", color: UI.muted, fontFamily: MONO_FONT }}>
                CPU
              </Text>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "700",
                  color: toneForPct(cpu.avgPct),
                  fontFamily: MONO_FONT,
                }}
              >
                {cpuAvgInt}%
              </Text>
              <Text
                style={{
                  fontSize: 10.5,
                  fontFamily: MONO_FONT,
                  color: cpu.peakCorePct >= 75 ? toneForPct(cpu.peakCorePct) : UI.secondary,
                }}
              >
                peak C{String(cpu.peakCoreId).padStart(2, "0")} {cpuPeakInt}%
              </Text>
            </View>

            {/* Precision Craft Segmented Toggle: Grid | Top */}
            <View
              style={{
                flexDirection: "row",
                padding: 2,
                gap: 2,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: UI.border,
                backgroundColor: UI.canvas,
              }}
            >
              {(
                [
                  ["grid", "Grid"],
                  ["top", "Top"],
                ] as const
              ).map(([mode, label]) => {
                const active = cpuView === mode;
                return (
                  <Pressable
                    key={mode}
                    accessibilityRole="button"
                    onPress={() => setCpuView(mode)}
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2.5,
                      borderRadius: 4,
                      backgroundColor: active ? UI.accent : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: active ? "700" : "500",
                        fontFamily: MONO_FONT,
                        color: active ? UI.accentFg : UI.muted,
                      }}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Multi-core summary strip */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 6,
            }}
          >
            <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: UI.muted }}>
              hot {cpu.busyCoreCount}/{cpu.coreCount}
              {cpu.ioWaitPct >= 0.5 ? ` · iowait ${cpu.ioWaitPct.toFixed(1)}%` : ""}
            </Text>
            <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: loadRatioTone }}>
              load {cpu.loadRatio.toFixed(2)}x ({cpu.loadAvg[0].toFixed(1)} {cpu.loadAvg[1].toFixed(1)} {cpu.loadAvg[2].toFixed(1)})
            </Text>
          </View>

          {cpuView === "grid" ? (
            <CoreHeatmapGrid cores={cpu.cores} peakCoreId={cpu.peakCoreId} />
          ) : (
            <TopCoresList cores={cpu.cores} />
          )}

          {/* 2-minute avg + peak sparkline */}
          <View style={{ gap: 3 }}>
            <Sparkline history={history} />
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ fontSize: 9.5, fontFamily: MONO_FONT, color: UI.muted }}>
                2m history · solid avg / faint peak core
              </Text>
              <Text style={{ fontSize: 9.5, fontFamily: MONO_FONT, color: UI.muted }}>now</Text>
            </View>
          </View>
        </View>

        {/* Hairline Divider */}
        <View style={{ height: 1, backgroundColor: UI.border }} />

        {/* Memory Section */}
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
            <Text style={{ fontSize: 11, fontWeight: "700", color: UI.muted, fontFamily: MONO_FONT }}>
              MEMORY
            </Text>
            <Text style={{ fontSize: 11, fontFamily: MONO_FONT, color: UI.fg }}>
              {formatBytes(memory.usedBytes)} / {formatBytes(memory.totalBytes)}{" "}
              <Text style={{ color: toneForPct(memory.usedPct), fontWeight: "700" }}>{memInt}%</Text>
            </Text>
          </View>
          <View
            style={{
              height: 5,
              borderRadius: 3,
              backgroundColor: UI.track,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                width: `${Math.max(memInt > 0 ? 2 : 0, memInt)}%`,
                height: "100%",
                borderRadius: 3,
                backgroundColor: toneForPct(memory.usedPct),
              }}
            />
          </View>
          {memory.swapTotalBytes > 0 ? (
            <Text style={{ fontSize: 10, fontFamily: MONO_FONT, color: UI.muted }}>
              swap {formatBytes(memory.swapUsedBytes)} / {formatBytes(memory.swapTotalBytes)}
            </Text>
          ) : null}
        </View>

        {/* Disks Section */}
        {disks.length > 0 ? (
          <>
            <View style={{ height: 1, backgroundColor: UI.border }} />
            <View style={{ gap: 7 }}>
              <Text style={{ fontSize: 11, fontWeight: "700", color: UI.muted, fontFamily: MONO_FONT }}>
                STORAGE{disks.length > 1 ? ` (${disks.length})` : ""}
              </Text>
              {disks.map((disk) => {
                const pct = Math.round(disk.usedPct);
                return (
                  <View key={disk.mount} style={{ gap: 4 }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                      <Text style={{ fontSize: 11, fontFamily: MONO_FONT, color: UI.secondary }}>
                        {disk.mount}
                      </Text>
                      <Text style={{ fontSize: 10.5, fontFamily: MONO_FONT, color: UI.fg }}>
                        {formatBytes(disk.usedBytes)} / {formatBytes(disk.totalBytes)}{" "}
                        <Text style={{ color: toneForPct(disk.usedPct), fontWeight: "700" }}>{pct}%</Text>
                      </Text>
                    </View>
                    <View
                      style={{
                        height: 4,
                        borderRadius: 2,
                        backgroundColor: UI.track,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          width: `${Math.max(pct > 0 ? 2 : 0, pct)}%`,
                          height: "100%",
                          borderRadius: 2,
                          backgroundColor: toneForPct(disk.usedPct),
                        }}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        ) : null}

        {/* Network Section */}
        {network.available ? (
          <>
            <View style={{ height: 1, backgroundColor: UI.border }} />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 11, fontWeight: "700", color: UI.muted, fontFamily: MONO_FONT }}>
                NETWORK
              </Text>
              <Text style={{ fontSize: 11, fontFamily: MONO_FONT, color: UI.secondary }}>
                ↓ {formatBytes(network.rxBytesPerSec)}/s  ·  ↑ {formatBytes(network.txBytesPerSec)}/s
              </Text>
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

/**
 * Compact Precision Craft host vitals strip anchored in Paseo's sidebar footer.
 * Surfaces aggregate CPU%, hot single-core peak saturation, memory %, disk %, and network rate.
 */
export function HostVitalsFooterItem({ openPopover }: PluginSidebarItemProps) {
  const { snapshot } = useHostVitals();

  const hottestDisk = useMemo(() => {
    if (!snapshot || snapshot.disks.length === 0) return null;
    return snapshot.disks.reduce((best, d) => (d.usedPct > best.usedPct ? d : best), snapshot.disks[0]);
  }, [snapshot]);
  const cpuAvg = snapshot ? Math.round(snapshot.cpu.avgPct) : null;
  const cpuPeak = snapshot ? Math.round(snapshot.cpu.peakCorePct) : null;
  const showPeakTag =
    snapshot !== null &&
    snapshot.cpu.coreCount > 1 &&
    snapshot.cpu.peakCorePct >= 75 &&
    snapshot.cpu.peakCorePct - snapshot.cpu.avgPct >= 25;
  const memPct = snapshot ? Math.round(snapshot.memory.usedPct) : null;
  const diskPct = hottestDisk ? Math.round(hottestDisk.usedPct) : null;

  return (
    <Pressable
      testID="adhd-todo-panel"
      accessibilityRole="button"
      accessibilityLabel="Open host vitals"
      onPress={() => openPopover(HostVitalsPopover)}
      style={({ pressed }) => ({
        marginHorizontal: 8,
        marginVertical: 4,
        paddingHorizontal: 9,
        paddingVertical: 7,
        borderRadius: 6,
        backgroundColor: pressed ? UI.surfaceHover : UI.surface,
        borderWidth: 1,
        borderColor: UI.border,
        gap: 6,
      })}
    >
      {/* Top metrics line */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 3 }}>
            <Text style={{ fontSize: 10, fontFamily: MONO_FONT, color: UI.muted }}>CPU</Text>
            <Text
              style={{
                fontSize: 11,
                fontWeight: "700",
                fontFamily: MONO_FONT,
                color: cpuAvg !== null ? toneForPct(cpuAvg) : UI.muted,
              }}
            >
              {cpuAvg !== null ? `${cpuAvg}%` : "--"}
            </Text>
            {showPeakTag && cpuPeak !== null ? (
              <Text
                style={{
                  fontSize: 9.5,
                  fontWeight: "700",
                  fontFamily: MONO_FONT,
                  color: toneForPct(cpuPeak),
                }}
              >
                ↑{cpuPeak}
              </Text>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 3 }}>
            <Text style={{ fontSize: 10, fontFamily: MONO_FONT, color: UI.muted }}>MEM</Text>
            <Text
              style={{
                fontSize: 11,
                fontWeight: "700",
                fontFamily: MONO_FONT,
                color: memPct !== null ? toneForPct(memPct) : UI.muted,
              }}
            >
              {memPct !== null ? `${memPct}%` : "--"}
            </Text>
          </View>

          {diskPct !== null ? (
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 3 }}>
              <Text style={{ fontSize: 10, fontFamily: MONO_FONT, color: UI.muted }}>DSK</Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  fontFamily: MONO_FONT,
                  color: diskPct >= 80 ? toneForPct(diskPct) : UI.secondary,
                }}
              >
                {diskPct}%
              </Text>
            </View>
          ) : null}
        </View>

        {snapshot?.network.available ? (
          <Text
            numberOfLines={1}
            style={{ fontSize: 9.5, fontFamily: MONO_FONT, color: UI.muted }}
          >
            ↓{formatRateCompact(snapshot.network.rxBytesPerSec)} ↑{formatRateCompact(snapshot.network.txBytesPerSec)}
          </Text>
        ) : null}
      </View>

      {/* Dual micro-bars: CPU (with peak core tick) + MEM */}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <View
          style={{
            flex: 1,
            height: 3,
            borderRadius: 2,
            backgroundColor: UI.track,
            overflow: "hidden",
            position: "relative",
          }}
        >
          {cpuPeak !== null && cpuPeak > (cpuAvg ?? 0) ? (
            <View
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: `${cpuPeak}%`,
                backgroundColor: envelopeToneForPct(cpuPeak),
              }}
            />
          ) : null}
          <View
            style={{
              width: `${Math.max((cpuAvg ?? 0) > 0 ? 2 : 0, cpuAvg ?? 0)}%`,
              height: "100%",
              backgroundColor: cpuAvg !== null ? toneForPct(cpuAvg) : UI.muted,
            }}
          />
        </View>

        <View
          style={{
            flex: 1,
            height: 3,
            borderRadius: 2,
            backgroundColor: UI.track,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${Math.max((memPct ?? 0) > 0 ? 2 : 0, memPct ?? 0)}%`,
              height: "100%",
              backgroundColor: memPct !== null ? toneForPct(memPct) : UI.muted,
            }}
          />
        </View>
      </View>
    </Pressable>
  );
}
