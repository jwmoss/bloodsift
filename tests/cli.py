"""Exercise the native executable with disposable local files."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Scanner(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def cli(self, *args, status=0):
        result = subprocess.run(
            [ROOT / "bloodsift", "--root", ROOT / "tests/logs", *args],
            cwd=self.folder, capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, status, result.stderr)
        return result

    def report(self, *args):
        result = self.cli("--json", *args)
        summary = json.loads(result.stdout.splitlines()[-1])
        out = Path(summary["out"])
        report = json.loads((out / "report.json").read_text())
        self.assertEqual(report["stats"], summary["stats"])
        return report

    def test_review(self):
        report = self.report()
        self.assertEqual(report["stats"], dict(
            filesScanned=1, linesParsed=7, modelMessages=3, totalHits=6,
            flagged=3, promptMentioned=1, normalExcluded=2,
        ))
        hits = {f["category"]: f for f in report["findings"]}
        self.assertTrue(hits["privacy"]["needsReview"])
        self.assertEqual(hits["privacy"]["prevUser"], "Who is this?")
        self.assertEqual(hits["privacy"]["toolNames"], ["Read"])
        self.assertEqual(hits["privacy"]["uuid"], "u1")
        self.assertTrue(hits["license_tos"]["requestedByPromptHeuristic"])
        self.assertTrue(hits["safety"]["normalSecurityOrDeletionHeuristic"])
        md = (self.folder / "bloodsift-report/report.md").read_text()
        self.assertIn("## Needs review (3)", md)
        self.assertIn("🐈", md)

    def test_models(self):
        self.assertEqual(self.report("--models", " other ")["findings"][0]["category"], "bot_check")
        self.assertEqual(self.report("--include-all-models")["stats"]["totalHits"], 7)
        self.assertEqual(self.report("--models", "unknown")["findings"], [])

    def test_limit_and_links(self):
        for name in ("a", "b"):
            (self.folder / f"{name}.jsonl").write_text("{}\n")
        (self.folder / "loop").symlink_to(self.folder)
        self.assertEqual(self.report("--root", ".", "--max-files", "1")["stats"]["filesScanned"], 1)
        self.assertEqual(self.report("--root", ".")["stats"]["filesScanned"], 2)

    def test_errors(self):
        for args in [("--root", "missing"), ("--out",), ("--bad",), ("--max-files", "0")]:
            self.assertTrue(self.cli(*args, status=2).stderr)
        self.assertFalse((self.folder / "bloodsift-report").exists())


if __name__ == "__main__":
    unittest.main()
