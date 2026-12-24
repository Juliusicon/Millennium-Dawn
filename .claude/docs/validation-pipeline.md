# Validation Pipeline

Pre-commit and CI run different hook sets. A change can pass locally and fail CI, or
the reverse. Read this before wiring, judging, or debugging a validator.

What one validator checks, its exemptions, and its known gaps are in
[Validator Check Notes](validator-check-notes.md). Search that file for the script or
category name. Do not read it whole. Track a backlog in a GitHub issue, not in a doc.

## Hard gate

- `python -m pytest` must stay green. CI runs it on every PR touching `tools/`, on
  Linux, macOS, and Windows. Run it locally before merging any `tools/` change.
- A validator change and its regression tests are one change. Update a `*_test.py` to
  the new correct behavior in the same commit. If the test holds the correct invariant,
  fix the validator. Never delete or weaken a test to pass. Removing a test is a
  separate cleanup change that keeps the missed-line and partial-branch totals.
- Tests follow [Test Structure](../../tools/README.md#test-structure): one file per
  module or group of checks, one parametrized table per check, a new case is a new
  row. A row stays only if it is the flagged or passing baseline, runs a path no other
  row runs, or is the only row that fails when one rule of the check is broken.
- The suite runs under `pytest -n auto`, so a test writes only under `tmp_path`.
- Worker pools in tests start with `spawn` on every OS. A pool worker sees what it
  imports and what it is passed, not state a test patched in the parent.
- Tests that read live game files live in `tools/tests/content/`. The `Content tests`
  job runs them once, on tools or game content changes. The tools test jobs skip
  that directory and check out only the few game files named in the workflow.
- `.jscpd.json` fails the quality job on one pasted block. Factor shared test setup into
  a helper.
- The `Test suite gate` check waits for validation jobs, not the baseline scan
  or comparison report. Reporting failures stay visible in Actions but do not
  fail the gate.

## Where a check runs

- Most content validators are CI-only. The `mod-tests` batch jobs in
  `.github/workflows/test-suite.yml` are the gate. `tools/validation/validator_batches.py`
  is the single list of what runs, which change groups select each validator, and which
  run without `--strict`. Its `args` are also the flags of the main baseline run, so a
  PR and main enable the same checks.
- Trailing-whitespace cleanup uses `fix_styling.py --trailing-whitespace-only` on
  staged-diff lines only, preserving untouched lines and refusing worktree/index
  mismatches. The normal commit flow stashes unstaged work first. The fixer never
  stages its output; stage the changed lines and retry when it makes a correction.
- `git commit` runs only the fast subset: the `md-validate-content` dispatcher
  (`tools/precommit_validate.py`), `validate_defines.py`, `validate_mesh_textures.py`
  on any staged `gfx/` path, and `validate_asset_data.py` on
  staged `.dds` files under `gfx/` or `map/` and `.mesh` files under `gfx/models/`. In CI,
  the file-path job checks out only DDS additions, edits and rename destinations from
  the pinned PR head. The shared workspace stays sparse, and mesh audits remain local.
  On a merge commit the dispatcher checks only the conflicted files pre-commit passes,
  plus staged deletions and rename origins.
- Run a CI-only validator locally with
  `python3 tools/validation/validate_<topic>.py --staged --no-color`. Drop `--staged`
  for a full-repo scan.
- `--strict` gates on ERROR only. A check with a standing backlog ships as WARNING until
  the backlog is cleared. The DDS art-standard check gates only changed textures;
  a manual scan reports existing art-standard violations as warnings. A new strict
  check needs a baseline audit first, see the review checklist in `tools/README.md`.
- The events batch enables `--check-ai-chance-costs` as WARNING while the existing
  backlog is reviewed. It checks relevant AI modifiers, not just their presence, and
  ignores display-only `effect_tooltip` costs. Commit hooks leave this cross-reference
  scan disabled; functional Indonesia contracts run in the `Content tests` job.
- Strictness can differ by stage. `validate_ai_equipment.py` runs without `--strict`
  locally and with it in CI.
- `git push` runs the full tools suite (`tools-pytest`, about a minute) only when the
  push changes `tools/` or config files. `tools/run_suite.py` runs it with the repo
  `.venv` interpreter when one exists; a linked worktree uses the main checkout's.
  Run `tools/dev_setup.py` to also install
  the standalone history guard as `pre-push.legacy`. It sees all branch tips in
  the push before pre-commit selects a diff.
- `validate_unused_textures.py` is a `stages: [manual]` hook. `validate_standardization.py`
  is unwired and run by hand. The `md-standardize` auto-fixer hook stays disabled.
- The Test Suite runs on every PR to `main`, drafts included. Changes under
  `tools/validation/`, `tools/linting/`, `tools/shared_utils.py`, the workflow files,
  `resources/documentation/`, or `validation_config.json` force the full suite.
- The style check is diff-scoped in CI. The nightly `main` baseline is full-repo, so
  the PR report flags only new findings, and references orphaned by a deleted
  definition surface on the nightly run. Common mistakes run full-repo in the core batch
  over `common`, `events`, `history`, and `music`. A `music/*.txt` change selects only
  that validator, through the `music` group.
- `validate_countries.py` runs in the core batch for any `common`, `history` or
  `localisation` change. It reads each tag once and checks the minimum configuration:
  duplicate, script-keyword or all-digit tags; the country definition its
  `common/country_tags/` entry names, including a `graphical_culture` present and
  listed in `common/graphicalculturetype.txt`; a history file; flag art at all three
  sizes; an English name key; a `common/names/` block; and Power Status region
  membership for every tag, landless release tags included, since a released tag
  joins only the region its `original_tag` is listed in. Country files, history files,
  names, names blocks and regions are ERROR. A missing culture, unregistered culture or missing flag art is
  WARNING: a tag MD never restyles keeps its vanilla flag, and no local HOI4 install was
  available to verify base-game-only culture fallback, so no guessed vanilla allowlist
  is used. Resolve that source/policy question before promoting either to ERROR.
- `validate_entity_references.py` warns on missing `clone` and `attach` targets when
  entity definition files change. It looks in `gfx/entities/`, `gfx/models/`, and
  the lowercased base-game and DLC manifest. It does not check clone load order,
  cultural sprite tier coverage, cosmetic-tag fallback, or whether a mod override
  hides a definition listed in the vanilla manifest.
- `validate_file_naming.py` warns on scripted localisation filename prefixes, suffixes,
  and country tags. In events and the opted-in country script directories, it also
  warns on a bare `TAG.txt` when the same folder has a `TAG_<topic>.txt` sibling.
  A standalone `TAG.txt`, the numbered naming rules, and files in other folders
  are unaffected.
- Interface changes select the focus-tree validator so removing or renaming a sprite
  can report a missing focus icon even when the focus is unchanged.
- Everything that fans out shares `cpu_budget()` in `tools/shared_utils.py`: 75% of the
  cores locally, all of them on CI. `MD_MAX_WORKERS=N` overrides it.

## Validation config

`validation_config.json` at the repo root holds every suppression list the validators and `tools/analysis/ai_path_report.py` read: false positives, exemptions, and known-good names. To add or drop an entry, edit the JSON, not the validator.

- Shape: `version`, then one object per validator script (`validate_ideas`, `check_common_mistakes`, ...), each holding named lists. A list maps each entry to the reason it is exempt. Leave the reason empty only when nobody knows it.
- Matching depends on the list. Most match whole names, `*_prefixes` and `equipment_bonus_instant_exempt` match name starts, the `validate_variables`, `validate_set_variables`, and `validate_scripted_localisation` lists match substrings (so a short entry can swallow real names), and `false_positive_patterns` holds regexes.
- `missing_auto_icon_exempt_categories` matches exact scripted-panel idea categories. It suppresses only absent implicit icons; explicit pictures, case mismatches, and WIP icons pending art are still checked.
- `shared_utils.validation_config(validator, key)` returns one list. A missing file, section, or key raises, and so does a `version` other than 1.
- Rule sets that describe the engine (block keywords, vanilla loc keys, placeholder textures, naming-convention prefixes) stay in code. Only lists that silence findings on specific content belong in the config.
- A config edit behaves like a validator edit. The file is in every disk-cache fingerprint. CI also scans existing focus files when the config changes; style checks on other files remain diff-scoped. `config_drift_test.py` pins that wiring. The workshop publisher excludes it.

## Refreshing vanilla-derived data

CI has no HOI4 install, so eight checked-in files stand in for the game. `tools/validation/refresh_vanilla_data.py` rebuilds all of them from a local install (`$HOI4_PATH`, else auto-detected from Steam's `libraryfolders.vdf` or the VS Code HOI4 extension `installPath` settings):

Files live under `tools/validation/` except the `docs` target.

| Target     | File                           | Read by                                                  |
| ---------- | ------------------------------ | -------------------------------------------------------- |
| `defines`  | `vanilla_defines.txt`          | `validate_defines.py`, the Paradox comparison (`define`) |
| `docs`     | `resources/documentation/*.md` | `validate_modifiers.py`                                  |
| `entities` | `vanilla_entities.txt`         | OOB and entity checks                                    |
| `fonts`    | `vanilla_fonts.txt`            | `validate_gfx_references.py`                             |
| `gui`      | `vanilla_gui_files.txt`        | `validate_gfx_references.py`                             |
| `paths`    | `vanilla_paths.txt`            | `validate_file_paths.py`                                 |
| `sprites`  | `vanilla_sprites.txt`          | `validate_gfx_references.py`                             |
| `ui-paths` | `vanilla_ui_paths.txt`         | `validate_gfx_references.py`                             |

- `docs` files are verbatim copies of the game's own `documentation/`.
- `fonts` feeds the undefined-font check; `gui` the MD-authored vs vanilla override split (ERROR/WARNING).
- `ui-paths` groups vanilla interface files by the path the game loads them from, for the check on what an MD file at the same path drops. It also reads the game binary (`hoi4` or `hoi4.exe`) to mark the names the engine looks up. The validator reads only the manifest, even with an install present.
- `sprites` is also read by `validate_ideas.py` (names) and `validate_decisions.py` (sizes). Lines are `GFX_name WxH`; the size is the texture's header dimensions and is absent when the sprite has no `texturefile` or the file is unreadable. Names come first so every reader that only wants names keeps working. The refresh reads ~30k texture headers and takes about a minute. Sprites from DLCs the refreshing machine does not own would drop out of the manifest; the ten music-pack sprites (`GFX_sabaton_album_art`, `GFX_*_comintern`, …) were kept by hand for that reason, so check the name diff before committing a refresh.

```bash
python3 tools/validation/refresh_vanilla_data.py
python3 tools/validation/refresh_vanilla_data.py --only docs sprites
```

Run it after every HOI4 version bump and commit the diff. Stale data does not fail CI. It produces false positives instead, which is worse: a modifier Paradox added after the last refresh reads as a typo, and a sprite added in the same patch reads as an undefined reference.

The `docs` target is a straight file copy with no reformatting, so `diff -r resources/documentation "$HOI4_PATH/documentation"` is the staleness check.

## Tooling deprecation watch

- `pre-commit/mirrors-prettier` is archived upstream. Maintained fork: `rbubley/mirrors-prettier`. Migrate next time the prettier pin needs touching.
