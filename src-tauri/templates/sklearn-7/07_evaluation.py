"""Part 7: evaluating model performance, and common pitfalls (MOOC module
"Evaluating model performance", and the User Guide's Common pitfalls and
Model persistence). Each # %% cell is one section.

Run every section with .venv/bin/python 07_evaluation.py, or one with
.venv/bin/python 07_evaluation.py metrics.
"""
# %%
import joblib
import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.feature_selection import SelectKBest
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import (
    balanced_accuracy_score,
    confusion_matrix,
    mean_absolute_error,
    mean_absolute_percentage_error,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import ShuffleSplit, cross_val_score, train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from parts import run


# %% Shared: will a blood donor give again ("donated" or "not donated")?
def blood():
    b = pd.read_csv("datasets/blood_transfusion.csv")
    return b.drop(columns="Class"), b["Class"]


# %% baselines: Comparing model performance with a simple baseline
def baselines():
    """With cv=ShuffleSplit(n_splits=10, test_size=0.2, random_state=0),
    print most frequent accuracy: <mean> for
    DummyClassifier(strategy="most_frequent") and
    logistic regression accuracy: <mean> for
    make_pipeline(StandardScaler(), LogisticRegression()) (three decimals)."""
    raise NotImplementedError


# %% metrics: Classification
def metrics():
    """Split blood() with stratify=y and random_state=0, fit the logistic
    regression pipeline and print its confusion matrix, then
    precision: <x>, recall: <x> for pos_label="donated",
    balanced accuracy: <x> and ROC AUC: <x> (three decimals; for the AUC use
    predict_proba(X_test)[:, 1])."""
    raise NotImplementedError


# %% regression-metrics: Regression
def regression_metrics():
    """On the numeric columns of datasets/ames_housing_no_missing.csv
    (target "SalePrice", split with random_state=0) fit
    make_pipeline(StandardScaler(), LinearRegression()) and print
    mean absolute error: <n> dollars,
    mean absolute percentage error: <x as a percentage, one decimal> and
    R2: <x, two decimals>."""
    raise NotImplementedError


# %% leakage: Common pitfalls, Data leakage during pre-processing
def leakage():
    """Rebuild the User Guide's example: 200 rows of 10,000 random features
    (np.random.RandomState(42)), a random target, SelectKBest(k=25) and
    GradientBoostingClassifier(random_state=1). Print
    selected before the split: <test score> and
    selected inside the pipeline: <test score> (two decimals)."""
    raise NotImplementedError


# %% persistence: Model persistence
def persistence():
    """Fit the logistic regression pipeline on all of blood(), save it with
    joblib.dump to blood.joblib, load it again and print
    the reloaded model gives the same predictions when predict agrees on
    every row."""
    raise NotImplementedError


if __name__ == "__main__":
    run({
        "baselines": baselines,
        "metrics": metrics,
        "regression-metrics": regression_metrics,
        "leakage": leakage,
        "persistence": persistence,
    })
