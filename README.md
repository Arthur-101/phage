# Phage — Night Shift Mutation-Testing & Coverage Gap Closer

Autonomous overnight multi-agent system built with **Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`), **Tirion** (Sonar), **SonarQube Cloud**, and **StrykerJS**.

## Overview

Line coverage measures execution, not assertion quality. Phage runs scoped mutation testing against a target TypeScript repository overnight, isolates surviving mutants, dispatches headless **Tirion** workers to write deterministic boundary tests, enforces 3x anti-flakiness + Stryker kill verification + SonarQube quality gates, and recovers cleanly from mid-run process crashes without repeating completed work.

## Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run shift:start
npm run shift:resume
npm run report
```

## AI Tools Disclosure

* **Primary Coding Agent:** Tirion (by Sonar) with SonarQube Cloud Vortex integration
* **Multi-Agent Runtime:** Omega (by Future AGI)
* **Secondary Development Assistant:** Antigravity CLI
