# Empirical Agentic Coding Process — Operator's Handbook

This guide explains how **you** (the human operator) run, test, and evolve your two-tier agentic coding setup (**Antigravity + Gemini Neon** for architecture/diagnostics/complex tasks; **VS Code + Cline + local `llama.cpp`** for scoped waves, small tasks, and offline emergencies) so your process continually adapts to:

1. **Available neural networks** (cloud models vs. new local GGUFs)
2. **Computing hardware & OS** (RTX 4060 Ti 8 GB VRAM headroom, Ryzen CPU/RAM bandwidth, Windows Modern Standby S0)
3. **Tasks at hand** (scaffolding/UI/copy vs. stateful parsers/DSP/ML)

---

## 1. The 4-Stage Loop at a Glance

```mermaid
flowchart LR
    S1["1. Discover (Automatic & Silent)"] --> S2["2. Test (1-2 Variables)"]
    S2 --> S3["3. Incorporate or Retire (Context-Tagged)"]
    S3 --> S4["4. Route & Publish (Milestones)"]
    S4 --> S1
```

- **Stage 1 — Discover (runs automatically, zero effort):** Every time a Cline task finishes in *any* VS Code project, your global hook (`TaskComplete.ps1`) silently appends a ~1.1 KB summary row (turns, wall time, tool calls, friction flags, live GPU VRAM, `llama.cpp` flags, `AGENTS.md` hash) to `~/.cline/data/artifacts-of-practice/sessions.jsonl` (hard-capped at 2,000 rows / ~2.2 MB). `llama.cpp` also writes timing/KV-cache lines to `D:/ai/inkling-timings.log` (`<=1 MB`).
- **Stage 2 — Hypothesis & Test (you trigger on real friction or a new tool/model):** Change **1–2 variables max**, log a falsifiable hypothesis in `experiments.jsonl` (`verdict: "testing"`), and let the next **2–3 real tasks/waves** run untouched as a clean test cohort.
- **Stage 3 — Incorporate or Retire (you trigger after 2–3 waves or an upgrade):** Compare before vs. after using `--compare`. Mark clear wins `keep` and promote cross-project rules via `/learn` with a `retire_when` expiry condition. Mark flat/worse changes `revert` and undo them. Delete rules whose `retire_when` condition has become true.
- **Stage 4 — Route & Publish (you trigger at milestones):** Use accumulated rows to decide which task shapes go to Gemini Neon vs. local Cline, and publish synthesized tables + friction capsules on **Publishing House**.

---

## 2. When to Initiate Stages 2–4 (Trigger Rules)

| Stage | Initiate When… | Do NOT Trigger When… |
| :--- | :--- | :--- |
| **Stage 2: Test** | • A task hits a **hard blocker** (crash, context-cap abort, VRAM spill, or repeated command loop).<br>• The **same friction flag** hits **2+ sessions** (`editor_too_large`, `reasoning_spiral`, `shell_churn`).<br>• You adopt a **new model, Cline major version, or hardware/driver change**. | A single clean task just took slightly longer (e.g., 42 min vs. 35 min) with no friction flags — that is normal task variance. |
| **Stage 3: Incorporate / Retire** | • A `"testing"` experiment has **2–3+ completed sessions** in `--compare` (or **1 session** for binary crash/overflow fixes).<br>• An existing rule's **`retire_when`** trigger is met (e.g., Cline lifts its 6,000-char editor cap or you upgrade VRAM). | After only 1 lucky wave for a stylistic or prompt tweak — wait for 2–3 waves so you know it generalizes. |
| **Stage 4: Route & Publish** | • You hit a **project milestone** (e.g., playable MVP, finished wave queue) or every **~15–25 sessions** across projects.<br>• You uncover a **surprising empirical gap** worth sharing. | Mid-experiment before you have an "after" cohort (unless explicitly publishing a baseline with `TBD` slots). |

---

## 3. How to Run Each Stage (Prompts & Commands)

You can either run these commands in PowerShell or simply ask **Gemini Neon in Antigravity** (which already has your global `local-agent-empiricism` skill installed).

### Stage 1 — Inspect Current Evidence (Read-Only)
```powershell
# Compare before/after cohorts for a project
python ~/.cline/tools/harvest_artifacts.py --project staverunner --compare

# Print a Publishing House Markdown table for a project
python ~/.cline/tools/harvest_artifacts.py --project staverunner --markdown --dry-run

# List all tracked experiments and their retire_when rules
python ~/.cline/tools/harvest_artifacts.py --list-experiments
```

**Fast prompt to ask Gemini Neon:**
> *"Check `sessions.jsonl` (`--compare`) and `D:/ai/inkling-timings.log` for `<project>`. Tell me the #1 bottleneck right now and whether it's hardware/VRAM, harness/rules, or task routing."*

### Stage 2 — Start a Controlled Experiment
Change **only 1–2 variables** (e.g., one `llama.cpp` flag or one rule), then record the hypothesis before running the next 2–3 tasks:

```powershell
python ~/.cline/tools/harvest_artifacts.py --log-experiment '{
  "id": "exp-005-short-name",
  "hypothesis": "What you expect to improve and why",
  "context": {
    "model": "Inkling-2-Mini Q4_K_XL",
    "hardware": "RTX 4060 Ti 8GB + Ryzen 7 255",
    "harness": "llama.cpp + Cline v4.1.28",
    "task": "scoped multi-file waves"
  },
  "change": "Exact flag or rule diff",
  "before": "Measured baseline metric",
  "after": "testing on next 2-3 waves",
  "verdict": "testing",
  "retire_when": "Exact condition under which this rule/flag becomes obsolete"
}'
```

### Stage 3 — Decide `keep` / `revert` / `retire`
After 2–3 waves complete under the new setting:
1. Run `python ~/.cline/tools/harvest_artifacts.py --project <name> --compare`.
2. Ask Gemini Neon:
   > *"Evaluate `exp-005-short-name` against `--compare`. Update its `after` metric and verdict (`keep` or `revert`) in `experiments.jsonl`. If `keep` applies across projects, run `/learn` to propose updating my global rules/skills."*
3. If `revert`, undo the config/rule change immediately so stale rules never pile up (keep the `revert` row in `experiments.jsonl` so you don't re-try the same dead end later).

### Stage 4 — Update Routing & Publish Field Notes
At a project milestone:
1. Review which task types local models aced cleanly vs. spiraled on, and adjust your next project's split between **Tier 1 (Gemini Neon)** and **Tier 2 (Cline + local model)**.
2. Ask Gemini Neon to export sanitized tables (`~` instead of `C:\Users\<user>`, real hardware/model/project names) and update your Publishing House article.

---

## 4. Where the Global Machinery Lives (Shared Across All Projects)

| File | Purpose | Size Bound |
| :--- | :--- | :--- |
| `~/Documents/Cline/Hooks/TaskComplete.ps1` | Runs automatically after every Cline task; triggers Autopilot + silent harvesting | Static script |
| `~/.cline/tools/harvest_artifacts.py` | Read-only harvester, `--compare`, `--markdown`, and `experiments.jsonl` CLI | Static script |
| `~/.cline/data/artifacts-of-practice/sessions.jsonl` | Cross-project per-session empirical ledger | Max 2,000 rows (~2.2 MB) |
| `~/.cline/data/artifacts-of-practice/experiments.jsonl` | Context-tagged hypotheses, verdicts & `retire_when` rules | Max 500 rows (~300 KB) |
| `~/Documents/Cline/Rules/local-model-efficiency.md` | Global Cline guardrails (including `<=5,000`-char editor cap) | ~2.5 KB |
| `~/.gemini/config/skills/local-agent-empiricism/SKILL.md` | Global Antigravity diagnostic & adaptation runbook | ~4 KB (on-demand) |
| `D:/ai/start-inkling2-fast.ps1` + `D:/ai/inkling-timings.log` | Tuned local `llama.cpp` launcher + timing/KV-cache log | Auto-trimmed `<=1 MB` |

---

## 5. 30-Second Checklist When Starting Any New Project
1. Add a tailored **`.clineignore`** (block `node_modules/`, `.venv/`, `dist/`, lockfiles, and binary assets).
2. Add a concise **`AGENTS.md`** with repo-specific build/test commands and invariants.
3. Route **complex architecture, tricky stateful parsers, and diagnostics → Tier 1 (Gemini Neon)**; route **well-scoped waves, UI/copy edits, and offline emergencies → Tier 2 (Cline + local model)**.
4. Do **nothing** to wire telemetry — `TaskComplete.ps1` already captures every project automatically.
