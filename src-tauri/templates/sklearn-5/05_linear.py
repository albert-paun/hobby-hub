"""Part 5: linear models (MOOC module "Linear models"). Each # %% cell is one
section.

Run every section with .venv/bin/python 05_linear.py, or one with
.venv/bin/python 05_linear.py fit.
"""
# %%
import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression, LogisticRegression, RidgeCV
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.model_selection import cross_validate, train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import PolynomialFeatures, StandardScaler

from parts import run


# %% Shared: flipper length (mm) to predict body mass (g).
def penguins():
    p = pd.read_csv("datasets/penguins_regression.csv")
    return p[["Flipper Length (mm)"]], p["Body Mass (g)"]


# %% by-hand: Linear regression without scikit-learn, Exercise M4.01
def by_hand():
    """Predict body mass as 45 * flipper length - 5000, by hand, and print
    by hand, 45 g per mm and -5000 g: mean squared error <whole number>."""
    raise NotImplementedError


# %% fit: Linear regression using scikit-learn
def fit():
    """Fit LinearRegression() on penguins(). Print
    weight: <coef_[0], two decimals> g per mm, intercept: <whole number> g
    and mean absolute error: <whole number> g."""
    raise NotImplementedError


# %% logistic: Linear model for classification
def logistic():
    """Keep the Adelie and Chinstrap rows of
    datasets/penguins_classification.csv, use both culmen columns, split with
    random_state=0, fit make_pipeline(StandardScaler(), LogisticRegression())
    and print logistic regression test accuracy: <score, three decimals>."""
    raise NotImplementedError


# %% non-linear: Beyond linear separation
def non_linear():
    """rng = np.random.default_rng(0); x = rng.uniform(-3, 3, size=100);
    y = x**3 - 0.5 * x**2 + rng.normal(scale=2, size=100). Fit a plain
    LinearRegression and a pipeline of PolynomialFeatures(degree=3) and
    LinearRegression, and print
    straight line R2: <score>, cubic features R2: <score> (two decimals)."""
    raise NotImplementedError


# %% regularization: Regularization of linear regression model
def regularization():
    """On the numeric columns of datasets/ames_housing_no_missing.csv
    (target "SalePrice"), cross-validate (cv=10) a pipeline of
    PolynomialFeatures(degree=2, include_bias=False), StandardScaler() and
    first LinearRegression(), then RidgeCV(alphas=np.logspace(-3, 3, num=101)).
    Print plain cross-validated R2: <x> and ridge cross-validated R2: <x>."""
    raise NotImplementedError


if __name__ == "__main__":
    run({
        "by-hand": by_hand,
        "fit": fit,
        "logistic": logistic,
        "non-linear": non_linear,
        "regularization": regularization,
    })
