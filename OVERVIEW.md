# ADHD

Keep your train of thought across long AI coding sessions without cluttering your chat.

## What It Does

- **Bookmark AI Snippets**: Highlight any text in an AI response on Paseo Desktop or Web, click the bookmark icon, and jot down a note (`Ctrl/Cmd + Enter` to save).
- **Sidebar `Todo` Tab (`Ctrl+Shift+L` / `Cmd+Shift+L`)**: Lives alongside **Files** and **Changes** in the workspace Explorer sidebar. Click any saved quote or **Open** to jump back to that conversation and highlight the exact passage, or click **Quote** to bring it straight into the composer.
- **`/btw <question>` (This chat)**: Streams a read-only side answer using your active chat's recent context into a dismissible card without touching the main thread, with options to add it back into the original chat's context.
- **`/ask <question>` (No context)**: Ask quick standalone questions with zero chat or workspace context in the same dismissible card.
- **`/todo <note>`**: Quickly pin a standalone reminder from any chat.
- **Task Progress & Activity Tracker**: Distinguishes running code (`EXEC`) from token streaming (`TOKENS`) and reasoning (`THINK`), with live `%` and ETA reporting via `adhd_report_progress` in either Paseo's native Composer Pill (default) or a right-aligned capsule above the composer.
- **Multi-Core Host Vitals**: Compact sidebar footer telemetry strip with a per-core heatmap popover, 2-minute sparkline, and mounted disk usage.
- **Per-Feature Settings**: Enable or disable any module live in **Settings → Plugins → ADHD**.
