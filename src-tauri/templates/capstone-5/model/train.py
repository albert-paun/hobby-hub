"""Trains the category model (part 5 of the course).

    model/.venv/bin/python model/train.py [labelled.csv] [model.joblib]

reads labelled transactions (description, amount_cents, category; the
default is the made-up data/labelled.csv) and saves the fitted pipeline.
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAMPLE = HERE.parent / "data" / "labelled.csv"
MODEL = HERE / "model.joblib"


def load(path=SAMPLE):
    """Returns (X, y): a DataFrame with the description and amount_cents
    columns, and the category of each row."""
    raise NotImplementedError


def build_pipeline():
    """Returns the unfitted scikit-learn Pipeline that suggests a category."""
    raise NotImplementedError


def train(path=SAMPLE, out=MODEL):
    """Fits build_pipeline() on load(path), saves it to out and returns it."""
    raise NotImplementedError


if __name__ == "__main__":
    train(*sys.argv[1:3])
