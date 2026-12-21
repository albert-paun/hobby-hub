"""The reports. Each one is a file in queries/ run with named parameters."""

from pathlib import Path

QUERIES = Path(__file__).resolve().parent.parent / "queries"


def load(name):
    """The SQL text of queries/<name>.sql."""
    return (QUERIES / f"{name}.sql").read_text()


def run(conn, name, **params):
    return conn.execute(load(name), params).fetchall()


def top_customers(conn, n=5):
    """The n customers with the highest total, biggest first."""
    return run(conn, "top_customers", n=n)


def totals_by_month(conn):
    """(month, total) for every month, oldest first."""
    return run(conn, "totals_by_month")
