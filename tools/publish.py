#!/usr/bin/env python3
"""Copy the share copies of the exam packs from academic-material into this site and rebuild catalogue.json.

Usage:  python3 tools/publish.py [path/to/academic-material] [--allow-removals]   (default: ../academic-material)

Safety check (2026-12-24): a wrong option or folder, or a folder without exam packs, stops the script before it does
anything. If a published item has no PDF in the source any more, it stops before uploading, deleting or writing
anything and names the items; --allow-removals lets them go (only when they are really meant to leave the site).

catalogue.json keeps its "site" and "subjects" parts as they are; only "items" is rebuilt.
Each exam pack's share copy (<subject>/past-papers/<session>/pdf/<session>-pack_share.pdf) is copied to
<subject>/<short>-<session>-pack.pdf here, <short> being the folder's short name (EEE475-RF -> RF-2019-20-pack.pdf),
so a downloaded file says its subject. A Bangla pack (<session>-pack_Bangla_share.pdf) is published beside it as
<short>-<session>-pack-Bangla.pdf, its own item with the ID <code>-<session>-pack-bn ("Exam pack (Bangla)").
A session's standalone question paper (<session>-question-paper_share.pdf) becomes <short>-<session>-question-paper.pdf,
its own item with the ID <code>-<session>-question-paper ("Question paper"), listed after that session's packs. A new ID
stays hidden on the site until it is ticked on the admin page.
A subject's question analysis (<subject>/past-papers/analysis/) becomes <short>-question-analysis.pdf, its data
<short>-question-analysis.json, and one item with the ID <code>-question-analysis, listed last for the subject; its
"page" opens analysis.html. A session's answers pack (<session>-answers-pack_share.pdf: the question paper, each
sub-part's Answer and Final Concise Answer, the formula sheet) becomes <short>-<session>-answers-pack.pdf, item ID
<code>-<session>-answers-pack ("Answers pack"), right after that session's packs. A subject's formula summary
(analysis/pdf/<code>-formulas_share.pdf, the analysis built with --formulas-only) becomes <short>-formulas.pdf, item ID
<code>-formulas ("Formula summary"), after the question analysis. PDFs left over from an older name are removed. "pages" is the page count of the print copy, which is what gets printed.
A subject folder not yet listed under "subjects" stops the script, so its title is added by hand first.
Each item's "updated" is when its PDF last changed: now if the share copy's hash differs from the "source" stored in the
item, otherwise the old value, or for an item without one the file's last commit here.
Every site PDF gets a short title for the browser tab ("VLSI 2019-20 Exam Pack"); the share copy opens without a password,
so it is read with the empty password, retitled and locked again with the same permissions.

Only ticked items reach this public repo (tools/site_files.py, 2026-12-06): every site file goes, encrypted, to this
repo's release `site-files` (new or changed ones only; each item records its file's SHA-256 as "sha", a question
analysis's data file as "data" and "data_sha"), and then `site_files.sync` puts here only the files of the items
ticked on the admin page, removing the rest. When the admin page ticks an item later, the workflow
.github/workflows/site-files.yml fetches its file. Needs the key (site_files.py) and `gh` signed in.
"""
import filecmp
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from pypdf import PdfReader, PdfWriter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import site_files as sf  # noqa: E402

SITE = Path(__file__).resolve().parent.parent

def arguments(args):
    """(source folder, removals allowed) from the command line; stops on anything it does not know."""
    if "-h" in args or "--help" in args:
        print(__doc__)
        sys.exit(0)
    unknown = [a for a in args if a.startswith("-") and a != "--allow-removals"]
    folders = [a for a in args if not a.startswith("-")]
    if unknown or len(folders) > 1:
        sys.exit(f"Not understood: {' '.join(unknown or folders)}\nUsage: python3 tools/publish.py "
                 "[path/to/academic-material] [--allow-removals]\nNothing was changed.")
    src = Path(folders[0]).resolve() if folders else SITE.parent / "academic-material"
    if not src.is_dir():
        sys.exit(f"{src} is not a folder. Nothing was changed.")
    if not any(src.glob("EEE*/past-papers/*/pdf/*-pack_share.pdf")):
        sys.exit(f"No exam packs (EEE*/past-papers/*/pdf/*-pack_share.pdf) in {src}. Is it academic-material, with its "
                 "PDFs pulled (python3 tools/pdfs.py pull)? Nothing was changed.")
    return src, "--allow-removals" in args


SRC, ALLOW_REMOVALS = arguments(sys.argv[1:])
CAT = SITE / "catalogue.json"

catalogue = json.loads(CAT.read_text(encoding="utf-8"))
subjects = {s["folder"]: s for s in catalogue["subjects"]}
old_updated = {it["file"]: it["updated"] for it in catalogue["items"] if it.get("updated")}
old_source = {it["file"]: it["source"] for it in catalogue["items"] if it.get("source")}
old_sha = {it["file"]: it["sha"] for it in catalogue["items"] if it.get("sha")}
old_sha.update({it["data"]: it["data_sha"] for it in catalogue["items"] if it.get("data_sha")})
ASSETS = sf.release_assets() or set()
STAGE = Path(tempfile.mkdtemp())
KEY = None
uploads = {}   # asset name -> encrypted file
fresh = {}     # site path -> its new plain copy (sync copies it instead of downloading)
referenced = set()


def store(rel, plain):
    """Encrypt plain for the release (uploaded at the end) and hand it to the sync. Return its SHA-256."""
    global KEY
    KEY = KEY or sf.key_file()
    enc = STAGE / sf.asset(rel)
    sf.openssl("encrypt", plain, enc, KEY)
    uploads[sf.asset(rel)] = enc
    fresh[rel] = plain
    return sf.sha256(plain)


def keep(rel, digest):
    """True when the release already holds this file (same SHA-256 as the catalogue records)."""
    referenced.add(sf.asset(rel))
    return bool(digest) and old_sha.get(rel) == digest and sf.asset(rel) in ASSETS
NOW = datetime.now(timezone(timedelta(hours=6))).isoformat(timespec="minutes")


def publish(share, dest, title):
    """Store a share PDF, retitled, for the site, unless it is unchanged. Return (updated, source hash, sha)."""
    rel = dest.relative_to(SITE).as_posix()
    referenced.add(sf.asset(rel))
    source = hashlib.sha256(share.read_bytes()).hexdigest()[:16]
    same = old_source[rel] == source if rel in old_source else dest.exists() and filecmp.cmp(share, dest, shallow=False)
    updated = NOW
    if same:
        updated = old_updated.get(rel) or subprocess.run(["git", "log", "-1", "--format=%cI", "--", rel], cwd=SITE,
                                                         capture_output=True, text=True).stdout.strip() or NOW
        if rel in old_source and keep(rel, old_sha.get(rel)):
            return updated, source, old_sha[rel]
        if rel in old_source and dest.exists():   # unchanged and here already: store this copy (same bytes)
            return updated, source, store(rel, dest)
    out = STAGE / dest.name
    reader = PdfReader(share)
    reader.decrypt("")
    flags = reader.trailer["/Encrypt"]["/P"]
    writer = PdfWriter(clone_from=reader)
    writer.add_metadata({"/Title": title})
    writer.encrypt(user_password="", owner_password=secrets.token_hex(16), permissions_flag=flags & 0xFFFFFFFF, algorithm="AES-128")
    writer.write(out)
    return updated, source, store(rel, out)


items = []
published = set()
# the English pack of a session first, its Bangla pack right after
for share in sorted(SRC.glob("EEE*/past-papers/*/pdf/*-pack*_share.pdf"),
                    key=lambda p: (str(p.parent), p.name.replace("_Bangla", ""), "_Bangla" in p.name)):
    folder = share.parts[-5]   # <subject>/past-papers/<session>/pdf/<file>
    m = re.match(r"(\d{4}-\d{2})-pack(_Bangla)?_share\.pdf$", share.name)
    if not m:
        continue
    session, bangla = m.group(1), bool(m.group(2))
    lang = "_Bangla" if bangla else ""
    if folder not in subjects:
        sys.exit(f"{folder} is not listed under 'subjects' in catalogue.json; add it first.")
    printed = share.with_name(f"{session}-pack{lang}_print.pdf")
    pages = len(PdfReader(printed if printed.exists() else share).pages)
    dest = SITE / folder / f"{folder.split('-', 1)[1]}-{session}-pack{'-Bangla' if bangla else ''}.pdf"
    dest.parent.mkdir(exist_ok=True)
    updated, source, sha = publish(share, dest, f"{folder.split('-', 1)[1]} {session} Exam Pack" + (" (Bangla)" if bangla else ""))
    published.add(dest)
    code = subjects[folder]["code"]
    items.append({
        "id": f"{code}-{session}-pack" + ("-bn" if bangla else ""),
        "subject": code,
        "session": session,
        "document": "Exam pack (Bangla)" if bangla else "Exam pack",
        "detail": "Past-paper solution + formula sheet",
        "pages": pages,
        "file": f"{folder}/{dest.name}",
        "printable": True,
        "updated": updated,
        "source": source,
        "sha": sha,
    })

# each session's standalone question paper, right after that session's packs
for share in sorted(SRC.glob("EEE*/past-papers/*/pdf/*-question-paper_share.pdf")):
    folder = share.parts[-5]
    session = share.name.split("-question-paper")[0]
    if folder not in subjects:
        sys.exit(f"{folder} is not listed under 'subjects' in catalogue.json; add it first.")
    printed = share.with_name(f"{session}-question-paper_print.pdf")
    dest = SITE / folder / f"{folder.split('-', 1)[1]}-{session}-question-paper.pdf"
    dest.parent.mkdir(exist_ok=True)
    updated, source, sha = publish(share, dest, f"{folder.split('-', 1)[1]} {session} Question Paper")
    published.add(dest)
    code = subjects[folder]["code"]
    item = {
        "id": f"{code}-{session}-question-paper",
        "subject": code,
        "session": session,
        "document": "Question paper",
        "detail": "The paper alone, without solutions",
        "pages": len(PdfReader(printed if printed.exists() else share).pages),
        "file": f"{folder}/{dest.name}",
        "printable": True,
        "updated": updated,
        "source": source,
        "sha": sha,
    }
    last = max((i for i, it in enumerate(items) if it["subject"] == code and it["session"] == session), default=len(items) - 1)
    items.insert(last + 1, item)

# each session's answers pack, right after that session's packs (before its question paper)
for share in sorted(SRC.glob("EEE*/past-papers/*/pdf/*-answers-pack_share.pdf")):
    folder = share.parts[-5]
    m = re.match(r"(\d{4}-\d{2})-answers-pack_share\.pdf$", share.name)
    if not m:
        continue
    session = m.group(1)
    if folder not in subjects:
        sys.exit(f"{folder} is not listed under 'subjects' in catalogue.json; add it first.")
    short, code = folder.split("-", 1)[1], subjects[folder]["code"]
    printed = share.with_name(f"{session}-answers-pack_print.pdf")
    dest = SITE / folder / f"{short}-{session}-answers-pack.pdf"
    dest.parent.mkdir(exist_ok=True)
    updated, source, sha = publish(share, dest, f"{short} {session} Answers Pack")
    published.add(dest)
    item = {
        "id": f"{code}-{session}-answers-pack",
        "subject": code,
        "session": session,
        "document": "Answers pack",
        "detail": "Question paper + the answers alone (no Theory) + formula sheet",
        "pages": len(PdfReader(printed if printed.exists() else share).pages),
        "file": f"{folder}/{dest.name}",
        "printable": True,
        "updated": updated,
        "source": source,
        "sha": sha,
    }
    packs = [i for i, it in enumerate(items) if it["subject"] == code and it["session"] == session and it["document"].startswith("Exam pack")]
    items.insert(packs[-1] + 1 if packs else len(items), item)

# each subject's question analysis: its share copy, and the data of the interactive page
for share in sorted(SRC.glob("EEE*/past-papers/analysis/pdf/*-question-analysis_share.pdf")):
    folder = share.parts[-5]
    if folder not in subjects:
        sys.exit(f"{folder} is not listed under 'subjects' in catalogue.json; add it first.")
    short, code = folder.split("-", 1)[1], subjects[folder]["code"]
    dest = SITE / folder / f"{short}-question-analysis.pdf"
    updated, source, sha = publish(share, dest, f"{short} Question Analysis")
    published.add(dest)
    data, data_src = f"{folder}/{short}-question-analysis.json", share.parents[1] / f"{code}-question-analysis.json"
    data_sha = sf.sha256(data_src)
    if not keep(data, data_sha):
        store(data, data_src)
    printed = share.with_name(f"{code}-question-analysis_print.pdf")
    items.append({
        "id": f"{code}-question-analysis",
        "subject": code,
        "session": "All papers",
        "document": "Question analysis",
        "detail": "Topics, marks and formulas across the papers",
        "pages": len(PdfReader(printed if printed.exists() else share).pages),
        "file": f"{folder}/{dest.name}",
        "page": f"analysis.html?subject={code}",
        "data": data,
        "data_sha": data_sha,
        "printable": True,
        "updated": updated,
        "source": source,
        "sha": sha,
    })

# each subject's formula summary (the question analysis's formula tables alone), after its question analysis
for share in sorted(SRC.glob("EEE*/past-papers/analysis/pdf/*-formulas_share.pdf")):
    folder = share.parts[-5]
    if folder not in subjects:
        sys.exit(f"{folder} is not listed under 'subjects' in catalogue.json; add it first.")
    short, code = folder.split("-", 1)[1], subjects[folder]["code"]
    dest = SITE / folder / f"{short}-formulas.pdf"
    updated, source, sha = publish(share, dest, f"{short} Formula Summary")
    published.add(dest)
    printed = share.with_name(f"{code}-formulas_print.pdf")
    item = {
        "id": f"{code}-formulas",
        "subject": code,
        "session": "All papers",
        "document": "Formula summary",
        "detail": "Every formula across the papers, by topic, with its symbols",
        "pages": len(PdfReader(printed if printed.exists() else share).pages),
        "file": f"{folder}/{dest.name}",
        "printable": True,
        "updated": updated,
        "source": source,
        "sha": sha,
    }
    after = [i for i, it in enumerate(items) if it["id"] == f"{code}-question-analysis"]
    items.insert(after[0] + 1 if after else len(items), item)

# safety check: nothing already published may drop out unless the user means it
gone = sorted({it["id"] for it in catalogue["items"]} - {it["id"] for it in items})
if gone and not ALLOW_REMOVALS:
    sys.exit(f"{len(gone)} published item(s) have no PDF in {SRC}: {', '.join(gone)}\nPull the missing PDFs (python3 "
             "tools/pdfs.py pull, in academic-material), or add --allow-removals if they should leave the site. "
             "Nothing was changed.")

# the encrypted copies: upload the new ones, delete those no item uses any more
if uploads:
    if not ASSETS and sf.release_assets() is None:
        subprocess.run(["gh", "release", "create", sf.RELEASE, "-R", sf.REPO, "--title", "Site files (encrypted)",
                        "--notes", "Every site file, encrypted; the repo holds only the ticked ones. Managed by "
                        "tools/publish.py and tools/site_files.py.", "--latest=false"], check=True)
    names = sorted(uploads)
    for i in range(0, len(names), 15):
        subprocess.run(["gh", "release", "upload", sf.RELEASE, "-R", sf.REPO, "--clobber",
                        *[str(uploads[n]) for n in names[i:i + 15]]], check=True)
    print(f"  uploaded {len(names)} encrypted files to the release {sf.RELEASE}")
for stale in sorted(ASSETS - referenced):
    subprocess.run(["gh", "release", "delete-asset", sf.RELEASE, stale, "-R", sf.REPO, "-y"], check=True)
    print(f"  deleted {stale} from the release")

catalogue["items"] = items
CAT.write_text(json.dumps(catalogue, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"{len(items)} items published from {SRC}")
sf.sync(fresh)
if KEY and os.environ.get("SITE_KEY"):
    KEY.unlink()
for it in items:
    print(f"  {it['id']:<25} {it['pages']:>4} pages  {it['file']}")
