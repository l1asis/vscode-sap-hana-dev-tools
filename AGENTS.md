# AGENTS.md — vscode-sap-hana-dev-tools

## 1. Project Overview

VS Code language support, formatters, static analyzers, and tooling for **SAP HANA XS Classic (`[XSC]`)**, **XS Advanced (`[XSA]`)**, **HDI (`[HDI]`)**, and **SAP HANA Cloud (`[CLOUD]`)**.

## 2. Repository Map

- `syntaxes/` — TextMate grammars (`*.tmLanguage.json`).
- `scripts/` — Code/grammar generators (`build-grammars.js`, `build-keywords.js`, ...).
- `scripts/demo/` — Records the pictures of the README and the user guide in `docs/media/` (`CONTRIBUTING.md`, "Pictures of the README and the Guide").
- `scripts/perf/` — Development tools that find hangs, changed outputs and slow operations: `npm run perf` (`CONTRIBUTING.md`, "Performance and Robustness Tools").
- `src/` — Extension source, AST formatters, offline analyzers, and DB connectivity.
- `test/` — Headless unit and integration tests (`*.test.ts`, run via `npm test`).
- `test/host/` — Extension host tests in a real VS Code instance (`npm run test:host`), on a copy of `test/fixtures/host-workspace/`.
- `test/live/` — Tests against a SAP HANA system (`npm run test:live`), skipped without a connection (`CONTRIBUTING.md`, "Live Tests Against SAP HANA"). `npm test` and CI stay offline.
- `samples/` — Sample SAP HANA artifacts for manual and automated testing.
- `docs/guide/` — User guide: what each feature does, its settings and limits, one page per feature. `test/guide.test.ts` checks its links and the settings, commands and rule IDs it names.
- `site/` — Builds the website of the user guide from `docs/guide/` with VitePress (`CONTRIBUTING.md`, "User Guide Website"). It has its own `package.json`. `test/site.test.ts` checks how it reads the guide.
- `docs/specs/` — Technical specifications, governed by `docs/specs/SPEC_RULES.md`.
- `docs/specs/EXTERNAL_SOURCES.md` — Manifest of every source outside the SAP HANA guides that the specs cite (`SPEC_RULES.md` §1 rule 8).
- `TRADEMARKS.md` — Every product and brand name the repository uses, with its owner.

## 3. Core Operating Rules

1. **Spec-First Development:** Before implementing or modifying a grammar (`syntaxes/`), formatter, linter rule, or API client (`src/`), read its spec in `docs/specs/`. If it is missing or incomplete, write it first following `docs/specs/SPEC_RULES.md`.
2. **Platform Tagging:** Always distinguish between `[XSC]`, `[XSA]`, `[HDI]`, and `[CLOUD]` syntax variants in specs and code comments.
3. **Zero Runtime Dependencies for Parsers:** Keep lexers, formatters, and static analyzers dependency-free in pure TypeScript.
4. **Facts, Not Text:** SAP documentation may be read, not republished. Take facts from it: names, syntax, keys, types and values. Never copy its sentences or examples into catalogs, specs, samples, fixtures, code comments, issues or PRs. Write your own text and examples (`docs/specs/SPEC_RULES.md` §1 rule 9).
5. **Cite Guides, Not Files (provenance rule):** Comments, specs, catalogs and tests state the fact. When a source helps, name the SAP guide and its topic, section or page (`SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement" § Syntax`; `SPEC_RULES.md` §1 rule 4). Never write local paths, file or folder names of downloaded documents, words about how the facts were gathered, or references to issues, pull requests or commits: write what the referenced change established instead. `test/provenance.test.ts` enforces this on every tracked file.
6. **Trademarks:** A PR that adds a product or brand name to shipped text (README, `docs/guide/`, `package.json`, `CHANGELOG.md`, `snippets/`, `resources/`, catalog texts, messages in `src/`) adds it to `TRADEMARKS.md`. `test/trademarks.test.ts` enforces this. Use names only to say what the extension works with; never use SAP logos or trade dress.

## 4. Coding & Build Conventions

- **Strict TypeScript:** `strict: true` in `tsconfig.json`. Avoid `any`; use discriminated unions for AST nodes and tokens.
- **Generated Artifacts Sync:**
  - Never hand-edit generated files in `syntaxes/`, or `src/sql/clause-phrases.ts`. Edit `scripts/build-grammars.js` or `scripts/lib/hanasql-grammar.js` and run `npm run build:grammars`.
  - SQL / SQLScript words live only in `docs/specs/catalogs/sql-keywords.json` (roles per word) and `builtin-functions.json` (`docs/specs/SPEC_RULES.md` §C.1). Never add a keyword `Set` or list to `src/analyzer/` or `src/formatter/formatter.ts`: add a catalog role, run `npm run build:keywords`, and import from `src/analyzer/keyword-sets.ts` / `src/formatter/keywords.ts`. `test/keyword-catalog.test.ts` enforces this.
  - After a change to `contributes.configuration` in `package.json`, run `npm run build:settings-guide` and explain the setting in `docs/guide/settings.md`. `test/settings-guide.test.ts` enforces this. §8 says what its description holds.
- **Formatting Safety:** Formatters must never corrupt valid code, strip comments, append semicolons to headerless HDI root statements, or break `-- hanasql-format off` pragmas.
- **Testing:** Every new grammar rule, formatter feature, or diagnostic rule must include positive and negative test cases in `test/` and pass `npm test`.
- **Conformance Fixtures:** Valid SQL that a grammar, formatter, or analyzer change fixes or breaks goes into `test/fixtures/conformance/*.sql`, written as the smallest statement that reproduces the case. A known failure is marked `-- @todo <syntax|formatter|grammar|tokens> <reason>`; remove the marker in the PR that makes it pass, otherwise `npm test` fails. Spec: `docs/specs/diagnostics/conformance-harness.md`.
- **Broken Samples:** Intentionally invalid artifacts live only in `samples/broken/`, with their expected rule IDs, severities, and QuickFixes listed in `samples/broken/README.md`. Everything else under `samples/` must stay free of syntax diagnostics.
- **Packaging:** `.vscodeignore` is an allow list. A new runtime file or folder ships only once it is listed there.

## 5. Git & Branching Workflow

1. **Feature Branches:** Never commit feature or fix work directly to `main`. Branch first using `feat/<slug>`, `fix/<slug>`, or `docs/<slug>`.
2. **Incremental Atomic Commits:** Commit logical units separately (e.g., 1st: spec in `docs/specs/`; 2nd: implementation + regenerated artifacts; 3rd: samples & tests).
3. **Conventional Commits with Emojis (Mandatory):**
   Format all commit messages and PR titles as:
   `<type>(<scope>): <emoji> <concise description in imperative mood>`

   | Type | Emoji | Usage |
   | :--- | :---: | :--- |
   | `feat` | ✨ | New grammar, formatter capability, LSP feature, or artifact support |
   | `fix` | 🐛 | Bug fix in highlighting, formatting, or parser edge cases |
   | `docs` | 📝 | Documentation (`README.md`, `ROADMAP.md`, `docs/specs/*`) |
   | `test` | ✅ | Adding or updating unit tests and sample fixtures |
   | `refactor` | ♻️ | Internal code restructuring without behavior change |
   | `perf` | ⚡ | Lexer, parser, or formatter performance optimization |
   | `build` | 📦 | Build scripts, dependencies, or VSIX packaging |
   | `ci` | 👷 | GitHub Actions workflows (`.github/workflows/*`) |
   | `chore` | 🔧 | Maintenance, label setup, config, or release preparation |

## 6. GitHub CLI (`gh`) Issue, Label & PR Management

1. **Labels:** Run `gh label list` before creating issues or PRs and assign accurate existing labels (`area:*`, `platform:*`, `phase:*`). Create missing category labels only when genuinely needed (`gh label create "<name>" --color "<hex>" --description "<desc>" --force`).
2. **Issues:** Check `gh issue list` to avoid duplicates, create structured issues (`gh issue create --title '...' --label '...'`) using plain, natural-language titles without Conventional Commit prefixes or emojis (e.g., `Add .hdbti formatter support`), and link them (`Closes #N` or `Refs #N`) in PR descriptions. Issue numbers belong in PR descriptions only, never in code, specs or tests.
3. **Pull Requests:** Verify `npm test` passes and `git status` is clean. Then push (`git push -u origin <branch>`), and open the PR (`gh pr create --title '...' --label '...' --body-file ...`).
4. **Human-Only Merge Gate (STRICT):** **NEVER** run `gh pr merge` or merge feature branches into `main` locally. Leave all PRs open for human review.

## 7. Changelog & Versioning Policy

1. **Hands Off on Feature Branches:** Never modify `CHANGELOG.md` or bump `"version"` in `package.json` during feature, fix, or spec tasks.
2. **Release Prep Only:** Update `CHANGELOG.md` and `package.json` version exclusively when explicitly asked to prepare a release (synthesizing `git log <last-tag>..HEAD` into domain-grouped `Added` / `Changed` / `Fixed` sections). Release notes describe features and fixes, never issue numbers or how the facts were gathered.

## 8. README, Roadmap and User Guide

1. **README or Guide:** The README says what the extension does. `docs/guide/` says how it behaves in detail: conditions, limits, exceptions and settings.
2. **When the README Changes:** Only for a new capability that a user would look for, or when its text becomes wrong. An extended feature, or a new rule in an existing family, changes the guide.
3. **When the Roadmap Changes:** Only when a plan is added, dropped or shipped. A shipped plan leaves "Plans" and becomes part of its area's line under "Shipped". Refinements of shipped features are not added.
4. **Edit, Don't Append:** Change the sentence that covers the topic instead of adding one after it. A list item or table cell has one or two short sentences, and each fact stands in one place.
5. **Same Pull Request:** A change that users notice updates the guide in the same pull request.
6. **Length Limits:** `test/document-length.test.ts` limits the words of the README and `ROADMAP.md`, per file and per line. When it fails, move text to the guide or shorten it, and don't split a line to pass. The limit of a file may grow for a new capability or plan that doesn't fit after that: ask the maintainer first, and give the reason in the pull request. The limit per line stays.
7. **Setting Descriptions:** A description in `contributes.configuration` of `package.json` says in one or two short sentences what the setting does and what a user needs to choose a value. It names another setting when it has no effect without it, and links to its section on the website when the guide says more. Lists of rules, files and objects, exceptions and detection logic belong in the guide. A new check in an existing family, or a refinement of a feature, changes the guide and not the description. A description changes only when its text becomes wrong or a user has to choose differently. `test/setting-descriptions.test.ts` limits the words. When it fails, move text to the guide; the limits don't grow, and no setting is exempt.
