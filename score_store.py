from __future__ import annotations

import os
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Protocol


class ScoreStore(Protocol):
    def add_score(self, score: dict) -> str | int: ...

    def leaderboard(self, limit: int) -> list[dict]: ...


class SQLiteScoreStore:
    def __init__(self, path: Path):
        self.path = path

    def _connection(self) -> sqlite3.Connection:
        self.path.parent.mkdir(exist_ok=True)
        connection = sqlite3.connect(self.path)
        connection.row_factory = sqlite3.Row
        connection.execute(
            """CREATE TABLE IF NOT EXISTS scores (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nickname TEXT NOT NULL,
                points INTEGER NOT NULL,
                final_bankroll INTEGER NOT NULL,
                wins INTEGER NOT NULL,
                rounds INTEGER NOT NULL,
                best_streak INTEGER NOT NULL,
                favorite_indicator TEXT NOT NULL,
                grade TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )"""
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS score_ranking ON scores(points DESC, final_bankroll DESC, wins DESC, created_at ASC)"
        )
        return connection

    def add_score(self, score: dict) -> int:
        with closing(self._connection()) as connection:
            cursor = connection.execute(
                """INSERT INTO scores
                   (nickname, points, final_bankroll, wins, rounds, best_streak, favorite_indicator, grade)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    score["nickname"], score["points"], score["finalBankroll"],
                    score["wins"], score["rounds"], score["bestStreak"],
                    score["favoriteIndicator"], score["grade"],
                ),
            )
            connection.commit()
            return cursor.lastrowid

    def leaderboard(self, limit: int) -> list[dict]:
        with closing(self._connection()) as connection:
            rows = connection.execute(
                """SELECT id, nickname, points, final_bankroll, wins, rounds,
                          best_streak, favorite_indicator, grade, created_at
                   FROM scores
                   ORDER BY points DESC, final_bankroll DESC, wins DESC, created_at ASC
                   LIMIT ?""",
                (limit,),
            ).fetchall()
        return [dict(row) for row in rows]


class FirestoreScoreStore:
    def __init__(self, project: str | None = None, collection: str = "scores"):
        try:
            from google.cloud import firestore
        except ImportError as error:
            raise RuntimeError("google-cloud-firestore is required for Firestore") from error
        self.firestore = firestore
        self.client = firestore.Client(project=project)
        self.collection = self.client.collection(collection)

    def add_score(self, score: dict) -> str:
        document = {
            "nickname": score["nickname"],
            "points": score["points"],
            "final_bankroll": score["finalBankroll"],
            "wins": score["wins"],
            "rounds": score["rounds"],
            "best_streak": score["bestStreak"],
            "favorite_indicator": score["favoriteIndicator"],
            "grade": score["grade"],
            "created_at": self.firestore.SERVER_TIMESTAMP,
        }
        _, reference = self.collection.add(document)
        return reference.id

    def leaderboard(self, limit: int) -> list[dict]:
        # A single-field query avoids requiring a composite Firestore index.
        query = self.collection.order_by(
            "points", direction=self.firestore.Query.DESCENDING
        ).limit(max(limit * 5, 50))
        rows = []
        for snapshot in query.stream():
            row = snapshot.to_dict()
            created = row.get("created_at")
            if hasattr(created, "isoformat"):
                created = created.isoformat()
            row.update({"id": snapshot.id, "created_at": created or ""})
            rows.append(row)
        rows.sort(
            key=lambda row: (
                -int(row["points"]),
                -int(row["final_bankroll"]),
                -int(row["wins"]),
                row["created_at"],
            )
        )
        return rows[:limit]


def create_score_store(data_dir: Path) -> ScoreStore:
    backend = os.environ.get("SCORE_BACKEND", "sqlite").lower()
    if backend == "sqlite":
        return SQLiteScoreStore(data_dir / "scores.db")
    if backend == "firestore":
        return FirestoreScoreStore(
            project=os.environ.get("GOOGLE_CLOUD_PROJECT") or None,
            collection=os.environ.get("FIRESTORE_SCORE_COLLECTION", "scores"),
        )
    raise RuntimeError(f"unsupported SCORE_BACKEND: {backend}")
