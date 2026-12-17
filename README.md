# ADHD

A lightweight [Paseo](https://paseo.sh) plugin built for keeping your train of thought across long AI coding sessions.

## Features

- **Highlight & Bookmark (`Desktop & Web`)**: Select any text in an AI response to pop up a minimal bookmark button, attach a note/comment (`Ctrl/Cmd + Enter`), and pin it to your sidebar.
- **Sidebar `Todo` Tab (`Ctrl+Shift+L` / `Cmd+Shift+L`)**: Lives right next to **Files** and **Changes** in Paseo's Explorer sidebar with **Here** / **All** workspace filters, **Open** / **Done** tabs, inline editing, and completion toggles.
- **Jump Back & Highlight**: Click any saved quote or **Open** to reopen the exact agent conversation, smoothly scroll to the referenced passage, and briefly highlight it.
- **Quote Into Composer**: One-click **Quote** inserts the referenced snippet and your note into the composer to follow up immediately.
- **Model-Agnostic `/btw` & `/ask` Side Questions**:
  - **`/btw <question>`** (*This chat*): Streams a read-only answer using the current chat's recent context into a dismissible Precision Craft card—without interrupting or polluting the main thread—with options to **Add to composer**, **Send to chat**, or **Bookmark**.
  - **`/ask <question>`** (*No context*): Streams a standalone answer with zero chat or workspace context (with current local date/time awareness) for quick random questions.
  - Toggle **`[ This chat | No context ]`** directly in the card header (or press `Tab` in prompt mode).
- **Task Progress & Activity Tracker**: Distinguishes **Running Code (`EXEC`)** from **Generating Tokens (`TOKENS`)** and **Reasoning (`THINK`)**, with live elapsed timer, percentage bar, and ETA countdown updated by agents via the injected `adhd_report_progress` tool. Supports two selectable placements:
  - **Composer Pill (Native · Default)**: Renders inside Paseo's native composer bar across Desktop, Web, and Mobile with a click-to-expand detail popover.
  - **Above Composer (Right-Aligned Capsule)**: Renders a right-aligned split-pill status capsule opposite Paseo's diff pill on Desktop/Web.
- **Multi-Core Host Vitals Footer**: Compact Precision Craft telemetry strip in the sidebar footer showing aggregate CPU%, hot single-core peak saturation (`↑`), memory %, mounted storage %, and live network rate—click to open an adaptive per-core heatmap grid (`Grid | Top`), 2-minute avg+peak sparkline, normalized load ratio, and all mounted disks.
- **Modular Settings (`Settings → Plugins → ADHD`)**: Independently toggle Bookmarks & Selection Capture, `/btw` & `/ask`, Multi-Core Host Vitals, and Task Progress Tracker live without restarting Paseo, and switch progress indicator placement on the fly.
- **Daemon-Backed Persistence & Live Sync**: Stored atomically in `~/.paseo/plugin-data/adhd/todos.json` and synced live across clients.

## Installation

Requires **Paseo `>= 0.17.6`** with plugins enabled on your daemon.

```bash
npm install
npm run typecheck
paseo plugin install "$(pwd)"
```

After making changes locally:

```bash
paseo plugin reload adhd
```

## License

MIT — see [`LICENSE`](./LICENSE).
