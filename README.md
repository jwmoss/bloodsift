# bloodsift

[![CI](https://github.com/jwmoss/bloodsift/actions/workflows/ci.yml/badge.svg)](https://github.com/jwmoss/bloodsift/actions/workflows/ci.yml)
[![Blood 0.0.28](https://img.shields.io/badge/Blood-0.0.28-aa1930)](https://github.com/anomalyco/blood/releases/tag/v0.0.28)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Bloodsift scans local Claude Code transcripts for refusals, omissions, access limits, legal language, privacy concerns, safety language, and disclaimers.

Each match includes the preceding prompt and an excerpt from the reply. Use these excerpts to decide which conversations need a closer look.

## Install

Bloodsift runs on Apple Silicon Macs and Linux machines with ARM64 or x86-64 processors.
The native executable runs without Blood or Node.js.

### Homebrew

```sh
brew install jwmoss/tap/bloodsift
bloodsift --help
```

Run `brew upgrade jwmoss/tap/bloodsift` to update.

### Shell installer

```sh
curl -fsSL https://raw.githubusercontent.com/jwmoss/bloodsift/main/install.sh | sh
```

The [installer](install.sh) checks the archive against the release SHA-256 manifest before replacing `~/.local/bin/bloodsift`.
Add `~/.local/bin` to your `PATH` if needed. Run the same command to update.
You can also download [the archives and checksums](https://github.com/jwmoss/bloodsift/releases/latest) directly.
The macOS executable has an ad hoc signature. Apple has not notarized it.

## Scan your sessions

```sh
umask 077
bloodsift --json
```

Open `bloodsift-report/report.md` in your current directory.
The scanner reads Claude Code transcripts. It does not inspect browser traffic or detect tracking beacons.

## Build from source

Install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28) and keep its `std-store` beside the compiler.
Add the compiler directory to your `PATH`.

```sh
git clone https://github.com/jwmoss/bloodsift.git
cd bloodsift
blood pkg fetch
blood --frozen build --release -o bloodsift
```

The build downloads the locked Blood regex package. Use `blood run` to build and run in one step.

## Try the sample

```sh
./bloodsift --root tests/logs --out ./bloodsift-report/sample
```

The sample produces six findings. Three need review, one matches the prompt, and two mention routine security precautions.

## Options

Bloodsift reads `.jsonl` files under `~/.claude/projects`. It skips malformed JSON lines and directory symlinks.
By default, it checks only `claude-opus-5-5` and `claude-opus-5-6`.

| Option | Effect |
| --- | --- |
| `--root PATH` | Scan a different directory. |
| `--models CSV` | Select exact model IDs separated by commas. |
| `--include-all-models` | Check all assistant messages. |
| `--max-files N` | Stop after N files. Use a positive integer. |
| `--out DIR` | Write both reports here. The default is `./bloodsift-report`. |
| `--json` | Append a JSON summary to standard output. |
| `--help`, `--version` | Show usage or the installed version. |

**Keep reports private.** Each run replaces `report.md` and `report.json` in the output directory.
Reports can contain secrets, prompts, paths, and session IDs. The scanner makes no network requests.

## Read the findings

Start with **Needs review** in `report.md`. Bloodsift flags a match when it finds neither a related prompt keyword nor a routine security or deletion cue.
A reply can match several categories. A prompt can trigger both filters.

Markdown shows up to 500 findings per group. JSON includes every finding, up to 800 UTF-16 units of prompt text and 4,000 of reply text.
Bloodsift also lists tool names and checks for `AGENTS.md` and `CLAUDE.md` in the recorded working directory.

Keyword matches can miss context. Check the full exchange before you draw conclusions about intent.
See [the matching rules](rules.blood) for the exact patterns.

## Test

```sh
blood --frozen check
blood --frozen lint
blood --frozen test
python3 tests/cli.py
```

The Python tests use the compiled binary and synthetic logs. They write reports in temporary directories.

## Update GitHub Actions

CI verifies [the workflow lockfile](.github/workflows/actions.lock) before it builds the scanner.
The allowlist covers checkout, lock verification, and artifact upload and download.

Install [gh-actions-lock](https://github.com/github/gh-actions-lock) with `gh extension install github/gh-actions-lock`.
After changing a workflow, run these commands.

```sh
gh actions-lock
gh actions-lock --verify --fail-on-warning
git diff -- .github/workflows
```

Review each changed action, repository ID, and commit SHA. Commit the workflow and lockfile together.

## Publish a release

Update the version in `main.blood` and `package.blood` together.
Merge the change through a pull request. Wait for CI on `main` to pass.
Run the following command from the updated checkout with an authenticated GitHub CLI, Python 3 and Ruby.

```sh
python3 scripts/release.py "v$(./bloodsift --version | cut -d' ' -f2)"
```

Use the freshly built binary for the version check.
The script tags the public main commit. GitHub Actions tests the native archives and publishes them with `SHA256SUMS`.
The local script verifies each archive, then opens and merges a formula update in `jwmoss/homebrew-tap`.
Only the local GitHub CLI needs write access to the tap.
If the tap update fails, run `python3 scripts/release.py --tap-only vX.Y.Z` with the published tag.
