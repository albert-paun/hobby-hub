"""Checks that model/.venv has what the model needs."""


def test_the_libraries_import():
    import flask
    import pandas
    import sklearn

    assert sklearn.__version__.startswith("1.8"), sklearn.__version__
    assert flask.Flask and pandas.DataFrame
