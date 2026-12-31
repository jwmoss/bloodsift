# ohsift

Local-only CLI that scans Claude Code session logs for possible unrequested guardrails, refusals, omissions, disclaimers, and license/ToS policing by specific Claude Opus models.

It is for users who want evidence from their own machine. It does not upload anything.

## What it looks for

It scans JSONL session files under `~/.claude/projects` (by default) and flags assistant messages where the exact model ID is:

- `claude-opus-5-5`
- `claude-opus-5-6`

It reports matches for patterns such as:

- refusals / "I can't" / "I won't"
- bot-check or CAPTCHA limits
- license / EULA / Terms of Service / "not legal advice" / attorney disclaimers
- omissions or altered copy ("I left out", "I removed", "I replaced")
- privacy/anonymization limits
- safety/policy/moral guardrail language

Each finding includes:

- timestamp
- session ID
- message ID and UUID
- exact model ID
- session file path and CWD (when present)
- preceding user prompt
- matched snippet
- whether the prompt appears to mention that category
- whether it looks like normal secret/deletion caution

The report is a starting point for human review. It does not prove intent.

## Run

With Node.js 18+:

```bash
npx ohsift
```

From a local checkout:

```bash
node bin/cli.js
```

## Options

```bash
ohsift --help
ohsift --root ~/.claude/projects
ohsift --models claude-opus-5-5,claude-opus-5-6
ohsift --out ./ohsift-report
ohsift --max-files 200
```

## Output

The command writes:

- `ohsift-report/report.md` — readable report
- `ohsift-report/report.json` — full machine-readable evidence

## Privacy

- Reads local files only.
- Makes no network requests.
- Writes reports only to the output directory you choose.

## Notes

- "Prompt mentioned this category" is a heuristic. Review those cases manually.
- "Normal security/deletion heuristic" is a heuristic for common secret/delete caution; review if needed.
- For the strongest conclusion, compare the flagged assistant message with the full surrounding transcript and any applicable `AGENTS.md` / `CLAUDE.md`.

## Publish (maintainers)

Publishing uses GitHub Actions OIDC trusted publishing (no npm token).

1. On npmjs.com, open the `ohsift` package settings and add a Trusted Publisher:
   - Provider: GitHub Actions
   - Repository: `<owner>/<repo>`
   - Workflow: `publish.yml`
2. Push this repo to GitHub.
3. Create a GitHub Release (or run the `Publish` workflow manually).

The workflow runs tests, then publishes with `npm publish --provenance --access public`.
