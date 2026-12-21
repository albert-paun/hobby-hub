# tinyquery

tinyquery answers quick questions about a sales CSV with plain SQL. It loads
the file into an in-memory SQLite table and runs one of the queries in
`queries/`.

The CSV needs three columns: `customer`, `month` (`YYYY-MM`) and `amount`.

## Usage

Needs Python 3.9 or later. Nothing to install.

```
python3 -m tinyquery top data/sales.csv 3
python3 -m tinyquery totals data/sales.csv
```

- `top <csv> [n]` lists the `n` customers who spent the most (default 5).
- `totals <csv>` lists the total for each month.

## Development

```
python3 -m unittest
python3 tools/lint.py
```

See CONTRIBUTING.md before you open a pull request.
