# PushPull

**git, without the friction.** — A fast, lightweight (**3.97 MB**), multi-account Git & GitHub desktop client built with **Tauri v2**, **Rust**, **React 19**, and **TypeScript**.

## Global Comparison (Ranked)

| Criteria | **#1 Fork** | **#2 Sublime Merge** | **#3 PushPull (v6.0)** | **#4 Gitilla** | **#5 GitKraken** | **#6 GitHub Desktop** | **#7 Sourcetree** |
|---|---|---|---|---|---|---|---|
| **Price & License** | Paid one-time | Paid / eval | Free / OSS | Free & OSS (GPL-3.0) | Freemium / sub | Free & OSS (MIT) | Free (proprietary) |
| **Runtime / Engine** | Native | Native C++ | **Tauri 2 + Rust** | **Tauri 2 + Rust** | Electron | Electron | Native (.NET / macOS) |
| **Binary / Installer** | ~40–65 MB | ~15–25 MB | **3.97 MB** | 3.9–6.0 MB | ~120–180 MB | ~80–130 MB | ~30–60 MB |
| **Platforms** | Win, macOS | Win, macOS, Linux | **CI ready** (Win/macOS/Linux) | Win, macOS, Linux | Win, macOS, Linux | Win, macOS (Linux fork) | Win, macOS |
| **Telemetry / Account** | None | None | **Zero telemetry**, `gh` CLI | Zero telemetry | Account required | Optional | Atlassian prompt |
| **Parallel Multi-Account GH** | Manual | Manual | **Best-in-class (`GH_TOKEN` + auto email fix)** | Single CLI context | Paid / manual | Single account | Manual tokens |
| **Multi-Repo + Bulk Ops** | Tabs | Tabs | **Best-in-class (mtime sort + tabs + Bulk)** | Tabs | Workspaces (paid) | Single dropdown | Tabs |
| **Commit Graph** | Yes | Yes | **Yes (mirrored L/R, WIP row, DnD)** | Yes (WIP row, date divs) | Yes | Basic list | Yes |
| **Line-Level Staging** | Yes | Yes | **Yes (line + hunk + hatch)** | Yes (inline, split, hunk) | Yes | Line (no split) | Yes |
| **Conflict Resolver** | Yes | Yes (3-way) | **Yes (stepper + A/B/Both/Neither + live)** | Yes (A/B + live output) | Yes (paid) | External | External |
| **Rich Binary / Doc Diffs** | Images | Images | **PDF + Office XML + Images** | Standard | Images | Images | Images |
| **PRs / Issues / Actions** | No full suite | None | **Full PR + Issues + Jobs/Steps/Retry** | 4 forges + DAG | Paid/integrations | Basic PR | Basic |
| **Workflows & Release Train** | Custom cmds | Custom cmds | **Yes (`.pushpull/workflows.json` + SemVer)** | Yes (`.gitilla/workflows.json`) | No | No | Custom actions |
| **Interactive `git bisect`** | No | No | **Yes (inline bar)** | Yes | No | No | No |
| **Commit Flags & Smart Gen** | Yes | Yes | **Yes (`Amend`, `Skip hooks`, `-S`, `Generate`)** | Yes (AI `Generate`) | Yes (AI paid) | Amend only | Partial |
| **Themes & Built-in Guide** | Light + Dark | Light + Dark | **Light + Dark + 6 accents + Git Guide** | Dark-focused | Themes | Light + Dark | Light + Dark |

## Highlights

- **Parallel multi-account GitHub support**: Manage unlimited personal, work, and client accounts side by side with in-memory per-account `GH_TOKEN` injection, per-repo account overrides, and automatic identity-mismatch detection with 1-click fix.
- **Real-time multi-repo command center**: All-drive auto-discovery with relocation healing, live activity sorting (latest commit or uncommitted file mtime), pinned repos, quick multi-repo open tabs, and full-screen **Bulk Fetch / Pull / Push**.
- **Dedicated browser-free GitHub workspaces**:
  - **Pull Requests**: `Overview` (description, inline edit, mark ready, merge method picker, close/reopen, live CI checks, conversation + post comment) and `Files Changed` (per-file diff + full PR diff).
  - **Issues**: Browse, filter, create, comment, close/reopen.
  - **Actions**: Pipeline job cards with step-by-step checklists, inline failed logs, **Retry Failed**, **Cancel**, and **Copy Log**.
- **Precision diffing & visual Git**:
  - **Line-level & hunk-level staging/discard**, syntax highlighting, word-level diffs, and diagonal-hatched empty split-diff slots.
  - **Rich binary diffs**: Side-by-side images, embedded PDF viewer, and Office XML (`.docx`, `.pptx`, `.xlsx`, `.odt`, `.odp`, `.ods`) text extraction diffs.
  - **Interactive commit graph**: Virtualized multi-lane SVG swimlanes (left or **mirrored right**), `WIP` working directory row, **drag-and-drop commit actions** (`Cherry-pick`, `Rebase onto`, `Merge`, `Soft reset`), visual **`↑` unpushed indicators**, and inline **`git bisect`**.
  - **3-pane conflict resolver**: Conflict stepper (`Conflict 1 of N`, `Next open`), `Take A / B / Both / Neither`, and live editable Result pane.
- **Reusable Workflows & Release Train**: Built-in SemVer (`Patch` / `Minor` / `Major`) tag & push workflow with **Dry Run** mode, plus custom `.pushpull/workflows.json` support.
- **Safety & ergonomics**: Multi-step reflog-backed **Undo / Redo** (`Ctrl+Z` / `Ctrl+Shift+Z`) with pushed-history guardrails, `Skip hooks` (`--no-verify`), `Signed` (`-S`), offline **`Generate`** commit summary, **Light & Dark themes + 6 live accent colors**, zoom-aware custom tooltips, full-screen **Settings / Guide / Bulk**, **`Ctrl+Shift+P` Command Palette**, split **`Push origin [1 ↑]` / `Fetch origin`** button, and live shimmer progress indicators.
- **Offline typography & fast startup**: Code-split frontend (`376 kB` initial JS chunk via `React.lazy`), bundled `Instrument Sans` & `Geist Mono`, native `notify` file watcher, and `CREATE_NO_WINDOW` on all background subprocesses.

## Tech Stack

- **Backend**: Rust, Tauri v2 (`spawn_blocking`, `tray-icon`), `rayon`, `walkdir`, `notify`, `base64`, `trash`
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, `lucide-react`
- **CLI integration**: `git` and `gh` (`CREATE_NO_WINDOW` on Windows)
- **Cross-platform CI**: GitHub Actions release matrix (`.github/workflows/release.yml`) for Windows, macOS (ARM64 + x64), and Linux with `SHA256SUMS.txt`

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+P` | Open Quick Command Palette |
| `Ctrl+K` / `Ctrl+P` | Open repository switcher |
| `Ctrl+B` | Open branch switcher |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Multi-step Undo / Redo (with pushed-history guardrail) |
| `Ctrl+Enter` | Commit selected files |
| `Ctrl+Shift+A` | Open in VS Code |
| `Ctrl+Shift+F` | Show in Explorer |
| `Ctrl+Shift+T` | Open PowerShell terminal |
| `Ctrl+Shift+G` | Open on GitHub |
| `Ctrl+Plus` / `Ctrl+Minus` / `Ctrl+0` | Zoom UI in / out / reset (`60%–200%`) |
| `↑` / `↓` or `j` / `k`, `[` / `]` | Navigate & auto-scroll files, commits, and PRs |
| `/` | Focus filter input in active pane |
| `F5` | Refresh all repositories |

## Build from Source

```powershell
pnpm install
.\node_modules\.bin\tsc.cmd --noEmit
.\node_modules\.bin\vite.cmd build
cd src-tauri
cargo build --release --features tauri/custom-protocol
```

The release binary is output to `src-tauri/target/release/git-radar.exe` (**~3.97 MB**).
