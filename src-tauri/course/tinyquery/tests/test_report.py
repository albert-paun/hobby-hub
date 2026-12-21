import unittest
from pathlib import Path

from tinyquery import queries
from tinyquery.db import load_csv

DATA = Path(__file__).resolve().parent.parent / "data" / "sales.csv"


class TopCustomersTest(unittest.TestCase):
    def setUp(self):
        self.conn = load_csv(DATA)

    def test_biggest_customer_first(self):
        rows = queries.top_customers(self.conn, 3)
        self.assertEqual(rows[0][0], "Chloe")

    def test_sorted_by_total(self):
        totals = [total for _, total in queries.top_customers(self.conn, 3)]
        self.assertEqual(totals, sorted(totals, reverse=True))

    def test_totals_are_sums(self):
        totals = dict(queries.top_customers(self.conn, 3))
        self.assertAlmostEqual(totals["Chloe"], 337.45, places=2)
        self.assertAlmostEqual(totals["Ben"], 285.65, places=2)


class TotalsByMonthTest(unittest.TestCase):
    def test_one_row_per_month(self):
        rows = queries.totals_by_month(load_csv(DATA))
        months = [month for month, _ in rows]
        self.assertEqual(months, ["2026-01", "2026-02", "2026-03"])


if __name__ == "__main__":
    unittest.main()
