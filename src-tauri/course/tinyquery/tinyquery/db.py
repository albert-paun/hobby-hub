"""Load a sales CSV into an in-memory SQLite database."""

import csv
import sqlite3


def load_csv(path):
    """Return a connection with one table: sales(customer, month, amount)."""
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE sales (customer TEXT, month TEXT, amount REAL)")
    with open(path, newline="") as f:
        rows = [
            (row["customer"], row["month"], float(row["amount"]))
            for row in csv.DictReader(f)
        ]
    conn.executemany("INSERT INTO sales VALUES (?, ?, ?)", rows)
    return conn
