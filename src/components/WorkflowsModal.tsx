import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CheckCircle2, Loader2, Play, X, XCircle, Zap } from "lucide-react";
import type { LocalRepo } from "../types";

interface WorkflowStepDef {
  name: string;
  cmd: string;
}

interface WorkflowDef {
  name: string;
  description: string;
  steps: WorkflowStepDef[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  repo: LocalRepo;
  account?: string | null;
  onDone: () => Promise<void>;
  notify: (msg: string) => void;
}

function bumpSemver(latest: string, kind: "patch" | "minor" | "major"): string {
  const m = latest.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  const major = m ? parseInt(m[1], 10) : 0;
  const minor = m ? parseInt(m[2], 10) : 1;
  const patch = m ? parseInt(m[3], 10) : 0;
  if (kind === "major") return `v${major + 1}.0.0`;
  if (kind === "minor") return `v${major}.${minor + 1}.0`;
  return `v${major}.${minor}.${patch + 1}`;
}

export const WorkflowsModal: React.FC<Props> = ({
  open,
  onClose,
  repo,
  account,
  onDone,
  notify,
}) => {
  const [tags, setTags] = useState<string[]>([]);
  const [customWorkflows, setCustomWorkflows] = useState<WorkflowDef[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [bumpKind, setBumpKind] = useState<"patch" | "minor" | "major">("minor");
  const [customTag, setCustomTag] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [running, setRunning] = useState(false);
  const [stepStates, setStepStates] = useState<Record<number, "idle" | "run" | "ok" | "fail">>({});
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setStepStates({});
    setLog([]);
    invoke<string[]>("list_tags", { path: repo.path })
      .then((t) => {
        setTags(t);
        setCustomTag(bumpSemver(t[0] ?? "v0.1.0", "minor"));
      })
      .catch(() => {
        setTags([]);
        setCustomTag("v0.2.0");
      });
    invoke<string | null>("load_custom_workflows", { path: repo.path })
      .then((raw) => {
        if (!raw) {
          setCustomWorkflows([]);
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setCustomWorkflows(parsed);
        } catch {
          setCustomWorkflows([]);
        }
      })
      .catch(() => setCustomWorkflows([]));
  }, [open, repo.path]);

  const latestTag = tags[0] ?? "v0.1.0";
  const nextTag = customTag.trim() || bumpSemver(latestTag, bumpKind);

  const workflows = useMemo<WorkflowDef[]>(() => {
    const builtIn: WorkflowDef = {
      name: "Release Train (Fetch + Tag + Push)",
      description: `Creates annotated tag ${nextTag} from ${repo.branch} and pushes it to origin.`,
      steps: [
        { name: "Fetch origin (--prune)", cmd: "git fetch origin --prune" },
        {
          name: `Create annotated tag ${nextTag}`,
          cmd: `git tag -a ${nextTag} -m "Release ${nextTag}"`,
        },
        { name: `Push tag ${nextTag} to origin`, cmd: `git push origin ${nextTag}` },
      ],
    };
    return [builtIn, ...customWorkflows];
  }, [customWorkflows, nextTag, repo.branch]);

  if (!open) return null;

  const activeWf = workflows[selectedIdx] ?? workflows[0];

  const runWorkflow = async () => {
    setRunning(true);
    setStepStates({});
    setLog([]);
    for (let i = 0; i < activeWf.steps.length; i++) {
      const step = activeWf.steps[i];
      if (dryRun) {
        setStepStates((p) => ({ ...p, [i]: "ok" }));
        setLog((l) => [...l, `[dry-run] $ ${step.cmd}`]);
        continue;
      }
      setStepStates((p) => ({ ...p, [i]: "run" }));
      setLog((l) => [...l, `$ ${step.cmd}`]);
      try {
        const out = await invoke<string>("run_workflow_command", {
          path: repo.path,
          command: step.cmd,
          account: account ?? null,
        });
        setStepStates((p) => ({ ...p, [i]: "ok" }));
        setLog((l) => [...l, `✓ ${out}`]);
      } catch (err) {
        setStepStates((p) => ({ ...p, [i]: "fail" }));
        setLog((l) => [...l, `✕ ${String(err)}`]);
        notify(`Workflow stopped at step ${i + 1}`);
        setRunning(false);
        return;
      }
    }
    notify(dryRun ? "Dry run complete" : `Completed "${activeWf.name}"`);
    setRunning(false);
    if (!dryRun) await onDone();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Reusable Workflows"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Zap size={16} className="text-sky-400" />
            <h2 className="text-sm font-semibold text-zinc-100">Workflows & Release Train</h2>
            <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              .pushpull/workflows.json
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Close workflows"
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Workflow picker */}
          {workflows.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {workflows.map((wf, i) => (
                <button
                  key={wf.name}
                  onClick={() => {
                    setSelectedIdx(i);
                    setStepStates({});
                    setLog([]);
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium transition ${
                    i === selectedIdx
                      ? "border-sky-500/50 bg-sky-600/20 text-sky-300"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {wf.name}
                </button>
              ))}
            </div>
          )}

          {/* SemVer controls for built-in Release Train */}
          {selectedIdx === 0 && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-zinc-400">
                  Latest tag: <code className="text-zinc-200">{latestTag}</code>
                </span>
                <div className="flex gap-1.5">
                  {(["patch", "minor", "major"] as const).map((k) => {
                    const candidate = bumpSemver(latestTag, k);
                    return (
                      <button
                        key={k}
                        onClick={() => {
                          setBumpKind(k);
                          setCustomTag(candidate);
                        }}
                        className={`rounded-md border px-2.5 py-1 text-[10.5px] font-medium capitalize transition ${
                          bumpKind === k && nextTag === candidate
                            ? "border-sky-500/60 bg-sky-600 text-white"
                            : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
                        }`}
                      >
                        {k} {candidate}
                      </button>
                    );
                  })}
                </div>
              </div>
              <input
                value={customTag}
                onChange={(e) => setCustomTag(e.target.value)}
                placeholder="Tag to create (e.g. v1.2.0)"
                className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-xs outline-none focus:border-sky-500"
              />
            </div>
          )}

          {/* Steps preview */}
          <div className="space-y-2">
            {activeWf.steps.map((s, idx) => {
              const st = stepStates[idx] ?? "idle";
              return (
                <div
                  key={`${s.name}-${idx}`}
                  className="flex items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5"
                >
                  <div className="mt-0.5 shrink-0">
                    {st === "run" ? (
                      <Loader2 size={14} className="animate-spin text-sky-400" />
                    ) : st === "ok" ? (
                      <CheckCircle2 size={14} className="text-emerald-400" />
                    ) : st === "fail" ? (
                      <XCircle size={14} className="text-rose-400" />
                    ) : (
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-zinc-800 font-mono text-[9.5px] text-zinc-400">
                        {idx + 1}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-zinc-100">{s.name}</div>
                    <code className="mt-0.5 block truncate font-mono text-[10.5px] text-zinc-500">
                      $ {s.cmd}
                    </code>
                  </div>
                </div>
              );
            })}
          </div>

          {log.length > 0 && (
            <pre className="max-h-40 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-[10.5px] leading-5 text-zinc-300">
              {log.join("\n")}
            </pre>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-zinc-800 bg-zinc-950/50 px-5 py-3 text-xs">
          <label className="flex cursor-pointer items-center gap-2 text-zinc-400">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
            />
            Dry run (preview commands only)
          </label>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-zinc-300 hover:bg-zinc-800"
            >
              Close
            </button>
            <button
              disabled={running}
              onClick={runWorkflow}
              className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3.5 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {running ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Play size={12} />
              )}
              {dryRun
                ? `Preview ${activeWf.steps.length} steps`
                : `Run ${activeWf.steps.length} step${activeWf.steps.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
