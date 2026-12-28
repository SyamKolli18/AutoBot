"""Delivery of the built dashboard."""
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.static import hashed_files


def test_hashed_files_are_compressed_and_cached(tmp_path):
    (tmp_path / "index-abc.js").write_text("const a = 1;\n" * 500)
    app = FastAPI()
    app.mount("/assets", hashed_files(tmp_path))
    c = TestClient(app)
    r = c.get("/assets/index-abc.js", headers={"accept-encoding": "gzip"})
    assert r.status_code == 200 and r.headers["content-encoding"] == "gzip" and "immutable" in r.headers["cache-control"]
    assert int(r.headers["content-length"]) < 1000 and r.text.count("const a") == 500
    assert "content-encoding" not in c.get("/assets/index-abc.js", headers={"accept-encoding": "identity"}).headers
    assert "cache-control" not in c.get("/assets/../secret", headers={"accept-encoding": "gzip"}).headers


def test_api_answers_are_neither_compressed_nor_cached(client):
    r = client.get("/api/automations/catalog", headers={"accept-encoding": "gzip", "x-vf-env": "sim"})
    assert "content-encoding" not in r.headers and r.headers["cache-control"] == "no-store"
