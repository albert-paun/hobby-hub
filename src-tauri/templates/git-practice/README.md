# Git practice
This folder is a practice repository that this activity created. Type every
git command yourself in the terminal; the Lesson says which one and why.

- `practice.py` and `check.py` are Hobby Hub's helpers. Git ignores them, and
  this README, through `.git/info/exclude`, so they never show up in
  `git status`.
- `.hobbyhub/` (only in the fork activity) holds the pretend remotes. The
  Explorer hides it.

## Checking your work
Press Run, or type `python3 check.py`. Each line starts with `PASS` or `FAIL`
and says what was checked. Under a `FAIL` an indented line says what to do
about it. Fix the first `FAIL`, then run it again. The last line says
`Solved.` when everything passes.

## Starting over
`python3 practice.py <situation> --reset` deletes the repository and the files
it made, then makes them again. It never touches this README, `practice.py` or
`check.py`. The situation is the one named in the Lesson, for example
`commits`.

## If a text editor opens
If a text editor opens inside the terminal (Vim), type :wq and press Enter to
save and close it.
