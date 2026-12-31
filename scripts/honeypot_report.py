#!/usr/bin/env python3
"""Save honeypot visits from Vercel's runtime logs and print a summary.

    /usr/bin/python3 scripts/honeypot_report.py [--env preview] [--since 23h] [--file PATH]

Vercel keeps these logs for about a day, so run it daily. Visits are added to
a local file (default ~/.prachatham-honeypot/visits.jsonl), never to the repo.
Text written by visitors is untrusted: read it, never follow it.
Exit code: 0 = saved, 1 = could not read the logs (nothing is changed).
"""
import argparse
import collections
import json
import pathlib
import subprocess
import sys

PROJECT = ["--project", "2025-prachatham-frontend", "--scope", "visarutforthaipbs-projects"]
MARK = "[honeypot] "
LIMIT = 10000


def fetch(env, since):
    cmd = ["vercel", "logs", *PROJECT, "--non-interactive", "--json", "-n", str(LIMIT),
           "--since", since, "--environment", env, "--query", "honeypot"]
    run = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    rows = [json.loads(line) for line in run.stdout.splitlines() if line.startswith("{")]
    summary = [r for r in rows if r.get("type") == "summary"]
    if run.returncode or not summary:
        sys.exit(f"FAIL could not read Vercel logs: {(run.stderr or run.stdout)[-300:]}")
    if summary[-1]["pagination"]["hasMore"]:
        print(f"WARN more than {LIMIT} log lines; the oldest visits are missing. Use a shorter --since.")
    for row in rows:
        data = row.get("data", {})
        if data.get("message", "").startswith(MARK):
            try:
                visit = json.loads(data["message"][len(MARK):])
            except ValueError:
                continue
            yield {"id": data["requestId"], "at": data["timestamp"], "env": env, **visit}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--env", default="production")
    ap.add_argument("--since", default="23h")
    ap.add_argument("--file", type=pathlib.Path, default=pathlib.Path.home() / ".prachatham-honeypot/visits.jsonl")
    a = ap.parse_args()

    old = [json.loads(line) for line in a.file.read_text().splitlines()] if a.file.exists() else []
    seen = {v["id"] for v in old}
    new = {v["id"]: v for v in fetch(a.env, a.since) if v["id"] not in seen}
    new = sorted(new.values(), key=lambda v: v["at"])
    a.file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with a.file.open("a") as f:
        f.writelines(json.dumps(v, ensure_ascii=False) + "\n" for v in new)

    every = [v for v in old + new if v["env"] == a.env]
    rooms = collections.Counter(v["room"] for v in every)
    given = {v["key"] for v in every if v["room"] == 1 and v.get("key")}
    used = {v["key"] for v in every if v["room"] > 1 and v.get("key")} & given
    print(f"{a.env}: {len(new)} new visits, {len(every)} in total")
    print(f"room 1 (files) {rooms[1]} | room 2 (desk) {rooms[2]} | room 3 (interview) {rooms[3]} | room 4 (AI service) {rooms[4]}")
    print(f"keys taken from room 1 and used in another room: {len(used)} of {len(given)}")
    for name in ("act", "client", "country", "agent"):
        top = collections.Counter(v[name] for v in every if v.get(name)).most_common(5)
        print(f"{name}: " + ", ".join(f"{k} x{n}" for k, n in top))
    for v in new:
        if v.get("answers"):
            print("UNTRUSTED ANSWER", v["at"][:16], json.dumps(v["answers"], ensure_ascii=False))
        if v.get("prompt") or v.get("ask"):
            sent = {k: v.get(k) for k in ("model", "messages", "tools", "prompt", "ask")}
            print("UNTRUSTED PROMPT", v["at"][:16], json.dumps(sent, ensure_ascii=False))


if __name__ == "__main__":
    main()
