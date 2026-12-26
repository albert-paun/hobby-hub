"""Part 5: what train.py must do.

    model/.venv/bin/python -m pytest model -v
"""
import joblib
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_score
from sklearn.pipeline import Pipeline

import train


def test_load_reads_the_labelled_sample():
    X, y = train.load()
    assert list(X.columns) == ["description", "amount_cents"]
    assert len(X) == len(y) > 500
    assert {"groceries", "income", "transport"} <= set(y)


def test_the_pipeline_reads_the_text_and_the_amount():
    pipe = train.build_pipeline()
    assert isinstance(pipe, Pipeline)
    assert isinstance(pipe[-1], LogisticRegression)
    features = [s for _, s in pipe.steps if isinstance(s, ColumnTransformer)]
    assert len(features) == 1, "one ColumnTransformer for the two columns"
    columns = []
    for _, transformer, cols in features[0].transformers:
        columns += [cols] if isinstance(cols, str) else list(cols)
        if isinstance(transformer, TfidfVectorizer):
            assert transformer.analyzer in ("char", "char_wb"), "character n-grams"
    assert "description" in columns and "amount_cents" in columns
    assert any(isinstance(t, TfidfVectorizer) for _, t, _ in features[0].transformers)


def test_cross_validation_scores_well_on_the_sample():
    X, y = train.load()
    scores = cross_val_score(train.build_pipeline(), X, y, cv=5)
    assert scores.mean() > 0.85, scores


def test_train_saves_a_model_that_suggests_categories(tmp_path):
    out = tmp_path / "model.joblib"
    train.train(train.SAMPLE, out)
    model = joblib.load(out)
    X = pd.DataFrame({"description": ["CORNER GROCER 1234", "City Metro top-up"], "amount_cents": [-2310, -250]})
    assert list(model.predict(X)) == ["groceries", "transport"]
