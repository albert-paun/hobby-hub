"""Part 2: first models, scaling and cross-validation (MOOC module "The
predictive modeling pipeline", Fitting a scikit-learn model on numerical
data). Each # %% cell is one section.

Run every section with .venv/bin/python 02_first_models.py, or one with
.venv/bin/python 02_first_models.py scaling. Print numbers with three
decimals, as f"{score:.3f}".
"""
# %%
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_validate, train_test_split
from sklearn.neighbors import KNeighborsClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from parts import run

NUMERIC = ["age", "capital-gain", "capital-loss", "hours-per-week"]


# %% first-model: First model with scikit-learn
def first_model():
    """Fit a KNeighborsClassifier() on datasets/adult-census-numeric.csv
    (the features are every column but "class") and score it on
    datasets/adult-census-numeric-test.csv. Print
    k-nearest neighbors test accuracy: <score>."""
    raise NotImplementedError


# %% Shared by the sections below: the NUMERIC columns of the whole census,
# split with train_test_split(..., random_state=42).
def split():
    census = pd.read_csv("datasets/adult-census.csv")
    return train_test_split(census[NUMERIC], census["class"], random_state=42)


# %% baseline: Exercise M1.03
def baseline():
    """Fit a DummyClassifier(strategy="most_frequent") on the training part
    of split() and print baseline accuracy: <test score>."""
    raise NotImplementedError


# %% hands-on: Working with numerical data
def hands_on():
    """Fit a LogisticRegression() on the training part of split() and print
    logistic regression accuracy: <test score>."""
    raise NotImplementedError


# %% scaling: Preprocessing for numerical features
def scaling():
    """Make a pipeline of StandardScaler() and LogisticRegression() with
    make_pipeline, fit it on split() and print
    scaled accuracy: <test score>, iterations: <the model's n_iter_[0]>."""
    raise NotImplementedError


# %% cross-validation: Model evaluation using cross-validation
def cross_validation():
    """Cross-validate the scaled pipeline on all rows of the NUMERIC columns
    with cross_validate(..., cv=5) and print
    cross-validated accuracy: <mean> +/- <standard deviation>."""
    raise NotImplementedError


if __name__ == "__main__":
    run({
        "first-model": first_model,
        "baseline": baseline,
        "hands-on": hands_on,
        "scaling": scaling,
        "cross-validation": cross_validation,
    })
