"""Read a HAR file (a JSON recording of a browser's requests) and summarise it."""
import json
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "sample.har"
with open(path, encoding="utf-8") as f:
    har = json.load(f)
entries = har["log"]["entries"]

print("Hello from Hobby Hub!")
print(f"{path} has {len(entries)} request(s).")

# TODO 1: for each entry print request method, response status and request URL
#         on one line.
# TODO 2: count requests per domain with urllib.parse.urlsplit(url).netloc and
#         a dict (like GROUP BY domain with COUNT(*)), then print the counts.
# TODO 3: if a second argument is given (sys.argv[2]), keep only entries whose
#         URL contains it (like WHERE url LIKE '%text%').
# Real HARs contain cookies and tokens. .gitignore keeps them out of git.
