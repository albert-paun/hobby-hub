# Contributing to tinyquery

Thanks for helping. tinyquery is small, so these rules keep reviews quick.

## Before you start

- Comment on the issue you want to work on and wait until a maintainer
  assigns it to you. Issues already assigned to someone are taken.
- If there is no issue for your change yet, open one first.

## Making the change

- One branch per change, named `fix-<short-name>` for bugs or
  `feature-<short-name>` for new features.
- Every bug fix needs a test that fails without the fix.
- Run both checks before you push:

  ```
  python3 -m unittest
  python3 tools/lint.py
  ```

- Add one line under `## Unreleased` in CHANGELOG.md that says what changed.

## Pull requests

- The description says what changed, why, how you tested it, and ends with
  `Fixes #<issue>`.
- Keep pull requests small and about one thing.
- If `main` moves while your pull request is open, update your branch with
  the new `main` and fix any conflicts.
