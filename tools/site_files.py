#!/usr/bin/env python3
"""Only the PDFs ticked on the admin page are in this public repo.

Every site file (each item's PDF, and a question analysis's .json) is kept, encrypted, as an asset of this repo's
release `site-files` (`<file name>.enc`, AES-256 with the key `SITE_KEY`). The repo itself holds only the files of
the items that are visible on the site: ticked on the admin page (known, not hidden, subject not hidden; the same rule
as index.html's hidden()). catalogue.json lists every item, ticked or not, with each file's SHA-256 (`sha`, `data_sha`).

    python3 tools/site_files.py sync      # bring the folder in line with settings.json: fetch, check, remove
    python3 tools/site_files.py check     # the key and the release work (one small file, decrypted and verified)

`sync` downloads and decrypts the files of visible items that are missing here or differ from the catalogue, and deletes
the files of items that are not visible (or no longer listed). It prints what it did; with --github-output it also
writes `changed=` and `removed=` for the workflow (.github/workflows/site-files.yml), which commits the result and,
when something was removed, restarts the repo's history so the removed file is gone from it too.

The key: the environment variable SITE_KEY, else the file ~/.config/study-notes/site-key (the laptop). The workflow
has it as the repository secret SITE_KEY. A cloud session needs SITE_KEY set to publish.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent
RELEASE = "site-files"
REPO = "nurmdabd/study-notes"
KEY_FILE = Path.home() / ".config" / "study-notes" / "site-key"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def key_file():
    """A file holding the key, for openssl's -pass file: (a temporary one when the key comes from SITE_KEY)."""
    if os.environ.get("SITE_KEY"):
        f = tempfile.NamedTemporaryFile("w", delete=False)
        f.write(os.environ["SITE_KEY"].strip() + "\n")
        f.close()
        return Path(f.name)
    if KEY_FILE.exists():
        return KEY_FILE
    sys.exit(f"no key: set SITE_KEY or create {KEY_FILE} (the repository secret SITE_KEY holds the same key)")


def openssl(mode, src, dst, key):
    args = ["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", "-pass", f"file:{key}",
            "-in", str(src), "-out", str(dst)]
    if mode == "decrypt":
        args.insert(3, "-d")
    else:
        args.insert(3, "-salt")
    subprocess.run(args, check=True)


def item_files(it):
    """[(site path, sha)] of an item: its PDF, and the question analysis's data file."""
    out = [(it["file"], it.get("sha"))]
    if it.get("data"):
        out.append((it["data"], it.get("data_sha")))
    return out


def visible(it, st):
    h = st.get("hidden") or {}
    ks, ki = st.get("known_subjects"), st.get("known_items")
    return not (it["subject"] in (h.get("subjects") or []) or it["id"] in (h.get("items") or [])
                or (isinstance(ks, list) and it["subject"] not in ks)
                or (isinstance(ki, list) and it["id"] not in ki))


def site_files_here():
    return {p.relative_to(SITE).as_posix() for pat in ("EEE*/*.pdf", "EEE*/*.json") for p in SITE.glob(pat)}


def release_assets():
    r = subprocess.run(["gh", "release", "view", RELEASE, "-R", REPO, "--json", "assets", "-q", ".assets[].name"],
                       capture_output=True, text=True)
    return set(r.stdout.split()) if r.returncode == 0 else None


def asset(rel):
    return Path(rel).name + ".enc"


def sync(fresh=None, github_output=None):
    """fresh: {site path: local file already decrypted (publish.py's new copies)}; copied instead of downloaded."""
    fresh = fresh or {}
    cat = json.loads((SITE / "catalogue.json").read_text(encoding="utf-8"))
    sp = SITE / "settings.json"
    st = json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else {}
    want = {}
    for it in cat["items"]:
        if visible(it, st):
            for rel, digest in item_files(it):
                want[rel] = digest
    here = site_files_here()
    removed = sorted(here - set(want))
    for rel in removed:
        (SITE / rel).unlink()
        print(f"  removed {rel}")
    todo = [rel for rel, d in want.items() if rel not in here or (d and sha256(SITE / rel) != d)]
    added, failed = [], []
    if todo:
        key = None
        with tempfile.TemporaryDirectory() as tmp:
            need = [rel for rel in todo if rel not in fresh]
            if need:
                key = key_file()
                args = ["gh", "release", "download", RELEASE, "-R", REPO, "-D", tmp, "--clobber"]
                for rel in need:
                    args += ["-p", asset(rel)]
                subprocess.run(args, check=False)
            for rel in todo:
                dest = SITE / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                if rel in fresh:
                    src = Path(fresh[rel])
                else:
                    enc = Path(tmp) / asset(rel)
                    if not enc.exists():
                        failed.append(rel)
                        print(f"  ✗ {rel}: {asset(rel)} is not in the release {RELEASE}")
                        continue
                    src = Path(tmp) / Path(rel).name
                    openssl("decrypt", enc, src, key)
                if want[rel] and sha256(src) != want[rel]:
                    failed.append(rel)
                    print(f"  ✗ {rel}: checksum differs from catalogue.json; left out")
                    continue
                with open(src, "rb") as a, open(dest, "wb") as b:
                    b.write(a.read())
                added.append(rel)
                print(f"  added {rel}")
        if key and os.environ.get("SITE_KEY"):
            key.unlink()
    print(f"site files: {len(want)} visible, {len(added)} added, {len(removed)} removed, {len(failed)} failed")
    if github_output:
        with open(github_output, "a") as f:
            f.write(f"changed={'true' if added or removed else 'false'}\nremoved={'true' if removed else 'false'}\n")
    if failed:
        sys.exit(1)
    return added, removed


def check():
    """Download, decrypt and verify the smallest file of the release: proves the key and the release work."""
    cat = json.loads((SITE / "catalogue.json").read_text(encoding="utf-8"))
    files = {rel: d for it in cat["items"] for rel, d in item_files(it) if d}
    r = subprocess.run(["gh", "release", "view", RELEASE, "-R", REPO, "--json", "assets",
                        "-q", ".assets[] | [.name, .size] | @tsv"], capture_output=True, text=True, check=True)
    sizes = dict((n, int(z)) for n, z in (line.split("\t") for line in r.stdout.splitlines()))
    rel = min((rel for rel in files if asset(rel) in sizes), key=lambda rel: sizes[asset(rel)])
    key = key_file()
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["gh", "release", "download", RELEASE, "-R", REPO, "-D", tmp, "-p", asset(rel)], check=True)
        out = Path(tmp) / "plain"
        openssl("decrypt", Path(tmp) / asset(rel), out, key)
        ok = sha256(out) == files[rel]
    if os.environ.get("SITE_KEY"):
        key.unlink()
    print(f"check: {rel} {'decrypts and matches catalogue.json' if ok else 'does NOT match catalogue.json'}")
    if not ok:
        sys.exit(1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest="cmd", required=True)
    p = sp.add_parser("sync")
    p.add_argument("--github-output", default=os.environ.get("GITHUB_OUTPUT"))
    sp.add_parser("check")
    a = ap.parse_args()
    if a.cmd == "sync":
        sync(github_output=a.github_output)
    else:
        check()


if __name__ == "__main__":
    main()
