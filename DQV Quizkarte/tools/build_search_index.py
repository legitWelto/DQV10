#!/usr/bin/env python3
"""Build a fielded BM25 search index from quiz intros and questions only."""

from __future__ import annotations

import argparse
import json
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path


DATA_DIR = Path(__file__).resolve().parents[1] / "data"
MANIFEST_FILE = DATA_DIR / "manifest.json"
DEFAULT_OUTPUT = DATA_DIR / "search-index.json"
FIELDS = ("intro", "questions")
TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)


def tokenize(value: str) -> list[str]:
    """Normalize Unicode and lowercase tokens, retaining German characters."""
    normalized = unicodedata.normalize("NFKC", value).casefold()
    return [token for token in TOKEN_RE.findall(normalized) if len(token) > 1]


def read_quizzes(manifest_path: Path) -> list[dict]:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    quizzes = []
    for entry in manifest.get("quizzes", []):
        relative = entry.get("file") or f"quizzes/{entry.get('id', '')}.json"
        quiz_path = manifest_path.parent / relative
        try:
            quiz = json.loads(quiz_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise RuntimeError(f"Cannot read quiz file {quiz_path}: {error}") from error

        # Only intro and question text enter the term postings. Keep minimal
        # lookup metadata; answer text and source URLs never enter the index.
        quizzes.append({
            "id": str(quiz.get("id") or entry.get("id") or ""),
            "date": quiz.get("date") or entry.get("date"),
            "title": quiz.get("title") or entry.get("title") or "",
            "file": relative,
            "intro": str(quiz.get("intro") or ""),
            "questions": [
                {"number": item.get("number"), "text": str(item.get("question") or "")}
                for item in quiz.get("questions", [])
                if isinstance(item, dict)
            ],
        })
    return quizzes


def build_index(quizzes: list[dict]) -> dict:
    postings: dict[str, dict[str, dict[int, int]]] = defaultdict(
        lambda: {field: {} for field in FIELDS}
    )
    lengths = {field: [] for field in FIELDS}
    documents = []

    for doc_number, quiz in enumerate(quizzes):
        intro_tokens = tokenize(quiz["intro"])
        question_tokens = tokenize(" ".join(item["text"] for item in quiz["questions"]))
        field_tokens = {"intro": intro_tokens, "questions": question_tokens}
        for field, tokens in field_tokens.items():
            lengths[field].append(len(tokens))
            for term, frequency in Counter(tokens).items():
                postings[term][field][doc_number] = frequency

        documents.append({
            "id": quiz["id"],
            "date": quiz["date"],
            "title": quiz["title"],
            "file": quiz["file"],
            "questionCount": len(quiz["questions"]),
            "introLength": len(intro_tokens),
            "questionsLength": len(question_tokens),
        })

    document_count = len(documents)
    average_lengths = {
        field: (sum(values) / document_count if document_count else 0.0)
        for field, values in lengths.items()
    }
    terms = {}
    for term in sorted(postings):
        terms[term] = {
            field: [[doc_number, frequency] for doc_number, frequency in sorted(postings[term][field].items())]
            for field in FIELDS
            if postings[term][field]
        }

    return {
        "schemaVersion": 2,
        "algorithm": {
            "name": "BM25F",
            "k1": 1.2,
            "b": {"intro": 0.75, "questions": 0.75},
            "fieldWeights": {"intro": 1.0, "questions": 1.0},
        },
        "analyzer": {
            "language": "de",
            "normalization": "Unicode NFKC + casefold",
            "tokenPattern": "Unicode letters/numbers; tokens shorter than 2 characters omitted",
            "stemming": False,
        },
        "documentCount": document_count,
        "averageFieldLengths": average_lengths,
        "documents": documents,
        "terms": terms,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=MANIFEST_FILE, help="quiz manifest path")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="search index output path")
    args = parser.parse_args()

    try:
        index = build_index(read_quizzes(args.manifest))
    except (OSError, json.JSONDecodeError, RuntimeError) as error:
        parser.error(str(error))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Built {index['algorithm']['name']} index: {index['documentCount']} quizzes, {len(index['terms'])} terms -> {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
