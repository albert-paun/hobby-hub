"""Part 6: decision trees and ensembles of models (MOOC modules "Decision
tree models" and "Ensemble of models"). Each # %% cell is one section.

Run every section with .venv/bin/python 06_trees.py, or one with
.venv/bin/python 06_trees.py tree.
"""
# %%
import pandas as pd
from sklearn.compose import ColumnTransformer, make_column_selector
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.metrics import mean_absolute_error
from sklearn.model_selection import cross_validate, train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OrdinalEncoder
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

from parts import run


# %% tree: Build a classification decision tree, Decision tree for regression
def tree():
    """On datasets/penguins_classification.csv (both culmen columns, split
    with random_state=0), fit DecisionTreeClassifier(max_depth=1), then 2.
    Print tree of depth <d>: test accuracy <score, three decimals> for each.
    Then fit DecisionTreeRegressor(max_depth=3) on penguins_regression.csv
    and print regression tree of depth 3: mean absolute error <n> g."""
    raise NotImplementedError


# %% Shared: the census, and an encoder for the trees.
def census():
    c = pd.read_csv("datasets/adult-census.csv")
    return c.drop(columns=["class", "education-num"]), c["class"]


def pre():
    encoder = OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1)
    return ColumnTransformer(
        [("cat", encoder, make_column_selector(dtype_include=object))],
        remainder="passthrough",
    )


# %% ensembles: Random forests, Histogram gradient boosting
def ensembles():
    """Cross-validate (cv=3) make_pipeline(pre(), model) for
    RandomForestClassifier(n_estimators=100, n_jobs=2, random_state=0) and
    HistGradientBoostingClassifier(random_state=0). Print
    random forest accuracy: <mean>, fit time <seconds> s and the same for
    gradient boosting (three decimals, one for the time)."""
    raise NotImplementedError


# %% early-stopping: Hyperparameter tuning with ensemble methods
def early_stopping():
    """Fit HistGradientBoostingClassifier(max_iter=1000, early_stopping=True,
    random_state=0) after pre() on all of census() and print
    early stopping kept <n_iter_> of 1000 trees."""
    raise NotImplementedError


if __name__ == "__main__":
    run({"tree": tree, "ensembles": ensembles, "early-stopping": early_stopping})
