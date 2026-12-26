"""Serves category suggestions to the API (part 5 of the course), on this
Mac only:

    model/.venv/bin/flask --app model/serve.py run --host 127.0.0.1 --port 8001
"""
from flask import Flask


def create_app(model_path=None):
    """Flask calls this with no arguments; the tests pass a model file."""
    app = Flask(__name__)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    return app
