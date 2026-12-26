"""Part 3: categorical data and the ColumnTransformer (MOOC module "The
predictive modeling pipeline", Handling categorical data and Using numerical
and categorical variables together). Each # %% cell is one section.

Run every section with .venv/bin/python 03_categorical.py, or one with
.venv/bin/python 03_categorical.py encode. Print scores with three decimals.
"""
# %%
import pandas as pd
from sklearn.compose import ColumnTransformer, make_column_selector
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_validate
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, OrdinalEncoder, StandardScaler

from parts import run


# %% Shared: the census without "class" and the redundant "education-num",
# the target, and a helper that prints a cross-validated score.
def data():
    census = pd.read_csv("datasets/adult-census.csv")
    return census.drop(columns=["class", "education-num"]), census["class"]


def score(name, model, X, y):
    s = cross_validate(model, X, y)["test_score"]
    print(f"{name} accuracy: {s.mean():.3f} +/- {s.std():.3f}")


# %% encode: Encoding of categorical variables
def encode():
    """Select the categorical columns with
    make_column_selector(dtype_include=object) and print
    categorical columns: <n>. One-hot encode them with
    OneHotEncoder(sparse_output=False) and print one-hot columns: <n>."""
    raise NotImplementedError


# %% one-hot: the categorical columns alone, and Exercise M1.04
def one_hot():
    """With score(), cross-validate a pipeline of
    OneHotEncoder(handle_unknown="ignore") and LogisticRegression(max_iter=500)
    on the categorical columns, named "one-hot". Then the same with
    OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1),
    named "ordinal"."""
    raise NotImplementedError


# %% column-transformer: Using numerical and categorical variables together
def column_transformer():
    """A ColumnTransformer that one-hot encodes the categorical columns and
    scales the numeric ones (make_column_selector(dtype_exclude=object)),
    then LogisticRegression(max_iter=500), on every column. Score it as
    "column transformer"."""
    raise NotImplementedError


# %% boosting: Exercise M1.05
def boosting():
    """A ColumnTransformer that ordinal-encodes the categorical columns and
    passes the others through (remainder="passthrough"), then
    HistGradientBoostingClassifier(). Score it as "gradient boosting"."""
    raise NotImplementedError


if __name__ == "__main__":
    run({
        "encode": encode,
        "one-hot": one_hot,
        "column-transformer": column_transformer,
        "boosting": boosting,
    })
