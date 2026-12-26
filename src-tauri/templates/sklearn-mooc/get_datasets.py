"""Downloads the MOOC's datasets into datasets/ and checks each file.

Each file comes from the MOOC's repository at one fixed commit, so it is
always the same file; datasets.sha256 holds its SHA-256. A file is written
to datasets/<name>.part first and renamed only when its SHA-256 matches.
When every file is there, datasets/.complete is written. Running it again
downloads only what is missing. The licences are in datasets/README.md of
the MOOC's repository and in this folder's README.
"""
import hashlib
import sys
import urllib.request
from pathlib import Path

COMMIT = "3335e1195dc0f3782d4e084ae3de2fd4b627f716"
BASE = f"https://raw.githubusercontent.com/INRIA/scikit-learn-mooc/{COMMIT}/datasets/"
HERE = Path(__file__).resolve().parent
FOLDER = HERE / "datasets"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def main():
    wanted = []
    for line in (HERE / "datasets.sha256").read_text().splitlines():
        if line.strip():
            digest, name = line.split()
            wanted.append((name, digest))
    FOLDER.mkdir(exist_ok=True)
    (FOLDER / ".complete").unlink(missing_ok=True)
    for name, digest in wanted:
        target = FOLDER / name
        if target.exists() and sha256(target) == digest:
            print(f"{name}: already here")
            continue
        part = FOLDER / f"{name}.part"
        print(f"{name}: downloading", flush=True)
        try:
            with urllib.request.urlopen(BASE + name, timeout=60) as r, open(part, "wb") as f:
                while block := r.read(1 << 20):
                    f.write(block)
        except OSError as e:
            part.unlink(missing_ok=True)
            sys.exit(f"{name}: download failed ({e}). Check the connection, then run this again.")
        got = sha256(part)
        if got != digest:
            part.unlink()
            sys.exit(f"{name}: the file is not the expected one (SHA-256 {got}). Nothing was kept.")
        part.replace(target)
    (FOLDER / ".complete").write_text(f"{len(wanted)} files from scikit-learn-mooc at {COMMIT}\n")
    print(f"All {len(wanted)} datasets are in datasets/ and match their SHA-256.")


if __name__ == "__main__":
    main()
