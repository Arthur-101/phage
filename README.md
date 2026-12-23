# Phage — Night Shift Mutation-Testing & Coverage Gap Closer

An autonomous overnight multi-agent system built for the **WeMakeDevs Night Shift Hackathon** using **Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`), **Tirion** (headless CLI coding agent by Sonar), **SonarQube Cloud**, and **StrykerJS**.

- **Demo Video:** https://youtu.be/cEwIEfwVlNQ (`2m 56s`)
- **GitHub:** https://github.com/Arthur-101/phage
- **SonarQube Cloud:** https://sonarcloud.io/project/overview?id=Arthur-101_phage (Quality Gate passing, `0` open issues)
- **License:** MIT

---

## Why Phage?

Line coverage only proves code *executed* — not that tests *assert* the right behavior. Phage runs scoped mutation testing against an external TypeScript repository overnight, queues high-value surviving mutants, dispatches headless **Tirion** workers to add deterministic boundary tests (strictly forbidden from editing production code), verifies every patch through **3× anti-flakiness**, **StrykerJS kill confirmation**, **lint/typecheck**, and **SonarQube Cloud** gates, and recovers cleanly from mid-run crashes without repeating completed work.

---

## Architecture

```mermaid
flowchart LR
    Target["Target Repo (e.g. cron-parser)"]
    Scout["Scout Agent\n(SonarQube + Scoped StrykerJS)"]
    State[("Atomic Disk State\nruns/shift-state.json\nruns/night-shift.jsonl")]
    Memory[("Omega FileMemoryStore\nruns/omega-memory.json")]
    Engineer["Test Engineer Agent\n(Tirion headless --prompt)"]
    Gatekeeper["Gatekeeper Agent\n(3x Test + Stryker Kill + Lint/Types/Sonar)"]
    Reporter["Morning Reporter Agent\n(HTML + Markdown Dashboard)"]

    Target --> Scout
    Scout --> State
    State --> Engineer
    Memory -. hints .-> Engineer
    Engineer -- "test-only edits" --> Gatekeeper
    Gatekeeper -- "pass: commit to nightshift/*" --> State
    Gatekeeper -- "pass: record hint" --> Memory
    Gatekeeper -- "retry/skip + rollback" --> State
    State --> Reporter
```

Built on real **Omega** workflows (`createOmega`, `defineWorkflow`, `toolStep`, `decisionStep`, `FileMemoryStore`) inside `src/orchestrator.ts`:

| Module | Responsibility |
| --- | --- |
| `src/agents/scout.ts` | Discovers weak files (SonarQube Cloud or local), runs scoped StrykerJS, filters noisy literals, prioritizes surviving/no-coverage mutants, sets `scoutCompleted: true`. |
| `src/agents/engineer.ts` | Persists `in_progress` atomically before spawning Tirion, checks out module branch `nightshift/*`, builds bounded context prompts, invokes headless Tirion, transitions to `verifying`. |
| `src/agents/gatekeeper.ts` | Runs **Gate 1** (3× consecutive test runs for flakiness), **Gate 2** (re-runs scoped StrykerJS to confirm `Survived` -> `Killed`), **Gate 3** (typecheck/lint + optional SonarQube Cloud check). Commits on pass; retries once (`MAX_ATTEMPTS_PER_MUTANT = 2`) or rolls back and marks `skipped`. |
| `src/agents/reporter.ts` | Generates `runs/morning-report.md` and a 100% self-contained collapsible `runs/morning-report.html` (inline CSS/JS, zero external CDNs, live search, copyable `git diff` buttons). |
| `src/state/checkpoint.ts` | Atomic `.tmp` + `renameSync()` persistence for `runs/shift-state.json`, append-only JSONL logging (`runs/night-shift.jsonl`), startup crash reconciliation, and spend budget checks. |
| `src/tools/tirion.ts` | Safe headless wrapper enforcing `--prompt-permission-mode fail-on-ask`, `--no-memory-auto-save`, `--deny-tool shell --deny-tool memory`, sanitized child env, telemetry-stripped retry feedback, quota detection, and stdin-based API key rotation. |
| `src/tools/stryker.ts` | Scoped StrykerJS runner with `mtime` freshness guard against stale reports, `480_000` ms default timeout, mutant ranking, and test-file inference. |
| `src/tools/git.ts` & `src/tools/sonarqube.ts` | Branch management, clean workspace rollback, commit staging, and SonarQube Cloud quality gate/metric API wrappers. |

---

## Verified 6-Hour Unattended Run Results

Executed continuously against [`harrisiirak/cron-parser`](https://github.com/harrisiirak/cron-parser) (MIT, baseline `9806d33`) with **zero manual input**:

| Metric | Value |
| --- | --- |
| Shift ID | `shift-2026-12-19T11:17:03.927Z` |
| Timestamp window (`runs/night-shift.jsonl`) | `2026-12-19T11:17:04.349Z` -> `2026-12-19T17:33:17.072Z` (**`6h 16m 12s`**) |
| Stop reason | `time_cutoff` (clean exit `0`, configured for `375` min) |
| Mutation score (`1,732` valid mutants) | **`89.67%` -> `95.38%` (`+5.71 pts`)** |
| Mutants killed / skipped / remaining | **`99` killed** · **`28` skipped** · **`42` remaining** (`169` queued across `11` pure-logic modules) |
| Processed cycles / Omega traces / Audit events | `167` cycles · `171` Omega workflow traces · `511` JSONL events |
| Token spend | `26,574,823` tokens (`24,651,796` input, `1,923,027` output) · `$0.0000` (`:free` tier) |
| Automatic key rotations | **`2` seamless rotations** (`slot 2/3` at `14:14:13Z`, `slot 3/3` at `17:04:22Z`, zero secrets logged) |
| Secret scan across `runs/*` | `0` hits |

### Ready-to-Review Target Branches (`99` Killed Mutants)

- `nightshift/src-fields-cronfield` — **28 killed**
- `nightshift/src-cronfieldcollection` — **25 killed**
- `nightshift/src-cronexpressionparser` — **22 killed**
- `nightshift/src-crondate` — **18 killed**
- `nightshift/src-fields-crondayofweek` — **5 killed**
- `nightshift/src-fields-crondayofmonth` — **1 killed**

### Evidence Artifacts (`runs/`)

- [runs/morning-report.html](runs/morning-report.html) — Self-contained interactive dashboard with collapsible sections/branch cards, Expand/Collapse All, live filtering, mutation-score progress bar, color-coded badges, and copyable `git diff` commands.
- [runs/morning-report.md](runs/morning-report.md) — Markdown handover summary.
- [runs/night-shift.jsonl](runs/night-shift.jsonl) — Complete append-only timestamped execution log.
- [runs/shift-state.json](runs/shift-state.json) — Final atomic checkpoint state.
- [runs/omega-memory.json](runs/omega-memory.json) — Persisted Omega memory store.

---

## Setup & Usage

### Prerequisites

- Node.js `>= 22.18.0`
- `tirion` CLI installed and authenticated (`tirion auth status`)
- Target TypeScript repository with Jest or Vitest and StrykerJS configured

### Install & Verify

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
```

Current test suite: **11 test files, 141 passing tests** (`vitest run`).

### Configure `.env`

Copy `.env.example` to `.env` (gitignored) and configure:

- `TARGET_REPO_DIR` — Path to the external target repo (e.g. `../targets/cron-parser`)
- `PHAGE_TARGET_FILES` — Comma-separated list of source files to scan (optional; defaults to SonarQube/local discovery)
- `PHAGE_MAX_FILES`, `PHAGE_MAX_MUTANTS_PER_FILE`, `PHAGE_MAX_TOTAL_MUTANTS` — Queue sizing
- `SHIFT_DURATION_MINUTES` — Shift duration cutoff (e.g. `375` for `6h 15m`)
- `SHIFT_SPEND_BUDGET_USD` / `PHAGE_MAX_RUN_TOKENS` — Hard spend guardrails
- `PHAGE_REASONING_EFFORT` — `low | medium | high | max`
- `PHAGE_WORKER_TIMEOUT_MS` — Per-worker timeout in ms
- `PHAGE_TIRION_API_KEYS` — Optional comma-separated credential pool rotated automatically via `tirion auth set` on `stdin` when a provider rate-limit / free-quota error occurs (never logged or passed on argv)
- `PHAGE_TIRION_PROVIDER_PROFILE` — Profile name passed to `tirion auth set` (defaults to `tokenharbor`)
- `SONAR_HOST_URL`, `SONAR_ORG`, `SONAR_TOKEN`, `TARGET_SONAR_ORG`, `TARGET_SONAR_PROJECT_KEY` — SonarQube Cloud integration

### Commands

```bash
# Start a fresh overnight shift
npm run shift:start

# Resume from runs/shift-state.json after a crash or interruption
npm run shift:resume

# Regenerate runs/morning-report.html and runs/morning-report.md
npm run report
```

Key CLI flags supported by `start`, `resume`, and `report`: `--target`, `--state`, `--audit`, `--html`, `--md`, `--memory`, `--files`, `--max-files`, `--max-mutants-per-file`, `--max-total-mutants`, `--max-mutants`, `--hours`, `--max-duration-ms`, `--max-tokens`, `--max-usd`, `--reasoning-effort`, `--worker-timeout-ms`, `--sonar-project`, `--sonar-org`, `--sonar-branch`.

---

## Pull-the-Plug Crash Recovery Verification

1. Start a shift against a clean target repo (`npm run shift:start`).
2. Wait until at least one mutant reaches `completed` and a subsequent mutant enters `in_progress` in `runs/shift-state.json`.
3. Abruptly kill the process tree (`Ctrl+C` / `Stop-Process -Force` / `taskkill /F /T`).
4. Run `npm run shift:resume`.

**Observed behavior:**
- `reconcileOnStartup` resets any dirty target edits once, moves interrupted `in_progress`/`verifying` mutants back to `pending`, and writes a `crash_recovered` event to `runs/night-shift.jsonl`.
- Scout is **not** re-run (`scoutCompleted: true`), and previously `completed`/`skipped` mutants are preserved with unchanged attempts and commit SHAs.
- In our Phase 4 live test (`taskkill /F /T` while `src-fields-crondayofmonth-32` was `in_progress` on attempt `2`), `npm run shift:resume` emitted `crash_recovered`, kept `src-fields-crondayofmonth-11` (`completed`, attempt `1`) untouched, resumed cleanly on `32` and `33`, and produced the full recovery timeline in the morning report.

---

## Safety Guardrails

- **Strict test-only edits:** Unauthorized modifications to production files (`src/**/*.ts`, configs) are automatically detected and rolled back.
- **Non-interactive safety:** Headless Tirion always runs with `--prompt-permission-mode fail-on-ask`, `--no-memory-auto-save`, and `--deny-tool shell --deny-tool memory` (Gatekeeper runs real Jest, StrykerJS, lint, and typecheck gates on the host).
- **Zero weakened gates:** Never alters ESLint, TypeScript strictness, or SonarQube Cloud quality gate rules.
- **No leaked secrets:** `PHAGE_TIRION_API_KEYS`, `TOKENHARBOR_API_KEY`, `SONAR_TOKEN`, and `TARGET_SONAR_TOKEN` are stripped from Tirion's child environment; key rotation pipes credentials over `stdin`.

---

## AI Tools Disclosure

- **Primary Coding Agent:** **Tirion** (by Sonar), connected to **SonarQube Cloud** via Vortex
- **Multi-Agent Orchestration Framework:** **Omega** (by Future AGI — `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`)
- **Secondary Development Assistant:** **Antigravity CLI** (used for planning, debugging, test calibration, documentation, and verification)
