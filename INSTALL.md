# Installing dw-system

**English** | [中文](./INSTALL_zh.md) · Back to [README](./README.md)

This page covers what the installer changes on your machine and in your project. For the install commands and common flags, see [README › Install Options](./README.md#install-options); for every flag, run `npx --yes git+https://github.com/weidwonder/dw-system.git --help`.

**Prerequisites**: Node.js 20+, npm, and Git. One or more compatible AI coding tools: **Antigravity**, **Codex**, **OpenCode**, **ZCode**, **WorkBuddy**.

---

## Per-project install

Run at the target project root:

```bash
npx --yes git+https://github.com/weidwonder/dw-system.git .
```

First the installer fetches the `--ref` version of the `--repo` repository from GitHub and checks that it contains at least one valid skill; if the download or the check fails, the target project is left untouched and the installer exits non-zero (which version it fetches by default, and what happens when that tag is missing, is in [README › Install Options](./README.md#install-options)). An interactive install then asks how to handle the conflicting Codex skill (every time, unless `--no-plugins`, `--keep=superpowers@openai-api-curated` or `--codex-conflicts=` is given) and whether `docs/` and `engineering-context/` are committed to git (only the first time — see step 2), prints its plan, and asks you to confirm before changing anything. `--yes` takes the defaults and skips all of these questions. After you confirm, in order:

1. **Copy the skills.** All skills of that version — the nine `dw-*` skills, with the `ctx` CLI inside `dw-code-facts`, the prototype tool inside `dw-prd`, and the Word exporter inside `dw-prd-human` — go to `<project>/.agents/skills/` (the unified project-level skills directory shared by Antigravity, Codex, OpenCode, ZCode, and WorkBuddy), together with a version stamp. When upgrading an install older than 3.0, it first removes the old-named skill directories and version stamp, and rewrites the old marker blocks under the new names, keeping the fields you configured verbatim. When upgrading across versions that need manual steps, it prints their migration guides.
2. **Update `.gitignore`.** It appends an idempotent marker block that ignores the installed skill directories under `.agents/skills/`, the version stamp, and the local codegraph index `.codegraph/`. Whether `docs/` and `engineering-context/` are committed to git is the question asked before the plan:
   - The default (just press Enter) is **yes**: both directories are left completely untouched.
   - **No** adds both directories to the same block.
   - The answer is recorded as a comment line inside the block, so re-installs reuse it and never ask again.
   - `--yes` and non-interactive terminals (CI, unattended npx) settle on the same default `yes`.
   - If your `.gitignore` already ignores those directories itself, the installer neither asks nor takes those rules over.
   - `--docs-in-git=yes|no` overrides all of the above, and is how you change your mind later.
3. **Handle the conflicting Codex skill.** By default it writes a `dw-system:codex-conflicts` block into the project's `AGENTS.md` that stops it from auto-triggering in this project. The question asked before the plan lets you choose a global uninstall through the Codex CLI instead (`--codex-conflicts=uninstall` for automation). If you choose it, the installer reads the Codex plugin list before printing the plan and stops right there when the Codex CLI is unavailable or the list cannot be read; the uninstall itself runs right after you confirm, before step 1, and a failed uninstall also stops the installer. Either way the target project is unchanged.
4. **Sync the entry files — only when `AGENTS.md` or an existing `GEMINI.md` already has a `dw-workflow` marker block.** `AGENTS.md` is the primary entry (and wins if both exist and differ); if `GEMINI.md` already exists in the project, it is kept in sync, and an idempotent hint block ("load `dw-workflow` before you start") is written at the very top of entry files that **already existed**. If `GEMINI.md` does not exist, it is never auto-created. With no marker block yet, this step writes nothing — the first skill invocation in the project writes the block.
5. **Install the companion skills.** `agentic-principle` and `skill-principle` go to the selected user-level harness directories (`--targets`, defaulting to `~/.gemini/config/skills/` for Antigravity and `~/.codex/skills/` for Codex), shared by all projects. Every run compares against the remote version and updates only when the local copy is older. A local copy that is a symlink or a git working tree is only reported, never overwritten. Fetch failures degrade to a warning. Skip with `--no-companions`; point one companion at another repository with `--companion-repo=<name>=<url>`.
6. **Link `ctx` as a global command.** It runs `npm link` inside `<project>/.agents/skills/dw-code-facts/scripts/ctx` and verifies the result by actually running `ctx --help`. If linking fails — no write permission, npm's global bin not on PATH, or somebody else's `ctx` already on PATH — it degrades to a warning and prints the fallback `node <skill>/scripts/ctx/src/cli.js <command>`. Somebody else's `ctx` is never overwritten. On Windows, re-installing from a different project makes `npm link` fail with `EEXIST` because the previous install's `ctx` is still in the global command directory; the installer checks whether that file is ours and, if so, replaces it with `npm link --force`; if ownership cannot be established it touches nothing and prints the file path plus how to remove it. Skip with `--no-ctx-link`.
7. **Keep [codegraph](https://github.com/colbymchenry/codegraph) up to date and index the project.** It runs `npm install -g @colbymchenry/codegraph` when codegraph is missing and `codegraph upgrade` when it is outdated, then wires it into your agents (this project only by default; `--codegraph-location=global` for every project) and builds the index with `codegraph init` unless `.codegraph/` already exists. Codex has no project-local MCP config, so project-level wiring skips Codex and prints the manual global command. Every failure here degrades to a warning; skip the whole step with `--no-codegraph`.
8. **Optional deterministic hooks (`--install-hooks`).** When passed on a project install (rejected with `--global`), writes managed `.githooks/pre-commit` (invoking `ctx gate --staged`) and `.agents/hooks.json` (invoking `ctx gate --hook-stdin`) and sets local `core.hooksPath` to `.githooks` only if unset. Existing user-authored hook files or custom `core.hooksPath` are never overwritten.

Steps 5–8 run after the project files are written; failures in steps 5–7 never undo the skill install, and step 8 skips any unmanaged hook file or custom `core.hooksPath` without overwriting it.

---

## Global install

```bash
# Default targets: Antigravity (~/.gemini/config/skills/) + Codex (~/.codex/skills/)
npx --yes git+https://github.com/weidwonder/dw-system.git --global

# Select specific harnesses or all supported harnesses
npx --yes git+https://github.com/weidwonder/dw-system.git --global --targets=agy,codex,zcode,opencode,workbuddy
npx --yes git+https://github.com/weidwonder/dw-system.git --global --targets=all

# Dry run
npx --yes git+https://github.com/weidwonder/dw-system.git --global --dry-run
```

Supported `--targets` entries:

| Target | Tool | User-level skills directory | Default in `--global` |
|---|---|---|---|
| `agy` | Antigravity | `~/.gemini/config/skills/` | Yes |
| `codex` | Codex | `~/.codex/skills/` | Yes |
| `zcode` | ZCode | `~/.zcode/skills/` | Optional |
| `opencode` | OpenCode | `~/.config/opencode/skills/` | Optional |
| `workbuddy` | WorkBuddy | `~/.workbuddy/skills/` | Optional |

No target directory is given and no project file is touched: the `AGENTS.md` (and existing `GEMINI.md`) block is written later, the first time you invoke a skill inside a project.

- Conflicting Codex plugins (`superpowers`) are **uninstalled from this machine** instead of being guarded per project. `--keep=superpowers` keeps it, `--no-plugins` skips the step; if `codex` is not on PATH it prints the manual command.
- The global `ctx` command links to the first selected user-level copy. codegraph is wired globally, but no index is built — run `codegraph init` in a project root for that.
- Project-only flags are rejected: a target directory, `--docs-in-git`, `--codex-conflicts`, `--codegraph-location=local`, `--install-hooks`.
- Copies already installed inside projects stay where they are. When both exist, which one a tool loads is up to that tool, so keep just one.

Use `--global` rather than copying skill directories by hand: a plain copy writes no version stamp, so later upgrades cannot show their migration guides, and it skips conflict handling and the `ctx` link.

---

## Install from a local clone

For maintaining this repo or troubleshooting:

```bash
# With this repo already cloned:
node /path/to/dw-system/install.mjs .

# Windows wrapper:
#   \path\to\dw-system\install.cmd .

# Only for developing/testing unpublished changes of this repo:
node /path/to/dw-system/install.mjs . --source-dir=/path/to/dw-system
```

---

## Conflicting plugins

| Plugin | Why it conflicts with this pipeline |
|---|---|
| Codex `superpowers@openai-api-curated` | by default an `AGENTS.md` auto-trigger constraint in this project; an explicit choice can uninstall it globally through the Codex CLI |

**Why project-level constraints work**: by default the installer writes a guard block into the project's `AGENTS.md` instead of editing `~/.codex/config.toml`, keeping the change scoped to this project only. A global uninstall requires the Codex CLI and affects all projects for the current user.

---

## After installing

- **Restart** Antigravity / Codex / your coding agent: `AGENTS.md` and skill changes take effect in the next session, not the current one.
- **First invocation** of a skill in the project runs the one-time setup described in [README › Quick Start](./README.md#quick-start). It never asks whether to maintain the code-fact layer (that is mandatory and scaffolded inside the task worktree), and never asks whether the project has a code-graph index (that is detected on every run).
- **Antigravity, Codex, OpenCode, ZCode & WorkBuddy**: project-level skills live under `<project>/.agents/skills/` and instructions live in `AGENTS.md` (with `GEMINI.md` synced when present). `ctx` is a plain shell command, so it works identically across every tool.
- **Document directories**: specs go to `docs/spec/`, plans to `docs/plan/`, reports to `docs/report/` — no tool-named directories, no deliverables scattered at the project root.

---

## Undo the plugin changes

- **Codex constraint**: remove the `dw-system:codex-conflicts` block from `AGENTS.md`.
- **Keep one plugin**: re-run the install with `--keep=<plugin>`, which keeps that plugin and removes the constraint written for it earlier.
