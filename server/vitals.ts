import { readFile, statfs } from "node:fs/promises";
import os from "node:os";
import type {
  CpuCoreSample,
  DiskUsage,
  HostVitalsSnapshot,
  VitalsHistoryPoint,
} from "../shared/vitals";

const SAMPLE_INTERVAL_MS = 2000;
const HISTORY_LIMIT = 60;
const BUSY_CORE_THRESHOLD_PCT = 50;

interface RawCoreTicks {
  id: number;
  active: number;
  ioWait: number;
  total: number;
}

interface RawNetTotals {
  rxBytes: number;
  txBytes: number;
  timestampMs: number;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

async function readLinuxProcStat(): Promise<RawCoreTicks[] | null> {
  if (process.platform !== "linux") return null;
  try {
    const content = await readFile("/proc/stat", "utf8");
    const cores: RawCoreTicks[] = [];
    for (const line of content.split("\n")) {
      const match = /^cpu(\d+)\s+(.+)$/.exec(line);
      if (!match) continue;
      const id = Number(match[1]);
      const fields = match[2].trim().split(/\s+/).map(Number);
      // user, nice, system, idle, iowait, irq, softirq, steal
      const user = fields[0] || 0;
      const nice = fields[1] || 0;
      const sys = fields[2] || 0;
      const idle = fields[3] || 0;
      const ioWait = fields[4] || 0;
      const irq = fields[5] || 0;
      const softIrq = fields[6] || 0;
      const steal = fields[7] || 0;

      const total = user + nice + sys + idle + ioWait + irq + softIrq + steal;
      const active = total - idle - ioWait;
      cores.push({ id, active, ioWait, total });
    }
    if (cores.length > 0) {
      cores.sort((a, b) => a.id - b.id);
      return cores;
    }
    return null;
  } catch {
    return null;
  }
}

function readOsCpusTicks(): RawCoreTicks[] {
  const cpus = os.cpus();
  return cpus.map((cpu, idx) => {
    const t = cpu.times;
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    const active = total - t.idle;
    return { id: idx, active, ioWait: 0, total };
  });
}

async function readCpuTicks(): Promise<RawCoreTicks[]> {
  const linux = await readLinuxProcStat();
  if (linux) return linux;
  return readOsCpusTicks();
}

async function readMemoryStats(): Promise<{
  usedBytes: number;
  totalBytes: number;
  usedPct: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
}> {
  if (process.platform === "linux") {
    try {
      const raw = await readFile("/proc/meminfo", "utf8");
      const kv = new Map<string, number>();
      for (const line of raw.split("\n")) {
        const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s+kB/.exec(line);
        if (match) {
          kv.set(match[1], Number(match[2]) * 1024);
        }
      }
      const totalBytes = kv.get("MemTotal") ?? os.totalmem();
      const availBytes =
        kv.get("MemAvailable") ??
        (kv.get("MemFree") ?? 0) + (kv.get("Buffers") ?? 0) + (kv.get("Cached") ?? 0);
      const usedBytes = Math.max(0, totalBytes - availBytes);
      const swapTotalBytes = kv.get("SwapTotal") ?? 0;
      const swapFreeBytes = kv.get("SwapFree") ?? swapTotalBytes;
      const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
      return {
        usedBytes,
        totalBytes,
        usedPct: totalBytes > 0 ? clampPct((usedBytes / totalBytes) * 100) : 0,
        swapUsedBytes,
        swapTotalBytes,
      };
    } catch {
      // Fallback below.
    }
  }

  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  return {
    usedBytes,
    totalBytes,
    usedPct: totalBytes > 0 ? clampPct((usedBytes / totalBytes) * 100) : 0,
    swapUsedBytes: 0,
    swapTotalBytes: 0,
  };
}

const ALLOWED_DISK_FS_TYPES = new Set([
  "ext2",
  "ext3",
  "ext4",
  "xfs",
  "btrfs",
  "zfs",
  "f2fs",
  "jfs",
  "reiserfs",
  "ntfs",
  "ntfs3",
  "fuseblk",
  "exfat",
  "nfs",
  "nfs4",
  "cifs",
  "smb3",
  "ceph",
  "glusterfs",
  "lustre",
  "fuse.sshfs",
  "fuse.rclone",
  "fuse.mergerfs",
]);

const IGNORED_MOUNT_PREFIXES = [
  "/boot",
  "/snap",
  "/sys",
  "/proc",
  "/dev",
  "/run",
  "/var/lib/docker",
  "/var/lib/containerd",
  "/var/lib/kubelet",
  "/var/snap",
];

function decodeProcMountPath(raw: string): string {
  return raw
    .replace(/\\040/g, " ")
    .replace(/\\011/g, "\t")
    .replace(/\\012/g, "\n")
    .replace(/\\134/g, "\\");
}

function isIgnoredMountPath(mount: string): boolean {
  if (mount === "/") return false;
  return IGNORED_MOUNT_PREFIXES.some(
    (prefix) => mount === prefix || mount.startsWith(`${prefix}/`),
  );
}

async function discoverLinuxMountPoints(): Promise<string[]> {
  try {
    const raw = await readFile("/proc/mounts", "utf8");
    const byDevice = new Map<string, string>();

    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split(" ");
      if (parts.length < 3) continue;
      const source = parts[0];
      const mount = decodeProcMountPath(parts[1]);
      const fsType = parts[2];

      if (!ALLOWED_DISK_FS_TYPES.has(fsType)) continue;
      if (source.startsWith("/dev/loop") || source.startsWith("/dev/ram") || source.startsWith("/dev/zram")) {
        continue;
      }
      if (isIgnoredMountPath(mount)) continue;

      const existing = byDevice.get(source);
      // Prefer `/` or the shortest mount path when a device has bind mounts.
      if (!existing || mount === "/" || (existing !== "/" && mount.length < existing.length)) {
        byDevice.set(source, mount);
      }
    }

    const mounts = Array.from(byDevice.values());
    mounts.sort((a, b) => {
      if (a === "/") return -1;
      if (b === "/") return 1;
      return a.localeCompare(b);
    });
    return mounts.length > 0 ? mounts : ["/"];
  } catch {
    return ["/"];
  }
}

async function readDiskStats(): Promise<DiskUsage[]> {
  const targets =
    process.platform === "linux"
      ? await discoverLinuxMountPoints()
      : process.platform === "win32"
        ? ["C:\\"]
        : ["/", os.homedir()];

  const seenTotals = new Set<string>();
  const disks: DiskUsage[] = [];
  const ONE_GIB = 1024 * 1024 * 1024;

  for (const mount of targets) {
    try {
      const st = await statfs(mount);
      const bsize = Number(st.bsize);
      const blocks = Number(st.blocks);
      const bavail = Number(st.bavail);
      const bfree = Number(st.bfree);
      const totalBytes = blocks * bsize;
      if (totalBytes <= 0) continue;
      if (mount !== "/" && totalBytes < ONE_GIB) continue;

      const dedupeKey = `${totalBytes}:${bfree}`;
      if (seenTotals.has(dedupeKey)) continue;
      seenTotals.add(dedupeKey);

      const usedBytes = Math.max(0, (blocks - bfree) * bsize);
      const usableTotal = Math.max(usedBytes, (blocks - (bfree - bavail)) * bsize);
      const usedPct = usableTotal > 0 ? clampPct((usedBytes / usableTotal) * 100) : 0;

      disks.push({
        mount,
        usedBytes,
        totalBytes,
        usedPct,
      });
    } catch {
      // Ignore unavailable mount points.
    }
  }

  return disks;
}

const IGNORED_NET_IFACE = /^(lo|docker\d*|br-|veth|virbr|cni|flannel|kube)/i;

async function readLinuxNetTotals(): Promise<RawNetTotals | null> {
  if (process.platform !== "linux") return null;
  try {
    const raw = await readFile("/proc/net/dev", "utf8");
    let rxBytes = 0;
    let txBytes = 0;
    let counted = 0;

    for (const line of raw.split("\n").slice(2)) {
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;
      const iface = line.slice(0, colonIdx).trim();
      if (!iface || IGNORED_NET_IFACE.test(iface)) continue;
      const cols = line
        .slice(colonIdx + 1)
        .trim()
        .split(/\s+/)
        .map(Number);
      if (cols.length >= 9 && Number.isFinite(cols[0]) && Number.isFinite(cols[8])) {
        rxBytes += cols[0];
        txBytes += cols[8];
        counted += 1;
      }
    }

    if (counted === 0) return null;
    return { rxBytes, txBytes, timestampMs: Date.now() };
  } catch {
    return null;
  }
}

export class HostVitalsMonitor {
  private prevCpu: RawCoreTicks[] | null = null;
  private prevNet: RawNetTotals | null = null;
  private history: VitalsHistoryPoint[] = [];
  private latest: HostVitalsSnapshot | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sampling = false;
  private readonly listeners = new Set<(snapshot: HostVitalsSnapshot) => void>();

  private readonly hostname = os.hostname();
  private readonly platform = process.platform;
  private readonly arch = process.arch;
  private readonly cpuModel = (os.cpus()[0]?.model ?? "CPU").replace(/\s+/g, " ").trim();

  private loggedInitialDisks = false;

  async sampleNow(): Promise<HostVitalsSnapshot> {
    const [rawCpu, memory, disks, rawNet] = await Promise.all([
      readCpuTicks(),
      readMemoryStats(),
      readDiskStats(),
      readLinuxNetTotals(),
    ]);

    if (!this.loggedInitialDisks) {
      this.loggedInitialDisks = true;
      console.log(
        `[adhd] host vitals initialized: ${rawCpu.length} cores, disks=[${disks
          .map((d) => `${d.mount}:${d.usedPct}%`)
          .join(", ")}]`,
      );
    }

    const coreCount = Math.max(1, rawCpu.length);
    const cores: CpuCoreSample[] = [];
    let sumUsage = 0;
    let sumIoWait = 0;
    let peakCoreId = 0;
    let peakCorePct = 0;
    let busyCoreCount = 0;

    if (this.prevCpu && this.prevCpu.length === rawCpu.length) {
      for (let i = 0; i < rawCpu.length; i += 1) {
        const cur = rawCpu[i];
        const prev = this.prevCpu[i];
        const dTotal = Math.max(0, cur.total - prev.total);
        const dActive = Math.max(0, cur.active - prev.active);
        const dIoWait = Math.max(0, cur.ioWait - prev.ioWait);
        const usagePct = dTotal > 0 ? clampPct((dActive / dTotal) * 100) : 0;
        const ioWaitPct = dTotal > 0 ? clampPct((dIoWait / dTotal) * 100) : 0;

        cores.push({ id: cur.id, usagePct, ioWaitPct });
        sumUsage += usagePct;
        sumIoWait += ioWaitPct;
        if (usagePct >= peakCorePct) {
          peakCorePct = usagePct;
          peakCoreId = cur.id;
        }
        if (usagePct >= BUSY_CORE_THRESHOLD_PCT) {
          busyCoreCount += 1;
        }
      }
    } else {
      for (const cur of rawCpu) {
        cores.push({ id: cur.id, usagePct: 0, ioWaitPct: 0 });
      }
    }

    this.prevCpu = rawCpu;

    const avgPct = clampPct(sumUsage / coreCount);
    const ioWaitPct = clampPct(sumIoWait / coreCount);
    const loadRaw = os.loadavg();
    const loadAvg: [number, number, number] = [
      Math.round((loadRaw[0] || 0) * 100) / 100,
      Math.round((loadRaw[1] || 0) * 100) / 100,
      Math.round((loadRaw[2] || 0) * 100) / 100,
    ];
    const loadRatio = Math.round((loadAvg[0] / coreCount) * 100) / 100;

    let rxBytesPerSec = 0;
    let txBytesPerSec = 0;
    const netAvailable = rawNet !== null;
    if (rawNet && this.prevNet) {
      const elapsedSec = Math.max(0.2, (rawNet.timestampMs - this.prevNet.timestampMs) / 1000);
      rxBytesPerSec = Math.max(0, Math.round((rawNet.rxBytes - this.prevNet.rxBytes) / elapsedSec));
      txBytesPerSec = Math.max(0, Math.round((rawNet.txBytes - this.prevNet.txBytes) / elapsedSec));
    }
    this.prevNet = rawNet;

    const now = Date.now();
    this.history.push({
      ts: now,
      cpuAvgPct: avgPct,
      cpuPeakPct: peakCorePct,
      memPct: memory.usedPct,
    });
    if (this.history.length > HISTORY_LIMIT) {
      this.history.shift();
    }

    const snapshot: HostVitalsSnapshot = {
      timestamp: now,
      hostname: this.hostname,
      platform: this.platform,
      arch: this.arch,
      uptimeSec: Math.floor(os.uptime()),
      cpu: {
        coreCount,
        model: this.cpuModel,
        avgPct,
        ioWaitPct,
        peakCoreId,
        peakCorePct,
        busyCoreCount,
        cores,
        loadAvg,
        loadRatio,
      },
      memory,
      disks,
      network: {
        rxBytesPerSec,
        txBytesPerSec,
        available: netAvailable,
      },
      history: this.history.slice(),
    };

    this.latest = snapshot;
    return snapshot;
  }

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.sampling || this.listeners.size === 0) return;
      this.sampling = true;
      void this.sampleNow()
        .then((snapshot) => {
          for (const listener of this.listeners) {
            try {
              listener(snapshot);
            } catch {
              // Ignore listener errors.
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          this.sampling = false;
        });
    }, SAMPLE_INTERVAL_MS);
  }

  private stopTimerIfIdle(): void {
    if (this.listeners.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async getSnapshot(): Promise<HostVitalsSnapshot> {
    if (this.latest && Date.now() - this.latest.timestamp < SAMPLE_INTERVAL_MS) {
      return this.latest;
    }
    return this.sampleNow();
  }

  subscribe(listener: (snapshot: HostVitalsSnapshot) => void): () => void {
    this.listeners.add(listener);
    this.ensureTimer();
    return () => {
      this.listeners.delete(listener);
      this.stopTimerIfIdle();
    };
  }

  dispose(): void {
    this.listeners.clear();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
