# PushPull

Fast, lightweight multi-account Git and GitHub desktop client for Windows built with Tauri v2, Rust, and React.

## Why PushPull

| Capability | PushPull | GitHub Desktop | Fork | GitKraken |
|---|---|---|---|---|
| **Footprint** | ~3.9 MB (Tauri v2 + Rust) | ~150+ MB (Electron) | ~50 MB (Native) | ~250+ MB (Electron) |
| **Price** | Free / OSS | Free / OSS | Paid | Subscription |
| **Parallel multi-account GH** | Yes (in-memory `GH_TOKEN`) | No | Partial | Partial |
| **All-drive auto-discovery + relocation heal** | Yes | No | No | No |
| **Bulk fetch / pull / push** | Yes | No | No | No |
| **SVG commit graph (`--all`)** | Yes | No | Yes | Yes |
| **Hunk stage / unstage / discard** | Yes | Yes | Yes | Yes |
| **3-pane visual conflict resolver** | Yes | No | Yes | Yes |
| **Interactive rebase (pick/reword/squash/fixup/drop)** | Yes | Partial | Yes | Yes |
| **Conflict pre-flight (`git merge-tree`)** | Yes | No | No | No |
| **Native file watcher (zero `F5`)** | Yes (`notify`) | Focus-based | Yes | Yes |
| **Word-level + syntax + image diff** | Yes | Basic + image | Yes | Yes |
| **Blame & file history** | Yes | No | Yes | Yes |
| **In-app PRs + CI checks + squash merge** | Yes | Partial | Partial | Yes |
| **Worktrees, submodules, named stashes, reflog UI** | Yes | No | Yes | Yes |
| **System tray + background fetch** | Yes | No | No | No |

## Highlights

- **Parallel multi-account GitHub support**: Manage personal and company accounts side by side with in-memory per-account `GH_TOKEN` injection (no global `gh auth switch` needed). SSH alias remotes work natively via `~/.ssh/config`.
- **All-drive auto-discovery and relocation healing**: Automatically finds local Git repositories across drives and user folders, including worktrees and submodules. If a folder moves on disk, pins and selection heal automatically.
- **Zero-flash instant boot**: Native window starts hidden with `#0f100f` background color and critical inline CSS, revealing via `requestAnimationFrame` strictly after cached repos and active repo state hydrate on frame 1.
- **Real-time updates**: Native `notify` file watcher keeps the active repo live with zero `F5`, while `refresh_repos_batch` updates known repo badges on boot, dropdown open, and window focus. Repos sort strictly **most recently committed first** by exact commit timestamp.
- **Full visual Git suite**: Virtualized SVG swimlane commit graph (`All | HEAD`), hunk-level stage/unstage/discard, 3-pane conflict resolver (`Ours` / `Theirs` / editable `Result`), interactive rebase (`pick` / `reword` / `squash` / `fixup` / `drop` + reorder), word-level + syntax highlighting + 2-up/swipe image diff, blame & file history, branch compare (`A..B`), PR CI checks & squash merge, worktrees, submodules, named stashes with diff preview, actionable reflog recovery, Git command log drawer, and repo row right-click context menus.
- **System tray & background fetch**: Native Windows system tray icon (`Show PushPull`, `Refresh All`, `Quit`) with optional silent background fetch keeping ahead/behind badges current.
- **Offline typography**: Bundled `Instrument Sans` and `Geist Mono` fonts with a minimal dark theme.

## Tech Stack

- **Backend**: Rust, Tauri v2 (async `spawn_blocking`, `tray-icon`), `rayon`, `walkdir`, `notify`, `base64`, `trash`
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, `lucide-react`
- **CLI integration**: `git` and `gh` (`CREATE_NO_WINDOW` on all background calls)

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` / `Ctrl+P` | Open repository switcher |
| `Ctrl+B` | Open branch switcher |
| `Ctrl+Enter` | Commit selected files |
| `Ctrl+Shift+A` | Open in VS Code |
| `Ctrl+Shift+F` | Show in Explorer |
| `Ctrl+Shift+T` | Open PowerShell terminal |
| `Ctrl+Shift+G` | Open on GitHub |
| `Ctrl+Plus` / `Ctrl+Minus` / `Ctrl+0` | Zoom UI in / out / reset |
| `F5` | Refresh repositories |

## Build from Source

```powershell
pnpm install
.\node_modules\.bin\vite.cmd build
cd src-tauri
cargo test --lib
cargo build --release --features tauri/custom-protocol
```

The release binary is output to `src-tauri/target/release/git-radar.exe` (around 3.8 MB).
