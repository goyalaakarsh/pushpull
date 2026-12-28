import React, { useMemo, useState } from "react";
import { BookOpen, Check, Copy, Search } from "lucide-react";

interface FlagDoc {
  flag: string;
  desc: string;
}

interface CheatEntry {
  category: string;
  cmd: string;
  summary: string;
  flags: FlagDoc[];
}

const CHEAT_DATA: CheatEntry[] = [
  // Basics
  {
    category: "Basics",
    cmd: "git status -s -b",
    summary: "Compact overview of branch tracking and modified/untracked files.",
    flags: [
      { flag: "-s / --short", desc: "One line per file with XY status codes (M/A/D/U/??)." },
      { flag: "-b / --branch", desc: "Shows current branch and ahead/behind count vs remote." },
      { flag: "-uall", desc: "Lists individual untracked files inside new folders." },
    ],
  },
  {
    category: "Basics",
    cmd: "git add -p",
    summary: "Interactively stage specific hunks instead of whole files.",
    flags: [
      { flag: "-p / --patch", desc: "Prompts y/n/s/e for each changed hunk." },
      { flag: "-A / --all", desc: "Stages new, modified, and deleted files everywhere." },
      { flag: "-u", desc: "Stages only already-tracked modified/deleted files." },
    ],
  },
  {
    category: "Basics",
    cmd: "git commit --amend --no-edit",
    summary: "Fold staged changes into the previous commit without changing its message.",
    flags: [
      { flag: "--amend", desc: "Replaces the tip commit instead of creating a new one." },
      { flag: "--no-edit", desc: "Keeps the existing commit message unchanged." },
      { flag: "-m <msg>", desc: "Sets the commit summary inline without opening an editor." },
      { flag: "--allow-empty", desc: "Creates a commit with no file changes (useful for CI triggers)." },
    ],
  },
  // Branches & Merging
  {
    category: "Branches & Merging",
    cmd: "git switch -c feature/name",
    summary: "Create and immediately switch to a new branch from HEAD.",
    flags: [
      { flag: "-c / --create", desc: "Creates the branch if it does not exist." },
      { flag: "-C", desc: "Force-creates or resets the branch to HEAD." },
      { flag: "--track <remote/br>", desc: "Sets upstream tracking to the given remote branch." },
    ],
  },
  {
    category: "Branches & Merging",
    cmd: "git merge --no-ff feature/name",
    summary: "Merge a branch while preserving its branch history with a merge commit.",
    flags: [
      { flag: "--ff-only", desc: "Only succeeds if HEAD can fast-forward cleanly (no merge commit)." },
      { flag: "--no-ff", desc: "Always creates a merge commit even if fast-forward is possible." },
      { flag: "--squash", desc: "Combines all incoming commits into staged changes without merging." },
      { flag: "--abort", desc: "Cancels an in-progress conflicted merge and restores HEAD." },
    ],
  },
  {
    category: "Branches & Merging",
    cmd: "git branch -vv",
    summary: "List local branches with upstream tracking, ahead/behind, and last commit.",
    flags: [
      { flag: "-vv", desc: "Shows upstream branch name and [ahead N, behind M] status." },
      { flag: "-d", desc: "Safely deletes a branch only if already merged." },
      { flag: "-D", desc: "Force-deletes a branch even if it has unmerged commits." },
      { flag: "-a", desc: "Lists both local and remote-tracking branches." },
    ],
  },
  // History & Rebase
  {
    category: "History & Rebase",
    cmd: "git log --oneline --graph --decorate --all",
    summary: "Visualize the full commit DAG across every branch and tag.",
    flags: [
      { flag: "--oneline", desc: "Compacts each commit to short SHA + subject line." },
      { flag: "--graph", desc: "Draws ASCII branch/merge topology beside commits." },
      { flag: "--decorate", desc: "Displays branch names, HEAD, and tag refs." },
      { flag: "--all", desc: "Includes every ref (all branches, remotes, and tags)." },
      { flag: "-n <num>", desc: "Limits output to the latest N commits." },
    ],
  },
  {
    category: "History & Rebase",
    cmd: "git rebase -i HEAD~5",
    summary: "Interactively reorder, squash, edit, reword, or drop the last 5 commits.",
    flags: [
      { flag: "-i / --interactive", desc: "Opens the rebase todo list (pick, reword, squash, fixup, drop)." },
      { flag: "--continue", desc: "Resumes rebase after resolving conflicts and staging files." },
      { flag: "--skip", desc: "Skips the current conflicting commit." },
      { flag: "--abort", desc: "Aborts the rebase and restores the original branch state." },
    ],
  },
  {
    category: "History & Rebase",
    cmd: "git cherry-pick <sha>",
    summary: "Copy one specific commit's changes onto your current branch.",
    flags: [
      { flag: "-n / --no-commit", desc: "Applies the changes to your working tree without committing." },
      { flag: "-x", desc: "Appends '(cherry picked from commit ...)' to the message." },
      { flag: "-m 1", desc: "Required when cherry-picking a merge commit (picks mainline parent 1)." },
    ],
  },
  // Undo & Safety
  {
    category: "Undo & Safety",
    cmd: "git reset --soft HEAD~1",
    summary: "Undo the last commit while keeping all its changes staged.",
    flags: [
      { flag: "--soft", desc: "Moves HEAD only; keeps index (staged) and working tree untouched." },
      { flag: "--mixed", desc: "Default: moves HEAD and unstages changes, keeping working files." },
      { flag: "--hard", desc: "DANGEROUS: moves HEAD and permanently discards staged & unstaged edits." },
    ],
  },
  {
    category: "Undo & Safety",
    cmd: "git revert <sha>",
    summary: "Safely undo a pushed commit by creating a new inverse commit.",
    flags: [
      { flag: "--no-edit", desc: "Uses the auto-generated revert message immediately." },
      { flag: "-n / --no-commit", desc: "Stages the reverse diff without committing yet." },
    ],
  },
  {
    category: "Undo & Safety",
    cmd: "git reflog",
    summary: "Safety net showing every HEAD movement (lets you recover 'lost' commits).",
    flags: [
      { flag: "-n <num>", desc: "Limits the number of reflog entries displayed." },
      { flag: "git branch recover HEAD@{2}", desc: "Restores a lost commit into a new branch." },
    ],
  },
  // Stashing
  {
    category: "Stashing",
    cmd: 'git stash push -u -m "wip: label"',
    summary: "Temporarily shelve tracked AND untracked edits with a readable label.",
    flags: [
      { flag: "-u / --include-untracked", desc: "Also saves new untracked files (not ignored files)." },
      { flag: "-a / --all", desc: "Includes ignored files too (careful with node_modules!)." },
      { flag: "-m <msg>", desc: "Gives the stash entry a descriptive name." },
      { flag: "-p / --patch", desc: "Interactively choose which hunks to stash." },
    ],
  },
  {
    category: "Stashing",
    cmd: "git stash pop",
    summary: "Re-apply the latest stash and remove it from the stash stack.",
    flags: [
      { flag: "apply", desc: "Like pop, but keeps the entry in the stash stack." },
      { flag: "drop stash@{0}", desc: "Deletes a specific stash entry permanently." },
      { flag: "list", desc: "Shows all saved stashes with their index and message." },
    ],
  },
  // Remotes & GitHub CLI
  {
    category: "Remotes & GitHub CLI",
    cmd: "git push --force-with-lease",
    summary: "Safer force-push after amending/rebasing (aborts if remote moved).",
    flags: [
      { flag: "--force-with-lease", desc: "Refuses to overwrite someone else's new remote commits." },
      { flag: "-u / --set-upstream", desc: "Links local branch to remote so future push/pull need no args." },
      { flag: "--tags", desc: "Pushes local tags to the remote." },
    ],
  },
  {
    category: "Remotes & GitHub CLI",
    cmd: "git fetch --all --prune",
    summary: "Download remote refs and remove stale deleted remote branches locally.",
    flags: [
      { flag: "--all", desc: "Fetches updates from every configured remote." },
      { flag: "-p / --prune", desc: "Deletes local remote-tracking refs gone from GitHub." },
    ],
  },
  {
    category: "Remotes & GitHub CLI",
    cmd: "gh pr create --base main --draft",
    summary: "Open a Pull Request on GitHub directly from the terminal.",
    flags: [
      { flag: "--base <br>", desc: "Target branch you want to merge into (e.g., main)." },
      { flag: "--head <br>", desc: "Source branch containing your changes." },
      { flag: "--draft", desc: "Marks the PR as Work-in-Progress / Draft." },
      { flag: "--reviewer <user>", desc: "Requests review from a teammate or team." },
      { flag: "--label <name>", desc: "Applies a label to the PR." },
      { flag: "--web", desc: "Opens the PR creation flow in your browser." },
    ],
  },
  {
    category: "Remotes & GitHub CLI",
    cmd: "gh repo create owner/name --private --clone",
    summary: "Create a new GitHub repository and clone it locally in one step.",
    flags: [
      { flag: "--private / --public", desc: "Sets repository visibility on GitHub." },
      { flag: "--gitignore <tpl>", desc: "Adds a standard .gitignore (Node, Rust, Python, Go)." },
      { flag: "--license <lic>", desc: "Adds a license file (MIT, Apache-2.0, GPL-3.0)." },
      { flag: "--add-readme", desc: "Initializes the repository with a README.md." },
      { flag: "--clone", desc: "Clones the newly created repo into the current directory." },
    ],
  },
  // Conflict Recovery
  {
    category: "Conflict Recovery",
    cmd: "git checkout --ours <file> && git add <file>",
    summary: "Keep your current branch's version of a conflicted file and mark it resolved.",
    flags: [
      { flag: "--ours", desc: "During merge, keeps HEAD; during rebase, keeps the target branch." },
      { flag: "--theirs", desc: "During merge, keeps incoming branch; during rebase, keeps your commit." },
      { flag: "--conflict=diff3", desc: "Shows base ancestor alongside ours and theirs markers." },
    ],
  },
  {
    category: "Conflict Recovery",
    cmd: "git merge --abort  /  git rebase --abort",
    summary: "Safely cancel a messy merge or rebase and return to your pre-operation state.",
    flags: [
      { flag: "--abort", desc: "Restores HEAD and working tree cleanly." },
      { flag: "--continue", desc: "Resumes after resolving all conflict markers and staging files." },
      { flag: "git diff --name-only --diff-filter=U", desc: "Lists only currently conflicted files." },
    ],
  },
  // Worktrees & Submodules
  {
    category: "Worktrees & Submodules",
    cmd: "git worktree add ../feat-wt feature/name",
    summary: "Check out a second branch in a separate folder without stashing or switching.",
    flags: [
      { flag: "add <path> <branch>", desc: "Creates a linked working directory sharing the same .git store." },
      { flag: "list", desc: "Shows all active worktrees and their checked-out branches." },
      { flag: "remove <path>", desc: "Removes a linked worktree cleanly once done." },
    ],
  },
  {
    category: "Worktrees & Submodules",
    cmd: "git submodule update --init --recursive",
    summary: "Initialize and fetch all nested submodules (including submodules inside submodules).",
    flags: [
      { flag: "--init", desc: "Registers submodule URLs from .gitmodules into .git/config." },
      { flag: "--recursive", desc: "Updates nested submodules inside each submodule." },
      { flag: "--remote", desc: "Pulls the latest commit on each submodule's tracked branch." },
    ],
  },
  // Bisect & Debugging
  {
    category: "Bisect & Debugging",
    cmd: "git bisect start HEAD v1.2.0",
    summary: "Binary-search commit history to pinpoint the exact commit that introduced a bug.",
    flags: [
      { flag: "start <bad> <good>", desc: "Begins bisecting between a broken commit and a known good commit." },
      { flag: "good / bad", desc: "Marks the current tested commit so Git halves the remaining range." },
      { flag: "run <cmd>", desc: "Automates bisect using a test command (exit 0 = good, non-0 = bad)." },
      { flag: "reset", desc: "Ends bisect and returns HEAD to your original branch." },
    ],
  },
  {
    category: "Bisect & Debugging",
    cmd: "git blame -L 10,40 -w <file>",
    summary: "Show who last modified each line range while ignoring whitespace-only changes.",
    flags: [
      { flag: "-L <start>,<end>", desc: "Limits blame output to a specific line range." },
      { flag: "-w", desc: "Ignores whitespace changes when attributing lines." },
      { flag: "-C", desc: "Detects lines copied or moved from other files in the same commit." },
    ],
  },
  // Reflog Recovery
  {
    category: "Reflog Recovery",
    cmd: "git reflog show --date=relative",
    summary: "Inspect every recent HEAD movement with timestamps to rescue deleted branches or hard resets.",
    flags: [
      { flag: "--date=relative", desc: "Displays human-readable times (e.g., 12 minutes ago)." },
      { flag: "git branch rescue HEAD@{3}", desc: "Creates a safe branch pointing at a previous HEAD state." },
      { flag: "git reset --hard HEAD@{1}", desc: "Rolls back immediately to where HEAD was one step ago." },
    ],
  },
];

const CATEGORIES = ["All", ...Array.from(new Set(CHEAT_DATA.map((e) => e.category)))];

interface Props {
  open: boolean;
  onClose: () => void;
  notify: (msg: string) => void;
}

export const CheatSheetModal: React.FC<Props> = ({ open, onClose, notify }) => {
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("All");
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CHEAT_DATA.filter((e) => {
      if (cat !== "All" && e.category !== cat) return false;
      if (!q) return true;
      return (
        e.cmd.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q) ||
        e.flags.some((f) => f.flag.toLowerCase().includes(q) || f.desc.toLowerCase().includes(q))
      );
    });
  }, [query, cat]);

  if (!open) return null;

  const copy = (cmd: string) => {
    navigator.clipboard.writeText(cmd);
    setCopiedCmd(cmd);
    notify(`Copied: ${cmd}`);
    window.setTimeout(() => setCopiedCmd((c) => (c === cmd ? null : c)), 1400);
  };

  return (
    <div
      className="fixed inset-x-0 top-[74px] bottom-[24px] z-40 flex flex-col bg-zinc-950"
      role="region"
      aria-label="Git and GitHub Guide"
    >
      {/* Full-screen Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/70 px-6 py-3">
        <div className="flex items-center gap-2">
          <BookOpen size={16} className="text-sky-400" />
          <h2 className="text-sm font-semibold text-zinc-100">Git & GitHub Guide</h2>
          <span className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-400">
            {filtered.length} commands · every flag explained
          </span>
        </div>
        <div className="relative w-full max-w-sm">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands or flags (e.g. --lease, bisect, worktree)…"
            aria-label="Search cheat sheet"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-1.5 pl-9 pr-3 text-xs outline-none focus:border-sky-500"
          />
        </div>
      </div>

      {/* Left Category Rail + 2-Column Command Cards */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <nav
          aria-label="Guide categories"
          className="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-zinc-800 bg-zinc-900/40 p-3"
        >
          {CATEGORIES.map((c) => {
            const count =
              c === "All"
                ? CHEAT_DATA.length
                : CHEAT_DATA.filter((e) => e.category === c).length;
            return (
              <button
                key={c}
                onClick={() => setCat(c)}
                className={`flex items-center justify-between rounded-lg px-3 py-2 text-left text-[11.5px] font-medium transition ${
                  cat === c
                    ? "bg-sky-600/20 text-sky-300"
                    : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                }`}
              >
                <span className="truncate">{c}</span>
                <span className="ml-2 rounded bg-zinc-900 px-1.5 py-0.5 text-[9.5px] text-zinc-500">
                  {count}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {filtered.map((entry) => (
              <div
                key={entry.cmd}
                className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/40 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-zinc-950 px-2.5 py-1 font-mono text-xs font-semibold text-sky-300">
                        {entry.cmd}
                      </code>
                      <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-zinc-400">
                        {entry.category}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-zinc-300">{entry.summary}</p>
                  </div>
                  <button
                    onClick={() => copy(entry.cmd)}
                    className="flex shrink-0 items-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[10.5px] text-zinc-300 hover:bg-zinc-800 hover:text-white"
                    title="Copy command"
                  >
                    {copiedCmd === entry.cmd ? (
                      <>
                        <Check size={11} className="text-emerald-400" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy size={11} /> Copy
                      </>
                    )}
                  </button>
                </div>
                {entry.flags.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-zinc-800/80 pt-2.5">
                    {entry.flags.map((f) => (
                      <div key={f.flag} className="flex items-start gap-2 text-[11px]">
                        <code className="shrink-0 rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          {f.flag}
                        </code>
                        <span className="text-zinc-400">{f.desc}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          {filtered.length === 0 && (
            <div className="py-12 text-center text-xs text-zinc-500">
              No commands match "{query}".
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
