"""Command line: `python3 -m tinyquery top|totals <csv>`."""

import argparse

from tinyquery import queries
from tinyquery.db import load_csv


def format_rows(rows):
    """One line per row: the name padded to the longest one, then the total."""
    width = max(len(name) for name, _ in rows)
    return [f"{name:<{width}}  {total:>10.2f}" for name, total in rows]


def parse_args(argv):
    parser = argparse.ArgumentParser(prog="tinyquery")
    commands = parser.add_subparsers(dest="command", required=True)
    top = commands.add_parser("top", help="customers who spent the most")
    top.add_argument("csv")
    top.add_argument("n", nargs="?", type=int, default=5)
    totals = commands.add_parser("totals", help="total for each month")
    totals.add_argument("csv")
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    conn = load_csv(args.csv)
    if args.command == "top":
        rows = queries.top_customers(conn, args.n)
    else:
        rows = queries.totals_by_month(conn)
    for line in format_rows(rows):
        print(line)
    return 0
