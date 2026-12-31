"""Publish a reviewed main commit and update the Homebrew tap via a pull request."""

import argparse
import base64
import hashlib
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path

REPO = "jwmoss/bloodsift"
TAP = "jwmoss/homebrew-tap"
TARGETS = ("macos-arm64", "linux-arm64", "linux-x86_64")


def run(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


def api(endpoint, method="GET", **fields):
    args = ["gh", "api", "--method", method, f"repos/{endpoint}"]
    for key, value in fields.items():
        args.extend(["-f", f"{key}={value}"])
    return json.loads(run(*args))


def publish(tag):
    head = api(f"{REPO}/commits/main")["sha"]
    if head != run("git", "rev-parse", "HEAD") or api(REPO)["private"]:
        raise SystemExit("Check out the public main branch tip before publishing.")
    if f'version: "{tag[1:]}"' not in run("git", "show", "HEAD:package.blood"):
        raise SystemExit("Tag and package version differ.")
    refs = api(f"{REPO}/git/matching-refs/tags/{tag}")
    existing = next((r for r in refs if r["ref"] == f"refs/tags/{tag}"), None)
    if existing:
        if existing["object"]["sha"] != head:
            raise SystemExit("This tag already points to a different commit.")
    else:
        checks = api(f"{REPO}/commits/{head}/check-runs")["check_runs"]
        passed = {
            c["name"]
            for c in checks
            if c["app"]["slug"] == "github-actions" and c["conclusion"] == "success"
        }
        if not {"test", "verify-lockfile"} <= passed:
            raise SystemExit("Wait for main CI to pass before tagging.")
        api(f"{REPO}/git/refs", "POST", ref=f"refs/tags/{tag}", sha=head)
    print(f"Waiting for {tag} at https://github.com/{REPO}/actions", flush=True)
    for _ in range(90):
        releases = api(f"{REPO}/releases")
        if any(r["tag_name"] == tag and not r["draft"] for r in releases):
            return
        time.sleep(10)
    raise SystemExit("Release unavailable. Check Actions before retrying.")


def formula(tag, hashes):
    def source(target, indent):
        asset = f"bloodsift-{target}.tar.gz"
        url = f"https://github.com/{REPO}/releases/download/{tag}/{asset}"
        return f'url "{url}"\n{" " * indent}sha256 "{hashes[asset]}"'

    return f'''# typed: strict
# frozen_string_literal: true

# Native builds from the Bloodsift release.
class Bloodsift < Formula
  desc "Review local Claude Code transcripts for refusals and omissions"
  homepage "https://github.com/{REPO}"
  version "{tag[1:]}"
  license "MIT"

  on_macos do
    depends_on arch: :arm64

    on_arm do
      {source("macos-arm64", 6)}
    end
  end

  on_linux do
    on_arm do
      {source("linux-arm64", 6)}
    end

    on_intel do
      {source("linux-x86_64", 6)}
    end
  end

  def install
    bin.install "bloodsift"
  end

  test do
    assert_equal "bloodsift #{{version}}", shell_output("#{{bin}}/bloodsift --version").strip
    (testpath/"logs").mkpath
    system bin/"bloodsift", "--root", testpath/"logs"
    assert_path_exists testpath/"bloodsift-report/report.json"
  end
end
'''


def verified_formula(tag):
    release = api(f"{REPO}/releases/latest")
    if release["tag_name"] != tag:
        raise SystemExit("Only the latest public release can update the tap.")
    with tempfile.TemporaryDirectory() as folder:
        run(
            "gh",
            "release",
            "download",
            tag,
            "-R",
            REPO,
            "-D",
            folder,
            "-p",
            "SHA256SUMS",
            "-p",
            "bloodsift-*.tar.gz",
        )
        hashes = {}
        for target in TARGETS:
            name = f"bloodsift-{target}.tar.gz"
            hashes[name] = hashlib.sha256(
                (Path(folder) / name).read_bytes()
            ).hexdigest()
        sums = (Path(folder) / "SHA256SUMS").read_text().splitlines()
        if sorted(sums) != sorted(
            f"{digest}  {name}" for name, digest in hashes.items()
        ):
            raise SystemExit("Release checksums do not match.")
        text = formula(tag, hashes)
        path = Path(folder) / "bloodsift.rb"
        path.write_text(text)
        run("ruby", "-c", path)
        return text


def update_tap(tag, text):
    branch = f"bloodsift-{tag}"
    path = "Formula/bloodsift.rb"
    title = f"chore: update bloodsift to {tag}"
    base = api(f"{TAP}/commits/main")["sha"]
    tree = api(f"{TAP}/git/trees/{base}?recursive=1")
    current = next((item for item in tree["tree"] if item["path"] == path), None)
    body = base64.b64encode(text.encode()).decode()
    if (
        current
        and api(f"{TAP}/contents/{path}?ref={base}")["content"].replace("\n", "")
        == body
    ):
        print("Homebrew is already up to date.")
        return
    if not api(f"{TAP}/git/matching-refs/heads/{branch}"):
        api(f"{TAP}/git/refs", "POST", ref=f"refs/heads/{branch}", sha=base)
    tip = api(f"{TAP}/commits/{branch}")["sha"]
    if tip == base:
        fields = {"sha": current["sha"]} if current else {}
        result = api(
            f"{TAP}/contents/{path}",
            "PUT",
            message=title,
            branch=branch,
            content=body,
            **fields,
        )
        tip = result["commit"]["sha"]
    diff = api(f"{TAP}/compare/{base}...{tip}")
    if (
        diff["status"] != "ahead"
        or [f["filename"] for f in diff["files"]] != [path]
        or api(f"{TAP}/contents/{path}?ref={tip}")["content"].replace("\n", "") != body
    ):
        raise SystemExit("Unexpected changes on the tap branch. Review them manually.")
    prs = api(f"{TAP}/pulls?head=jwmoss:{branch}&base=main&state=open")
    pr = (
        prs[0]
        if prs
        else api(
            f"{TAP}/pulls",
            "POST",
            title=title,
            head=branch,
            base="main",
            body=f"Verify all three release archives against SHA256SUMS for {REPO} {tag}.",
        )
    )
    print(pr["html_url"], flush=True)
    run(
        "gh",
        "pr",
        "merge",
        str(pr["number"]),
        "-R",
        TAP,
        "--squash",
        "--match-head-commit",
        tip,
        "--subject",
        title,
    )
    if not api(f"{TAP}/pulls/{pr['number']}")["merged"]:
        raise SystemExit("The tap pull request still needs review.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("--tap-only", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"v\d+\.\d+\.\d+", args.tag, flags=re.ASCII):
        parser.error("Use a stable tag such as v1.0.0.")
    if not args.tap_only:
        publish(args.tag)
    update_tap(args.tag, verified_formula(args.tag))
