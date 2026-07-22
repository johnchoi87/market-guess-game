from __future__ import annotations

import json
import math
import os
import random
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from score_store import create_score_store


ROOT = Path(__file__).resolve().parent
CACHE = ROOT / "data"
SYMBOLS = {"sp500": "^GSPC", "kospi": "^KS11"}
SCORE_STORE = create_score_store(CACHE)


def read_request_body(stream, headers, max_bytes: int = 4_096) -> bytes:
    content_length = headers.get("Content-Length")
    if content_length is not None:
        try:
            length = int(content_length)
        except ValueError as error:
            raise ValueError("invalid request size") from error
        if not 0 < length <= max_bytes:
            raise ValueError("invalid request size")
        body = stream.read(length)
        if len(body) != length:
            raise ValueError("incomplete request body")
        return body

    encodings = {
        value.strip().lower()
        for value in headers.get("Transfer-Encoding", "").split(",")
    }
    if "chunked" not in encodings:
        raise ValueError("invalid request size")

    body = bytearray()
    while True:
        size_line = stream.readline(128)
        if not size_line or not size_line.endswith(b"\r\n"):
            raise ValueError("invalid chunked request")
        try:
            chunk_size = int(size_line.split(b";", 1)[0].strip(), 16)
        except ValueError as error:
            raise ValueError("invalid chunked request") from error
        if chunk_size < 0 or len(body) + chunk_size > max_bytes:
            raise ValueError("invalid request size")
        if chunk_size == 0:
            trailer_bytes = 0
            while True:
                trailer = stream.readline(8_192)
                trailer_bytes += len(trailer)
                if trailer_bytes > 8_192:
                    raise ValueError("invalid chunked request")
                if trailer == b"\r\n":
                    return bytes(body)
                if not trailer or not trailer.endswith(b"\r\n"):
                    raise ValueError("invalid chunked request")
        chunk = stream.read(chunk_size)
        if len(chunk) != chunk_size or stream.read(2) != b"\r\n":
            raise ValueError("invalid chunked request")
        body.extend(chunk)


def validate_score(payload: dict) -> dict:
    nickname = str(payload.get("nickname", "")).strip()
    if not 2 <= len(nickname) <= 12 or not all(ch.isalnum() or ch in "_-" for ch in nickname):
        raise ValueError("nickname must be 2-12 letters, numbers, _ or -")
    try:
        values = {key: int(payload[key]) for key in ("points", "finalBankroll", "wins", "rounds", "bestStreak")}
    except (KeyError, TypeError, ValueError):
        raise ValueError("invalid numeric score fields")
    if not 0 <= values["points"] <= 1_500:
        raise ValueError("points out of range")
    if not 0 <= values["finalBankroll"] <= 100_000_000:
        raise ValueError("bankroll out of range")
    if not 1 <= values["rounds"] <= 10 or not 0 <= values["wins"] <= values["rounds"]:
        raise ValueError("round or win count out of range")
    if not 0 <= values["bestStreak"] <= values["wins"]:
        raise ValueError("best streak out of range")
    if values["rounds"] < 10 and values["finalBankroll"] > 3_000_000:
        raise ValueError("incomplete game")
    favorite = str(payload.get("favoriteIndicator", "")).upper()
    if favorite not in {"RSI", "MACD", "ATR", "ADX"}:
        raise ValueError("invalid favorite indicator")
    return {"nickname": nickname, **values, "favoriteIndicator": favorite}


def grade_for(final_bankroll: int, wins: int, rounds: int) -> str:
    return_rate = final_bankroll / 10_000_000 - 1
    accuracy = wins / rounds
    if return_rate >= 0.10 and accuracy >= 0.60:
        return "S"
    if return_rate >= 0.03:
        return "A"
    if return_rate >= 0:
        return "B"
    if return_rate >= -0.15:
        return "C"
    return "D"


def demo_series(seed: int, start: float) -> list[dict]:
    """Deterministic fallback data. It is labeled demo data in the UI."""
    rng = random.Random(seed)
    price = start
    rows = []
    day = 1_577_836_800
    for i in range(1_650):
        weekday = time.gmtime(day).tm_wday
        if weekday < 5:
            cycle = math.sin(i / 53) * 0.002
            change = rng.gauss(0.00025 + cycle, 0.011)
            open_ = price * (1 + rng.gauss(0, 0.003))
            close = max(10, open_ * (1 + change))
            high = max(open_, close) * (1 + abs(rng.gauss(0, 0.005)))
            low = min(open_, close) * (1 - abs(rng.gauss(0, 0.005)))
            volume = int(rng.lognormvariate(17.7, 0.38) * (1 + min(abs(change) * 12, 0.8)))
            rows.append({"t": day, "o": open_, "h": high, "l": low, "c": close, "v": volume})
            price = close
        day += 86_400
    return rows


def fetch_series(key: str) -> tuple[list[dict], str]:
    CACHE.mkdir(exist_ok=True)
    path = CACHE / f"{key}.json"
    if path.exists() and time.time() - path.stat().st_mtime < 86_400:
        cached = json.loads(path.read_text())
        if cached and "v" in cached[0]:
            return cached, "live"

    symbol = urllib.parse.quote(SYMBOLS[key], safe="")
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
        "?range=10y&interval=1d&events=history"
    )
    try:
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(request, timeout=8) as response:
            payload = json.load(response)
        result = payload["chart"]["result"][0]
        quote = result["indicators"]["quote"][0]
        rows = []
        for i, timestamp in enumerate(result["timestamp"]):
            values = [quote[name][i] for name in ("open", "high", "low", "close", "volume")]
            if all(value is not None for value in values):
                rows.append(dict(zip(("t", "o", "h", "l", "c", "v"), (timestamp, *values))))
        if len(rows) < 100:
            raise ValueError("not enough market data")
        path.write_text(json.dumps(rows))
        return rows, "live"
    except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError):
        return demo_series(41 if key == "sp500" else 82, 3200 if key == "sp500" else 2200), "demo"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT / "web"), **kwargs)

    def vercel_oidc_token(self) -> str | None:
        return self.headers.get("x-vercel-oidc-token") or os.environ.get("VERCEL_OIDC_TOKEN")

    def do_GET(self):
        if self.path == "/healthz":
            body = json.dumps({"ok": True, "scoreBackend": os.environ.get("SCORE_BACKEND", "sqlite")}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == "/api/markets":
            result = {}
            for key in SYMBOLS:
                rows, source = fetch_series(key)
                result[key] = {"source": source, "rows": rows}
            body = json.dumps(result).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path.startswith("/api/leaderboard"):
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            try:
                limit = min(max(int(query.get("limit", ["10"])[0]), 1), 100)
            except ValueError:
                limit = 10
            try:
                rows = SCORE_STORE.leaderboard(limit, self.vercel_oidc_token())
            except Exception as error:
                self.log_error("leaderboard backend error: %s", error)
                body = json.dumps({"ok": False, "error": "score backend unavailable"}).encode()
                self.send_response(503)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            body = json.dumps(
                [{"rank": i + 1, **row} for i, row in enumerate(rows)], ensure_ascii=False
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def do_POST(self):
        if self.path != "/api/scores":
            self.send_error(404)
            return
        try:
            payload = validate_score(json.loads(read_request_body(self.rfile, self.headers)))
            grade = grade_for(payload["finalBankroll"], payload["wins"], payload["rounds"])
            record_id = SCORE_STORE.add_score(
                {**payload, "grade": grade}, self.vercel_oidc_token()
            )
            body = json.dumps({"ok": True, "id": record_id, "grade": grade}).encode()
            self.send_response(201)
        except (ValueError, json.JSONDecodeError) as error:
            body = json.dumps({"ok": False, "error": str(error)}).encode()
            self.send_response(400)
        except Exception as error:
            self.log_error("score backend error: %s", error)
            body = json.dumps({"ok": False, "error": "score backend unavailable"}).encode()
            self.send_response(503)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print(f"Market Guess: http://0.0.0.0:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
