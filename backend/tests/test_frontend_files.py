"""验证静态变体协商、缓存校验及范围读取。"""

import gzip
from pathlib import Path

from fastapi.testclient import TestClient
from ocr_manager.api import FrontendFiles


def test_precompressed_static_assets(tmp_path: Path) -> None:
    """同一资源的编码、长度和 ETag 随表示变化，旧资源仍能按原文提供。"""

    assets = tmp_path / "assets"
    assets.mkdir()
    raw = b"console.log('fixture');" * 100
    zipped = gzip.compress(raw)
    (assets / "main.js").write_bytes(raw)
    (assets / "main.js.gz").write_bytes(zipped)
    (assets / "legacy.css").write_text("body{}")
    client = TestClient(FrontendFiles(directory=tmp_path, html=True))
    path = "/assets/main.js"
    compressed = {"Accept-Encoding": "br, gzip;q=0.8"}
    result = client.get(path, headers=compressed)
    assert result.content == raw and result.headers["content-encoding"] == "gzip"
    assert result.headers["content-type"] == "text/javascript"
    head = client.head(path, headers=compressed)
    assert not head.content and int(head.headers["content-length"]) == len(zipped)
    cached = client.get(path, headers=compressed | {"If-None-Match": result.headers["etag"]})
    assert cached.status_code == 304 and cached.headers["vary"] == "Accept-Encoding"
    plain = client.get(path, headers={"Accept-Encoding": "gzip;q=0, *;q=1",
                                      "If-None-Match": result.headers["etag"]})
    assert plain.status_code == 200 and plain.content == raw
    assert "content-encoding" not in plain.headers and plain.headers["vary"] == "Accept-Encoding"
    partial = client.get(path, headers=compressed | {"Range": "bytes=0-2"})
    assert partial.status_code == 206 and partial.content == raw[:3]
    assert client.get("/assets/legacy.css", headers=compressed).text == "body{}"
