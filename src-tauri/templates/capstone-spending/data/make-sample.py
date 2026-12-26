"""Writes made-up bank exports for the spending tracker. Nothing here is
real: the shops, amounts and dates come from a fixed random seed, so every
run writes the same files.

    python3 data/make-sample.py              bank-a.csv, bank-b.csv, labelled.csv
    python3 data/make-sample.py --rows 50000 also data/large-bank-a.csv

bank-a.csv: "Date,Description,Amount", ISO dates, a dot before the cents,
    a minus sign for money going out, descriptions with commas in quotes.
bank-b.csv: "Booking date;Text;Amount", dates as DD.MM.YYYY, a comma before
    the cents and dots between thousands, money going out in parentheses.
labelled.csv: description, amount_cents and category, for the model.
"""
import argparse
import csv
import random
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEED = 20250101
START = date(2025, 1, 1)
DAYS = 181  # January to June 2025

# (category, descriptions, lowest and highest amount in cents; negative is out)
SHOPS = [
    ("groceries", ["CORNER GROCER", "GREEN BASKET FOODS", "DAILY BREAD BAKERY", "Harbour Fish Stall"], -9500, -600),
    ("eating out", ["Cafe Aroma", "NOODLE BAR 12", "Pizza Corner, Main St", "Lunch Box Deli"], -4500, -350),
    ("transport", ["CITY METRO TOP-UP", "Bike Share Pass", "FUEL STOP 7", "Railway Tickets"], -6000, -250),
    ("utilities", ["POWER CO DIRECT DEBIT", "Water Works", "PHONE PLAN MONTHLY", "Home Broadband"], -12000, -1500),
    ("entertainment", ["Riverside Cinema", "STREAMING SUBSCRIPTION", "Book Nook", "Concert Hall Box Office"], -6500, -800),
    ("health", ["High Street Pharmacy", "DENTAL CLINIC", "Gym Membership"], -9000, -500),
]
MONTHLY = [
    ("income", "SALARY EXAMPLE EMPLOYER LTD", 1, 250000, 260000),
    ("housing", "Rent, Flat 2", 2, -110000, -110000),
]


def transactions(rng, n=None):
    """Yields (date, description, amount_cents, category), oldest first."""
    rows = []
    for d in range(DAYS):
        day = START + timedelta(days=d)
        for category, text, on_day, low, high in MONTHLY:
            if day.day == on_day:
                rows.append((day, text, rng.randint(low, high), category))
        for _ in range(rng.choice([0, 1, 1, 2, 3])):
            category, names, low, high = rng.choice(SHOPS)
            name = rng.choice(names)
            r = rng.random()
            if r < 0.1:
                # Some banks show only this, so the amount has to help.
                name = f"CARD PAYMENT {rng.randint(1000, 9999)}"
            elif r < 0.45:
                name = f"{name} {rng.randint(1000, 9999)}"
            rows.append((day, name, rng.randint(low, high), category))
    if n is not None:
        while len(rows) < n:
            rows.extend(rows[: n - len(rows)])
        rows = rows[:n]
    return rows


def euros_a(cents):
    sign = "-" if cents < 0 else ""
    return f"{sign}{abs(cents) // 100}.{abs(cents) % 100:02d}"


def euros_b(cents):
    whole = f"{abs(cents) // 100:,}".replace(",", ".")
    text = f"{whole},{abs(cents) % 100:02d}"
    return f"({text})" if cents < 0 else text


def write_a(path, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["Date", "Description", "Amount"])
        for day, text, cents, _ in rows:
            w.writerow([day.isoformat(), text, euros_a(cents)])


def write_b(path, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f, delimiter=";", lineterminator="\n")
        w.writerow(["Booking date", "Text", "Amount"])
        for day, text, cents, _ in rows:
            w.writerow([day.strftime("%d.%m.%Y"), text, euros_b(cents)])


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--rows", type=int, help="also write data/large-bank-a.csv with this many rows")
    args = parser.parse_args()
    rng = random.Random(SEED)
    a = transactions(rng)
    b = transactions(rng)
    write_a(HERE / "bank-a.csv", a)
    write_b(HERE / "bank-b.csv", b)
    labelled = [r for r in transactions(rng) + transactions(rng) + transactions(rng)]
    with open(HERE / "labelled.csv", "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["description", "amount_cents", "category"])
        for _, text, cents, category in labelled:
            w.writerow([text, cents, category])
    print(f"bank-a.csv: {len(a)} rows, bank-b.csv: {len(b)} rows, labelled.csv: {len(labelled)} rows")
    if args.rows:
        write_a(HERE / "large-bank-a.csv", transactions(random.Random(SEED), args.rows))
        print(f"large-bank-a.csv: {args.rows} rows")


if __name__ == "__main__":
    main()
