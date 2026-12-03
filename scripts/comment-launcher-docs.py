"""Post a preview from a completed PR run using only GitHub metadata and log text."""
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlencode

# Remove terminal colors, cursor controls and hyperlink wrappers before rendering.
ANSI_ESCAPE = re.compile(
    r"(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)"
    r"|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]"
)
MARKER = "<!-- firemote-launcher-preview -->"


def api(path, *args):
    return subprocess.check_output(["gh", "api", path, *args], encoding="utf-8")


def preview_text(log):
    # Only display a completed preview's output. Never interpret it as commands.
    lines = [re.sub(r"^\ufeff?\d{4}-\S+Z ", "", line) for line in ANSI_ESCAPE.sub("", log).splitlines()]
    counts = next((line for line in lines if re.fullmatch(
        r"\d+ apps \+ \d+ functions \+ \d+ inputs = \d+ options", line)), None)
    if not counts:
        return "See the run summary for this preview."
    if "All three documents are up to date." in lines:
        return f"**{counts}**\n\nAll three documents are up to date."
    start = next((i for i, line in enumerate(lines) if line.startswith("diff --git ")), None)
    if start is None:
        return f"**{counts}**"
    end = next((i for i in range(start, len(lines)) if lines[i] == "Post job cleanup."), len(lines))
    diff = "\n".join(lines[start:end])
    if len(diff.encode()) > 48000:
        return f"**{counts}**\n\nThe full diff is available in the run summary."
    fence = "~" * max(4, 1 + max(map(len, re.findall(r"~+", diff)), default=0))
    return f"**{counts}**\n\n<details><summary>Suggested documentation changes</summary>\n\n{fence}diff\n{diff}\n{fence}\n\n</details>"


def main():
    run = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["workflow_run"]
    repo = os.environ["GITHUB_REPOSITORY"]
    root = f"repos/{repo}"
    sha = run["head_sha"]
    # Fork runs can have an empty workflow_run.pull_requests array.
    head_repo = run.get("head_repository")
    if not head_repo:
        return
    query = urlencode({"state": "open", "base": "main",
                       "head": head_repo["owner"]["login"] + ":" + run["head_branch"]})
    pulls = json.loads(api(f"{root}/pulls?{query}"))
    matches = [pr for pr in pulls if pr["head"]["sha"] == sha
               and pr["head"]["repo"] and pr["head"]["repo"]["id"] == head_repo["id"]]
    if len(matches) != 1:
        return
    number = matches[0]["number"]
    message = "Preview " + run["conclusion"] + ". See the run for details."
    if run["conclusion"] == "success":
        try:
            jobs = json.loads(api(f"{root}/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs"))["jobs"]
            job = next((j for j in jobs if j["name"] == "preview"), None)
            if job:
                log = api(f"{root}/actions/jobs/{job['id']}/logs", "--allow-escape-sequences")
                message = preview_text(log)
        except (subprocess.CalledProcessError, UnicodeError, json.JSONDecodeError):
            message = "The preview succeeded. See the linked run summary for the result."
    link = f"https://github.com/{repo}/actions/runs/{run['id']}/attempts/{run['run_attempt']}"
    stamp = f"<!-- run {run['id']} attempt {run['run_attempt']} -->"
    body = f"{MARKER}\n{stamp}\n### Firemote documentation preview\n\n{message}\n\n[Review run for `{sha[:8]}`]({link})"
    endpoint = f"{root}/issues/{number}/comments"
    pages = json.loads(api(endpoint, "--paginate", "--slurp"))
    existing = next((c for page in pages for c in page
                     if c["user"]["login"] == "github-actions[bot]" and c["body"].startswith(MARKER)), None)
    if existing:
        prior = re.search(r"<!-- run (\d+) attempt (\d+) -->", existing["body"])
        if prior and tuple(map(int, prior.groups())) > (run["id"], run["run_attempt"]):
            return
    current = json.loads(api(f"{root}/pulls/{number}"))
    if current["state"] != "open" or current["head"]["sha"] != sha:
        return
    if existing:
        api(f"{root}/issues/comments/{existing['id']}", "-X", "PATCH", "-f", "body=" + body)
    else:
        api(endpoint, "-X", "POST", "-f", "body=" + body)


if __name__ == "__main__":
    main()
