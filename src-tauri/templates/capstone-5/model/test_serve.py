"""Part 5: what serve.py must answer.

    model/.venv/bin/python -m pytest model -v
"""
import pytest

import train
from serve import create_app


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    path = tmp_path_factory.mktemp("model") / "model.joblib"
    train.train(train.SAMPLE, path)
    return create_app(path).test_client()


def test_health_answers_ok(client):
    assert client.get("/health").json == {"status": "ok"}


def test_suggest_answers_with_a_category_and_a_confidence(client):
    r = client.post("/suggest", json={"description": "GREEN BASKET FOODS", "amount_cents": -4200})
    assert r.status_code == 200
    assert r.json["category"] == "groceries"
    assert 0 < r.json["confidence"] <= 1


def test_suggest_answers_400_to_a_bad_body(client):
    assert client.post("/suggest", json={"amount_cents": -100}).status_code == 400
    assert client.post("/suggest", json={"description": "x", "amount_cents": "lots"}).status_code == 400
    assert client.post("/suggest", data="not json").status_code == 400
