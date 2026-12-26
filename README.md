# PushPull

Fast, lightweight multi-account Git and GitHub desktop client for Windows built with Tauri v2, Rust, and React.

## Highlights

- **Parallel multi-account GitHub support**: Manage personal and company accounts side by side with in-memory per-account `GH_TOKEN` injection (no global `gh auth switch` needed). SSH alias remotes work natively via `~/.ssh/config`.
- **All-drive auto-discovery and relocation healing**: Automatically finds local Git repositories across drives and user folders, including worktrees and submodules. If a folder moves on disk, pins and selection heal automatically.
- **Instant boot**: Hydrates cached repos, identity, and active repo state on frame 1 (zero blocking subprocesses), running all 38 Tauri commands asynchronously off the main thread via `spawn_blocking`.
- **Complete daily workflow**: Checked-by-default commit selection (`stage_files` strictly stages only checked files), master indeterminate checkbox, `Conflicts` (`Ours` / `Theirs` / `Open in VS Code`), live merge and rebase banners (`Continue` / `Abort`), branch merge, clickable remote branch tracking, diverged pull recovery (`Pull & Merge`), Recycle Bin discard for untracked files, amend with force-with-lease confirmation, root-commit-safe undo, and bulk fetch/pull/push.
- **3-column History and Split Diff**: Commits list, changed files list (with merge commit `-m --first-parent` support), commit header with body and stats, and a virtualized `Unified | Split` diff viewer.
- **Offline typography**: Bundled `Instrument Sans` and `Geist Mono` fonts with a minimal dark emerald theme.

## Tech Stack

- **Backend**: Rust, Tauri v2 (async `spawn_blocking`), `rayon`, `walkdir`, `trash`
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
| `F5` | Refresh repositories |

## Build from Source

```powershell
pnpm install
.\node_modules\.bin\vite.cmd build
cd src-tauri
cargo test --lib
cargo build --release --features tauri/custom-protocol
```

The release binary is output to `src-tauri/target/release/git-radar.exe` (around 3.5 MB).
