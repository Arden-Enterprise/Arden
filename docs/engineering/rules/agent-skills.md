# Agent workflow skills

Use these skills across the Arden development lifecycle so specs, ADRs, code, tests, and reviews follow one consistent process. Every skill links directly to its upstream maker repository.

## Required lifecycle skills

### Pre-dev (design, domain model, specs, breakdown)

| Skill | Use when | Maker repository link |
| --- | --- | --- |
| `grill-with-docs` | Stress-testing a feature/change design while writing ADRs and `GLOSSARY.md` (requires `grilling` and `domain-modeling`) | [mattpocock/skills — grill-with-docs](https://github.com/mattpocock/skills/tree/main/skills/engineering/grill-with-docs) |
| `grilling` | Dependency of `grill-with-docs` for relentless design interviews | [mattpocock/skills — grilling](https://github.com/mattpocock/skills/tree/main/skills/productivity/grilling) |
| `domain-modeling` | Dependency of `grill-with-docs` for sharpening domain terms, `GLOSSARY.md`, and ADRs | [mattpocock/skills — domain-modeling](https://github.com/mattpocock/skills/tree/main/skills/engineering/domain-modeling) |
| `to-spec` | Turning agreed design decisions into a written flow/feature spec in `docs/product/` or `docs/features/` | [mattpocock/skills — to-spec](https://github.com/mattpocock/skills/tree/main/skills/engineering/to-spec) |
| `to-tickets` | Breaking a spec into vertical tracer-bullet tasks with explicit dependencies | [mattpocock/skills — to-tickets](https://github.com/mattpocock/skills/tree/main/skills/engineering/to-tickets) |
| `codebase-design` | Designing deep modules, clean seams, and testable boundaries | [mattpocock/skills — codebase-design](https://github.com/mattpocock/skills/tree/main/skills/engineering/codebase-design) |
| `research` | Investigating API/library/framework questions against primary sources | [mattpocock/skills — research](https://github.com/mattpocock/skills/tree/main/skills/engineering/research) |

### In-dev (implementation, testing, debugging)

| Skill | Use when | Maker repository link |
| --- | --- | --- |
| `implement-spec` | Implementing a written spec and its task slices in code | [mattpocock/skills — implement-spec](https://github.com/mattpocock/skills/tree/main/skills/engineering/implement-spec) |
| `incremental-implementation` | Shipping multi-file changes in thin, verifiable vertical slices | [addyosmani/agent-skills — incremental-implementation](https://github.com/addyosmani/agent-skills/tree/main/skills/incremental-implementation) |
| `tdd` | Writing failing tests first and running the red-green-refactor loop | [mattpocock/skills — tdd](https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd) |
| `diagnosing-bugs` | Root-cause diagnosis for bugs, failing tests, and performance regressions | [mattpocock/skills — diagnosing-bugs](https://github.com/mattpocock/skills/tree/main/skills/engineering/diagnosing-bugs) |

### Post-dev (review, security, docs/ERDs, git & PR)

| Skill | Use when | Maker repository link |
| --- | --- | --- |
| `code-review` | Two-axis review (Standards + Spec) before opening or merging a PR | [mattpocock/skills — code-review](https://github.com/mattpocock/skills/tree/main/skills/engineering/code-review) |
| `security-and-hardening` | Auditing auth, RLS, input validation, sessions, and third-party boundaries | [addyosmani/agent-skills — security-and-hardening](https://github.com/addyosmani/agent-skills/tree/main/skills/security-and-hardening) |
| `documentation-and-adrs` | Updating specs, ADRs, and derived Mermaid ERDs and checking doc drift | [addyosmani/agent-skills — documentation-and-adrs](https://github.com/addyosmani/agent-skills/tree/main/skills/documentation-and-adrs) |
| `git-workflow-and-versioning` | Atomic commits, branching, change summaries, and release hygiene | [addyosmani/agent-skills — git-workflow-and-versioning](https://github.com/addyosmani/agent-skills/tree/main/skills/git-workflow-and-versioning) |
| `pr` | Writing clear, reviewable PR descriptions | [mattpocock/skills — pr](https://github.com/mattpocock/skills/tree/main/skills/engineering/pr) |
| `writing-for-agents` | Editing `AGENTS.md`, rule modules, or skills | [mattpocock/skills — writing-for-agents](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents) |

## Install from the makers' repositories

Install using the Skills CLI or download the skill folders directly from the linked GitHub paths above:

```sh
npx skills add https://github.com/mattpocock/skills --skill grill-with-docs grilling domain-modeling to-spec to-tickets codebase-design research implement-spec tdd diagnosing-bugs code-review pr writing-for-agents
npx skills add https://github.com/addyosmani/agent-skills --skill incremental-implementation security-and-hardening documentation-and-adrs git-workflow-and-versioning
```

## Temporary contributor download check

> **Self-retiring rule:** Keep this section only until every contributor below is marked `Downloaded`. Once the last contributor marks `Downloaded`, **delete** this entire section (including the table) and remove the temporary download-check sentence from [AGENTS.md](../../../AGENTS.md) in the same PR.

Before starting work on a task:

1. Check whether the active contributor is marked `Downloaded` below and whether the required skills for the current phase are installed in their agent environment.
2. If any required skill is missing, tell the contributor which skills to install using the maker links and install commands above before continuing.
3. Once the contributor confirms installation, update their row below to `Downloaded` with the date.

| Contributor | Status | Confirmed date |
| --- | --- | --- |
| `@BeforeLights` | `Downloaded` | 2026-11-29 |
| `@Rinnn465` | `Not yet` | — |
| `@LGK2005` | `Not yet` | — |
| `@1hatemondays` | `Not yet` | — |
