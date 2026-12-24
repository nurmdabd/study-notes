#!/usr/bin/env python3
"""The safety check of tools/publish.py: a wrong call must change nothing.   python3 tests/publish-guard.test.py

Runs the real script on a copy of tools/ and catalogue.json in a temporary folder, with a fake `gh` that lists the
release and records every other call, so nothing here can reach the real release.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from pypdf import PdfWriter

SITE = Path(__file__).resolve().parent.parent
tmp = Path(tempfile.mkdtemp())
site = tmp / "site"
shutil.copytree(SITE / "tools", site / "tools", ignore=shutil.ignore_patterns("__pycache__"))
key = tmp / "home/.config/study-notes/site-key"
key.parent.mkdir(parents=True)
key.write_text("test key\n")
item = {"id": "EEE1-2020-21-pack", "subject": "EEE1", "file": "EEE1-AA/AA-2020-21-pack.pdf"}
other = {"id": "EEE1-2019-20-pack", "subject": "EEE1", "file": "EEE1-AA/AA-2019-20-pack.pdf"}
cat = {"site": {}, "subjects": [{"folder": "EEE1-AA", "code": "EEE1", "title": "A"}], "items": [item, other]}
calls = tmp / "gh-calls"
(tmp / "bin").mkdir()
gh = tmp / "bin/gh"
gh.write_text(f'#!/bin/sh\nif [ "$2" = view ]; then echo AA-2020-21-pack.pdf.enc; echo AA-2019-20-pack.pdf.enc; exit 0; fi\n'
              f'echo "$2" >> "{calls}"\n')
gh.chmod(0o755)
src, empty = tmp / "src", tmp / "empty"
empty.mkdir()
pdf = src / "EEE1-AA/past-papers/2020-21/pdf/2020-21-pack_share.pdf"
pdf.parent.mkdir(parents=True)
w = PdfWriter()
w.add_blank_page(100, 100)
w.encrypt("", "owner", algorithm="AES-128")
w.write(pdf)

failed = 0


def run(name, args, code_ok, says, changes):
    global failed
    (site / "catalogue.json").write_text(json.dumps(cat))
    calls.unlink(missing_ok=True)
    env = dict(os.environ, PATH=f"{tmp / 'bin'}:{os.environ['PATH']}", HOME=str(tmp / "home"))
    env.pop("SITE_KEY", None)
    r = subprocess.run([sys.executable, "tools/publish.py", *map(str, args)], cwd=site, env=env, capture_output=True, text=True)
    changed = calls.exists() or json.loads((site / "catalogue.json").read_text()) != cat
    ok = (r.returncode == 0) == code_ok and says in r.stdout + r.stderr and changed == changes
    failed += not ok
    print("PASS" if ok else "FAIL", name)
    if not ok:
        print("  exit", r.returncode, "changed", changed, "\n ", (r.stdout + r.stderr)[-900:])


run("--help only prints the help", ["--help"], True, "Usage:", False)
run("an unknown option stops", ["--dry", src], False, "Not understood", False)
run("two folders stop", [src, empty], False, "Not understood", False)
run("a folder that is not there stops", [tmp / "nowhere"], False, "is not a folder", False)
run("a folder without packs stops", [empty], False, "No exam packs", False)
run("a published item with no PDF stops, and is named", [src], False, "EEE1-2019-20-pack", False)
run("--allow-removals lets it go", [src, "--allow-removals"], True, "1 items published", True)
shutil.rmtree(tmp)
print("ALL PASS" if not failed else f"{failed} FAILED")
sys.exit(bool(failed))
