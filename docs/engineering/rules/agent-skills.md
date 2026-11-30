# Agent workflow skills

Use these skills across the Arden development lifecycle so specs, ADRs, UI, code, migrations, tests, and reviews follow one consistent process. Every skill links directly to its upstream maker repository.

## Required lifecycle skills

### Pre-dev (routing, design, architecture, domain model, specs, breakdown)

| Skill | Use when | Maker repository link |
| --- | --- | --- |
| `using-agent-skills` | Starting a session or deciding which lifecycle skills apply to the task | [addyosmani/agent-skills — using-agent-skills](https://github.com/addyosmani/agent-skills/tree/main/skills/using-agent-skills) |
| `context-engineering` | Loading minimal relevant rules/specs/source and managing context budget in long sessions | [addyosmani/agent-skills — context-engineering](https://github.com/addyosmani/agent-skills/tree/main/skills/context-engineering) |
| `grill-with-docs` | Stress-testing a feature/change design while writing ADRs and `GLOSSARY.md` (requires `grilling` and `domain-modeling`) | [mattpocock/skills — grill-with-docs](https://github.com/mattpocock/skills/tree/main/skills/engineering/grill-with-docs) |
| `grilling` | Dependency of `grill-with-docs` for relentless design interviews | [mattpocock/skills — grilling](https://github.com/mattpocock/skills/tree/main/skills/productivity/grilling) |
| `domain-modeling` | Dependency of `grill-with-docs` for sharpening domain terms, `GLOSSARY.md`, and ADRs | [mattpocock/skills — domain-modeling](https://github.com/mattpocock/skills/tree/main/skills/engineering/domain-modeling) |
| `to-spec` | Turning agreed design decisions into a written flow/feature spec in `docs/product/` or `docs/features/` | [mattpocock/skills — to-spec](https://github.com/mattpocock/skills/tree/main/skills/engineering/to-spec) |
| `to-tickets` | Breaking a spec into vertical tracer-bullet tasks with explicit dependencies | [mattpocock/skills — to-tickets](https://github.com/mattpocock/skills/tree/main/skills/engineering/to-tickets) |
| `codebase-design` | Designing deep modules, clean seams, and testable boundaries | [mattpocock/skills — codebase-design](https://github.com/mattpocock/skills/tree/main/skills/engineering/codebase-design) |
| `api-and-interface-design` | Designing Fastify HTTP contracts, `services/ai` boundaries, and typed package interfaces | [addyosmani/agent-skills — api-and-interface-design](https://github.com/addyosmani/agent-skills/tree/main/skills/api-and-interface-design) |
| `research` | Investigating API/library/framework questions against primary sources | [mattpocock/skills — research](https://github.com/mattpocock/skills/tree/main/skills/engineering/research) |
| `source-driven-development` | Grounding version-sensitive library/framework decisions in official docs matching pinned lockfile versions | [addyosmani/agent-skills — source-driven-development](https://github.com/addyosmani/agent-skills/tree/main/skills/source-driven-development) |
| `doubt-driven-development` | Running fresh-context adversarial review before high-stakes auth, RLS, or schema-migration decisions | [addyosmani/agent-skills — doubt-driven-development](https://github.com/addyosmani/agent-skills/tree/main/skills/doubt-driven-development) |
| `prototype` | Building a throwaway prototype to sanity-check a state model or UI interaction before full implementation | [mattpocock/skills — prototype](https://github.com/mattpocock/skills/tree/main/skills/engineering/prototype) |

### In-dev (implementation, UI/design, testing, debugging, migrations)

| Skill | Use when | Maker repository link |
| --- | --- | --- |
| `implement-spec` | Implementing a written spec and its task slices in code | [mattpocock/skills — implement-spec](https://github.com/mattpocock/skills/tree/main/skills/engineering/implement-spec) |
| `incremental-implementation` | Shipping multi-file changes in thin, verifiable vertical slices | [addyosmani/agent-skills — incremental-implementation](https://github.com/addyosmani/agent-skills/tree/main/skills/incremental-implementation) |
| `tdd` | Writing failing tests first and running the red-green-refactor loop | [mattpocock/skills — tdd](https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd) |
| `diagnosing-bugs` | Root-cause diagnosis for bugs, failing tests, and performance regressions | [mattpocock/skills — diagnosing-bugs](https://github.com/mattpocock/skills/tree/main/skills/engineering/diagnosing-bugs) |
| `frontend-ui-engineering` | Building accessible (WCAG 2.2 AA), responsive React UI and screen states (loading, empty, error, denied) | [addyosmani/agent-skills — frontend-ui-engineering](https://github.com/addyosmani/agent-skills/tree/main/skills/frontend-ui-engineering) |
| `impeccable` | Auditing, polishing, and maintaining `DESIGN.md` and Island UI craft (paired with `.impeccable/config.json`) | [pbakaus/impeccable — impeccable](https://github.com/pbakaus/impeccable/tree/main/skill) |
| `emil-design-eng` | Refining component interactions, hover/press states, popover origins, and UI polish | [emilkowalski/skills — emil-design-eng](https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng) |
| `break-ui` | Stress-testing UI with worst-case data (long names, missing fields, zero items, overflow) | [emilkowalski/skills — break-ui](https://github.com/emilkowalski/skills/tree/main/skills/break-ui) |
| `animate` | Building purposeful web motion and transitions with `prefers-reduced-motion` support | [emilkowalski/skills — animate](https://github.com/emilkowalski/skills/tree/main/skills/animate) |
| `browser-testing-with-devtools` | Running live browser DOM, console, network, and responsive/visual verification | [addyosmani/agent-skills — browser-testing-with-devtools](https://github.com/addyosmani/agent-skills/tree/main/skills/browser-testing-with-devtools) |
| `deprecation-and-migration` | Authoring expand/contract PostgreSQL migrations and safely retiring legacy APIs or tables | [addyosmani/agent-skills — deprecation-and-migration](https://github.com/addyosmani/agent-skills/tree/main/skills/deprecation-and-migration) |
| `observability-and-instrumentation` | Adding structured, redacted logging and diagnostics without leaking secrets or protected content | [addyosmani/agent-skills — observability-and-instrumentation](https://github.com/addyosmani/agent-skills/tree/main/skills/observability-and-instrumentation) |
| `performance-optimization` | Profiling and fixing query, N+1, rendering, graph, and retrieval bottlenecks | [addyosmani/agent-skills — performance-optimization](https://github.com/addyosmani/agent-skills/tree/main/skills/performance-optimization) |

### Post-dev (verification, review, security, docs/ERDs, release, git & PR)

| Skill | Use when | Maker repository link |
| --- | --- | --- |
| `verification-before-completion` | Running fresh verification checks and inspecting full output before claiming any task or check passes | [obra/superpowers — verification-before-completion](https://github.com/obra/superpowers/tree/main/skills/verification-before-completion) |
| `code-review` | Two-axis review (Standards + Spec) before opening or merging a PR | [mattpocock/skills — code-review](https://github.com/mattpocock/skills/tree/main/skills/engineering/code-review) |
| `security-and-hardening` | Auditing auth, RLS, input validation, sessions, and third-party boundaries | [addyosmani/agent-skills — security-and-hardening](https://github.com/addyosmani/agent-skills/tree/main/skills/security-and-hardening) |
| `review-animations` | Critiquing UI motion timing, interruptibility, and reduced-motion compliance | [emilkowalski/skills — review-animations](https://github.com/emilkowalski/skills/tree/main/skills/review-animations) |
| `animation-performance` | Auditing and fixing dropped frames or non-composite animations on UI surfaces | [emilkowalski/skills — animation-performance](https://github.com/emilkowalski/skills/tree/main/skills/animation-performance) |
| `documentation-and-adrs` | Updating specs, ADRs, and derived Mermaid ERDs and checking doc drift | [addyosmani/agent-skills — documentation-and-adrs](https://github.com/addyosmani/agent-skills/tree/main/skills/documentation-and-adrs) |
| `shipping-and-launch` | Running pre-launch checklists, staged rollouts, monitoring checks, and rollback plans | [addyosmani/agent-skills — shipping-and-launch](https://github.com/addyosmani/agent-skills/tree/main/skills/shipping-and-launch) |
| `git-workflow-and-versioning` | Atomic commits, branching, change summaries, and release hygiene | [addyosmani/agent-skills — git-workflow-and-versioning](https://github.com/addyosmani/agent-skills/tree/main/skills/git-workflow-and-versioning) |
| `pr` | Writing clear, reviewable PR descriptions | [mattpocock/skills — pr](https://github.com/mattpocock/skills/tree/main/skills/engineering/pr) |
| `writing-for-agents` | Editing `AGENTS.md`, rule modules, or skills | [mattpocock/skills — writing-for-agents](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents) |

## Install from the makers' repositories

Install using the Skills CLI (and Impeccable's installer) or download the skill folders directly from the linked GitHub paths above:

```sh
npx skills add https://github.com/mattpocock/skills --skill grill-with-docs grilling domain-modeling to-spec to-tickets codebase-design research prototype implement-spec tdd diagnosing-bugs code-review pr writing-for-agents
npx skills add https://github.com/addyosmani/agent-skills --skill using-agent-skills context-engineering api-and-interface-design source-driven-development doubt-driven-development incremental-implementation frontend-ui-engineering browser-testing-with-devtools deprecation-and-migration observability-and-instrumentation performance-optimization security-and-hardening documentation-and-adrs shipping-and-launch git-workflow-and-versioning
npx skills add https://github.com/emilkowalski/skills --skill emil-design-eng break-ui animate review-animations animation-performance
npx skills add https://github.com/obra/superpowers --skill verification-before-completion
npx impeccable install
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
| `@LGK2005` | `Downloaded` | 2026-11-30 |
| `@1hatemondays` | `Not yet` | — |
