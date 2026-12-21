import unittest
from pathlib import Path

from tinyquery.db import load_csv

DATA = Path(__file__).resolve().parent.parent / "data" / "sales.csv"


class LoadCsvTest(unittest.TestCase):
    def test_every_row_is_loaded(self):
        conn = load_csv(DATA)
        (count,) = conn.execute("SELECT COUNT(*) FROM sales").fetchone()
        self.assertEqual(count, 15)

    def test_amounts_are_numbers(self):
        conn = load_csv(DATA)
        (amount,) = conn.execute(
            "SELECT amount FROM sales WHERE customer = 'Chloe' AND month = '2026-01'"
        ).fetchone()
        self.assertEqual(amount, 210.0)


if __name__ == "__main__":
    unittest.main()
