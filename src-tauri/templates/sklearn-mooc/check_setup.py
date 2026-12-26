"""Checks this folder's Python: fits a model on a small built-in dataset
and makes sure setup downloaded the MOOC's datasets."""
from pathlib import Path

import sklearn
from sklearn.datasets import load_iris
from sklearn.linear_model import LogisticRegression

X, y = load_iris(return_X_y=True)
model = LogisticRegression(max_iter=1000).fit(X, y)
print("Hello from Hobby Hub!")
print(f"scikit-learn {sklearn.__version__}")
print(f"A logistic regression fits the iris flowers with accuracy {model.score(X, y):.2f}.")
if not (Path(__file__).resolve().parent / "datasets" / ".complete").exists():
    raise SystemExit("The datasets are missing. Run: .venv/bin/python get_datasets.py")
print("The MOOC's datasets are in datasets/.")
