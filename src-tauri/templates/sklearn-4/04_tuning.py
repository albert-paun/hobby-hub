"""Part 4: selecting the best model and tuning hyperparameters (MOOC modules
"Selecting the best model" and "Hyperparameter tuning"). Each # %% cell is
one section.

Run every section with .venv/bin/python 04_tuning.py, or one with
.venv/bin/python 04_tuning.py curves. The searches fit many models; the
whole script takes a minute or two.
"""
# %%
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer, make_column_selector
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import (
    GridSearchCV,
    ShuffleSplit,
    cross_validate,
    learning_curve,
    train_test_split,
    validation_curve,
)
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import OrdinalEncoder, StandardScaler
from sklearn.svm import SVC

from parts import run, saved


# %% Shared: the blood transfusion data and Exercise M2.01's model.
def blood():
    b = pd.read_csv("datasets/blood_transfusion.csv")
    return b.drop(columns="Class"), b["Class"]


def svc_model():
    return make_pipeline(StandardScaler(), SVC())


# %% curves: Exercise M2.01, validation and learning curves
def curves():
    """Cross-validate svc_model() on blood() with cv=ShuffleSplit(random_state=0)
    and print svc accuracy: <mean> +/- <std> (three decimals). Plot a
    validation_curve of "svc__gamma" over np.logspace(-3, 2, num=30) to
    plots/validation_curve.png and a learning_curve to
    plots/learning_curve.png, then saved(both paths)."""
    raise NotImplementedError


# %% Shared: the census and a gradient boosting pipeline whose steps are
# named "preprocessor" and "classifier", as in the MOOC.
def census():
    c = pd.read_csv("datasets/adult-census.csv")
    return c.drop(columns=["class", "education-num"]), c["class"]


def hgb_model():
    encoder = OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1)
    pre = ColumnTransformer(
        [("cat", encoder, make_column_selector(dtype_include=object))],
        remainder="passthrough",
    )
    return Pipeline([
        ("preprocessor", pre),
        ("classifier", HistGradientBoostingClassifier(random_state=0)),
    ])


GRID = {
    "classifier__learning_rate": (0.01, 0.1, 1, 10),
    "classifier__max_leaf_nodes": (3, 10, 30),
}


# %% by-hand: Exercise M3.01
def by_hand():
    """Split census() with train_test_split(..., random_state=42). For each
    pair in GRID, set it with hgb_model().set_params(...) and
    cross-validate on the training part with cv=2. Print the best as
    best by hand: learning_rate=<x>, max_leaf_nodes=<n>, accuracy <mean>."""
    raise NotImplementedError


# %% grid-search: Hyperparameter tuning by grid-search
def grid_search():
    """The same search with GridSearchCV(hgb_model(), GRID, cv=2, n_jobs=2)
    on the training part. Print grid search best: <best_params_> and
    grid search test accuracy: <score on the test part>."""
    raise NotImplementedError


# %% nested: Evaluation and hyperparameter tuning
def nested():
    """Cross-validate (cv=5, on all of census()) a GridSearchCV of
    hgb_model() over learning_rate (0.05, 0.5) and max_leaf_nodes (10, 30)
    with cv=2. Print nested accuracy: <mean> +/- <std>."""
    raise NotImplementedError


if __name__ == "__main__":
    run({"curves": curves, "by-hand": by_hand, "grid-search": grid_search, "nested": nested})
