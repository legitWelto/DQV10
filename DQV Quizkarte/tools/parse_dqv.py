#!/usr/bin/env python3
"""Export DQV "10 der Woche" articles and their separate answer pages to JSON."""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urljoin, urlparse
from urllib.request import Request, urlopen


BASE_URL = "https://www.quizverein.de"
ARCHIVE_URL = f"{BASE_URL}/10-der-woche"
OUT_FILE = Path(__file__).resolve().parents[1] / "data" / "manifest.json"
ARTICLE_PATH = re.compile(r"^/10-der-woche/(20\d{2})/(\d{2})/([^/]+)/?$")
MONTH_PATH = re.compile(r"^/10-der-woche/(20\d{2})/(\d{2})/?$")
NUMBERED_LINE = re.compile(r"^\s*(10|[1-9])\s*[.)]\s*(.*?)\s*$")
BLOCK_TAGS = {"p", "li", "h1", "h2", "h3", "h4", "br"}
SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "header", "footer"}


class PageText(HTMLParser):
    """Collect readable block text, headings, and links without third-party packages."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.lines: list[str] = []
        self.headings: list[str] = []
        self.links: list[tuple[str, str]] = []
        self.numbered_items: list[str] = []
        self._buffer: list[str] = []
        self._skip_depth = 0
        self._heading_depth = 0
        self._heading_parts: list[str] = []
        self._link_href: str | None = None
        self._link_parts: list[str] = []
        self._list_stack: list[dict[str, int | str]] = []
        self._item_stack: list[dict[str, int | None | list[str]]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag in SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        if tag in {"ol", "ul"}:
            self._list_stack.append({"tag": tag, "count": 0})
        if tag == "li":
            self._flush()
            number = None
            for list_info in reversed(self._list_stack):
                if list_info["tag"] == "ol":
                    list_info["count"] = int(list_info["count"]) + 1
                    number = int(list_info["count"])
                    break
            self._item_stack.append({"number": number, "parts": []})
        if tag in BLOCK_TAGS:
            self._flush()
        if tag in {"h1", "h2", "h3", "h4"}:
            self._heading_depth += 1
            self._heading_parts = []
        if tag == "a":
            self._link_href = attributes.get("href")
            self._link_parts = []

    def handle_endtag(self, tag: str) -> None:
        if tag in SKIP_TAGS:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth:
            return
        if tag in BLOCK_TAGS:
            self._flush()
        if tag == "li" and self._item_stack:
            item = self._item_stack.pop()
            value = clean_text(" ".join(item["parts"]))
            number = item["number"]
            if value and number is not None:
                if not NUMBERED_LINE.match(value):
                    value = f"{number}. {value}"
                self.numbered_items.append(value)
        if tag in {"ol", "ul"}:
            for index in range(len(self._list_stack) - 1, -1, -1):
                if self._list_stack[index]["tag"] == tag:
                    self._list_stack.pop(index)
                    break
        if tag in {"h1", "h2", "h3", "h4"} and self._heading_depth:
            value = clean_text(" ".join(self._heading_parts))
            if value:
                self.headings.append(value)
            self._heading_depth -= 1
            self._heading_parts = []
        if tag == "a" and self._link_href:
            label = clean_text(" ".join(self._link_parts))
            self.links.append((label, self._link_href))
            self._link_href = None
            self._link_parts = []

    def handle_data(self, data: str) -> None:
        if self._skip_depth:
            return
        self._buffer.append(data)
        if self._item_stack:
            self._item_stack[-1]["parts"].append(data)
        if self._heading_depth:
            self._heading_parts.append(data)
        if self._link_href:
            self._link_parts.append(data)

    def close(self) -> None:
        super().close()
        self._flush()

    def _flush(self) -> None:
        value = clean_text(" ".join(self._buffer))
        if value:
            self.lines.append(value)
        self._buffer = []


def clean_text(value: str) -> str:
    value = value.replace("\u200b", "").replace("\u2060", "").replace("\ufeff", "")
    value = value.replace("\u00e2\u0080\u008b", "")
    return re.sub(r"\s+", " ", value).strip()


def clean_title(value: str) -> str:
    return clean_text(re.sub(
        r"\s+10 der woche\s+-\s+(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+20\d{2}\s*$",
        "",
        value,
        flags=re.IGNORECASE,
    ))


def get_page(url: str, delay: float) -> PageText:
    request = Request(url, headers={"User-Agent": "DQV-10dw-archive-import/1.0"})
    with urlopen(request, timeout=30) as response:
        html = response.read().decode(response.headers.get_content_charset() or "utf-8", errors="replace")
    parser = PageText()
    parser.feed(html)
    parser.close()
    if delay:
        time.sleep(delay)
    return parser


def absolute_url(href: str, base: str) -> str:
    url = urljoin(base, href)
    parts = urlparse(url)
    return f"{parts.scheme}://{parts.netloc}{parts.path}"


def is_site_url(url: str) -> bool:
    return urlparse(url).netloc.lower() in {"quizverein.de", "www.quizverein.de"}


def article_links(page: PageText, base: str) -> set[str]:
    found = set()
    for _label, href in page.links:
        url = absolute_url(href, base)
        if is_site_url(url) and ARTICLE_PATH.match(urlparse(url).path):
            found.add(url)
    return found


def month_links(page: PageText, base: str) -> list[str]:
    found = set()
    for _label, href in page.links:
        url = absolute_url(href, base)
        if is_site_url(url) and MONTH_PATH.match(urlparse(url).path):
            found.add(url)
    return sorted(found, reverse=True)


def numbered_entries(
    lines: list[str],
    stop_at_share_footer: bool = False,
    infer_gaps: bool = False,
) -> dict[int, str]:
    parts: dict[int, list[str]] = {}
    current: int | None = None
    pending: list[str] = []
    for line in lines:
        folded = line.casefold()
        if "zu den antworten" in folded:
            break
        if stop_at_share_footer and current == 10 and folded in {"twittern", "teilen", "twittern teilen"}:
            break
        match = NUMBERED_LINE.match(line)
        if match:
            number = int(match.group(1))
            if current is not None and pending:
                missing = list(range(current + 1, number))
                if infer_gaps and missing and len(pending) >= len(missing):
                    groups = [[] for _ in missing]
                    for index, continuation in enumerate(pending):
                        groups[min(index, len(groups) - 1)].append(continuation)
                    for missing_number, group in zip(missing, groups):
                        parts[missing_number] = group
                else:
                    parts.setdefault(current, []).extend(pending)
                pending = []
            current = number
            parts.setdefault(number, []).append(match.group(2))
        elif current is not None:
            pending.append(line)
    if current is not None and pending:
        parts.setdefault(current, []).extend(pending)
    return {number: clean_text(" ".join(text_parts)) for number, text_parts in parts.items()}


def parse_article(url: str, delay: float) -> dict | None:
    article = get_page(url, delay)
    question_lines = article.numbered_items or article.lines
    questions = numbered_entries(question_lines, infer_gaps=True)
    if not questions:
        print(f"WARN: Keine nummerierten Fragen erkannt: {url}", file=sys.stderr)
        return None

    answer_url = None
    for label, href in article.links:
        if any(word in label.casefold() for word in ("antwort", "lösung")) or "10-der-woche-loesungen" in href.casefold():
            answer_url = absolute_url(href, url)
            break
    if not answer_url:
        slug = urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]
        answer_url = f"{BASE_URL}/10-der-woche-loesungen/{slug}-loesungen"

    answers_page = get_page(answer_url, delay)
    answer_lines = answers_page.numbered_items or answers_page.lines
    answers = numbered_entries(answer_lines, stop_at_share_footer=True)
    if not answers:
        print(f"WARN: Keine nummerierten Antworten erkannt: {answer_url}", file=sys.stderr)
        return None

    date_match = re.search(r"(\d{2})\.(\d{2})\.(\d{4})", " ".join(article.headings + article.lines[:8]))
    date = None
    if date_match:
        day, month, year = date_match.groups()
        date = f"{year}-{month}-{day}"
    title = next((heading for heading in article.headings if "10 der woche" in heading.casefold()), None)
    if not title:
        title = f"10 der Woche · {date or urlparse(url).path.rsplit('/', 1)[-1]}"
    title = clean_title(title)

    intro = extract_intro(article.lines, article.numbered_items)
    paired = [
        {"number": number, "question": question, "answer": answers[number]}
        for number, question in sorted(questions.items())
        if number in answers and question and answers[number]
    ]
    if len(paired) != 10:
        print(f"WARN: {len(paired)} Frage-Antwort-Paare erkannt (erwartet 10): {url}", file=sys.stderr)
    if not paired:
        return None

    slug = urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]
    return {
        "id": slug,
        "date": date,
        "title": title,
        "intro": intro,
        "articleUrl": url,
        "answersUrl": answer_url,
        "sample": False,
        "questions": paired,
    }


def extract_intro(lines: list[str], numbered_items: list[str] | None = None) -> str:
    first_question = None
    for index, line in enumerate(lines):
        if NUMBERED_LINE.match(line) and NUMBERED_LINE.match(line).group(1) == "1":
            first_question = index
            break
    if first_question is None and numbered_items:
        first_item = NUMBERED_LINE.match(numbered_items[0])
        first_question_text = first_item.group(2) if first_item else numbered_items[0]
        first_question_key = re.sub(r"\W+", "", clean_text(first_question_text)).casefold()
        for index, line in enumerate(lines):
            line_key = re.sub(r"\W+", "", clean_text(line)).casefold()
            if line_key and line_key == first_question_key:
                first_question = index
                break
    if first_question is None:
        return ""
    candidates = lines[:first_question]
    for line in reversed(candidates):
        archive_heading = re.match(
            r"^\s*(?:10 der woche|10 am donnerstag|throwback tuesday)\s*-\s*(?:\d{2}\.\d{2}\.\d{4}|(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\s+20\d{2})\b",
            line,
            re.IGNORECASE,
        )
        timestamp = re.match(r"^\s*\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2})?\s*$", line)
        if line and not archive_heading and not timestamp:
            return line
    return ""


def article_id(url: str) -> str:
    return urlparse(url).path.rstrip("/").rsplit("/", 1)[-1]


def collect_articles(
    limit: int | None,
    delay: float,
    known_ids: set[str] | None = None,
) -> list[str]:
    homepage = get_page(ARCHIVE_URL, delay)
    articles = article_links(homepage, ARCHIVE_URL)
    months = month_links(homepage, ARCHIVE_URL)
    for month_url in months:
        new_count = sum(1 for url in articles if known_ids is None or article_id(url) not in known_ids)
        if limit is not None and new_count >= limit:
            break
        try:
            month_page = get_page(month_url, delay)
        except (HTTPError, URLError, TimeoutError) as error:
            print(f"WARN: Monatsarchiv nicht erreichbar: {month_url} ({error})", file=sys.stderr)
            continue
        articles.update(article_links(month_page, month_url))
    def date_key(url: str) -> str:
        path = urlparse(url).path.rstrip("/")
        slug = path.rsplit("/", 1)[-1]
        match = re.search(r"(\d{2})(\d{2})(20\d{2})$", slug)
        if match:
            day, month, year = match.groups()
            return f"{year}-{month}-{day}"
        route = re.search(r"/10-der-woche/(20\d{2})/(\d{2})/", path)
        return f"{route.group(1)}-{route.group(2)}-00" if route else url

    ordered = sorted(articles, key=date_key, reverse=True)
    if known_ids is not None:
        ordered = [url for url in ordered if article_id(url) not in known_ids]
    return ordered[:limit] if limit is not None else ordered


def read_database(manifest_path: Path) -> tuple[dict, list[dict]]:
    """Read a split database or the older single-file archive format."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    quizzes = manifest.get("quizzes", [])
    if manifest.get("schemaVersion") != 2:
        return manifest, quizzes

    loaded = []
    for entry in quizzes:
        relative = entry.get("file") or f"quizzes/{quote(str(entry.get('id', '')), safe='-_.~')}.json"
        quiz_path = manifest_path.parent / relative
        try:
            loaded.append(json.loads(quiz_path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError) as error:
            print(f"WARN: Quizdatei nicht lesbar, Metadaten bleiben erhalten: {quiz_path} ({error})", file=sys.stderr)
            loaded.append({**entry, "questions": []})
    return manifest, loaded


def write_database(quizzes: list[dict], manifest_path: Path) -> None:
    """Write lightweight menu metadata and one question file per quiz."""
    quiz_dir = manifest_path.parent / "quizzes"
    quiz_dir.mkdir(parents=True, exist_ok=True)
    manifest_entries = []
    quiz_files: dict[str, str] = {}
    for quiz in quizzes:
        quiz_id = str(quiz.get("id") or "quiz")
        filename = f"{quote(quiz_id, safe='-_.~')}.json"
        quiz_data = {**quiz, "schemaVersion": 1}
        quiz_files[filename] = json.dumps(quiz_data, ensure_ascii=False, indent=2) + "\n"
        manifest_entries.append({
            "id": quiz_id,
            "date": quiz.get("date"),
            "title": quiz.get("title"),
            "questionCount": len(quiz.get("questions", [])),
            "sample": bool(quiz.get("sample", False)),
            "file": f"quizzes/{filename}",
        })

    manifest_core = {
        "schemaVersion": 2,
        "source": ARCHIVE_URL,
        "quizzes": manifest_entries,
    }
    previous_manifest = None
    try:
        previous_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        pass

    existing_filenames = {path.name for path in quiz_dir.glob("*.json")}
    quiz_files_unchanged = existing_filenames == set(quiz_files) and all(
        (quiz_dir / filename).read_text(encoding="utf-8") == contents
        for filename, contents in quiz_files.items()
    )
    manifest_unchanged = (
        isinstance(previous_manifest, dict)
        and all(previous_manifest.get(key) == value for key, value in manifest_core.items())
    )
    previous_generated_at = (
        previous_manifest.get("generatedAt")
        if isinstance(previous_manifest, dict) and isinstance(previous_manifest.get("generatedAt"), str)
        else None
    )
    generated_at = (
        previous_generated_at
        if manifest_unchanged and quiz_files_unchanged and previous_generated_at
        else datetime.now(timezone.utc).isoformat(timespec="seconds")
    )

    for filename, contents in quiz_files.items():
        (quiz_dir / filename).write_text(contents, encoding="utf-8")
    for old_file in quiz_dir.glob("*.json"):
        if old_file.name not in quiz_files:
            old_file.unlink()

    result = {
        "schemaVersion": 2,
        "source": ARCHIVE_URL,
        "generatedAt": generated_at,
        "quizzes": manifest_entries,
    }
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    cli = argparse.ArgumentParser(description=__doc__)
    selection = cli.add_mutually_exclusive_group()
    selection.add_argument("--limit", type=int, default=20, help="höchstens so viele neue Beiträge importieren (Standard: 20)")
    selection.add_argument("--all", action="store_true", help="alle noch nicht importierten Beiträge im Archiv suchen")
    selection.add_argument("--repair-incomplete", action="store_true", help="Sets mit weniger als zehn Paaren erneut parsen")
    selection.add_argument("--repair-missing-intros", action="store_true", help="fehlende Einleitungen vorhandener Sets erneut aus den Beiträgen lesen")
    cli.add_argument("--delay", type=float, default=0.35, help="Pause in Sekunden zwischen Seitenabrufen")
    cli.add_argument("--output", type=Path, default=OUT_FILE, help="JSON-Zieldatei")
    cli.add_argument("--refresh-existing", action="store_true", help="gefundene Sets erneut parsen und vorhandene Daten aktualisieren")
    args = cli.parse_args()

    if args.repair_incomplete and args.refresh_existing:
        cli.error("--refresh-existing kann nicht mit --repair-incomplete verwendet werden")

    if args.repair_missing_intros:
        try:
            _manifest, quizzes = read_database(args.output)
        except (OSError, json.JSONDecodeError) as error:
            print(f"Archivdatei kann nicht gelesen werden: {error}", file=sys.stderr)
            return 1
        targets = [quiz for quiz in quizzes if not str(quiz.get("intro") or "").strip() and quiz.get("articleUrl")]
        changed = 0
        for index, quiz in enumerate(targets, 1):
            url = quiz["articleUrl"]
            print(f"Einleitungen [{index}/{len(targets)}] {url}", file=sys.stderr)
            try:
                article = get_page(url, max(0.0, args.delay))
            except (HTTPError, URLError, TimeoutError, UnicodeError) as error:
                print(f"WARN: Beitrag nicht erneut lesbar: {url} ({error})", file=sys.stderr)
                continue
            intro = extract_intro(article.lines, article.numbered_items)
            if intro:
                quiz["intro"] = intro
                changed += 1
            else:
                print(f"WARN: Keine Einleitung erkannt: {url}", file=sys.stderr)
        write_database(quizzes, args.output)
        print(f"Einleitungen ergänzt: {changed} von {len(targets)}", file=sys.stderr)
    elif args.repair_incomplete:
        try:
            _manifest, quizzes = read_database(args.output)
        except (OSError, json.JSONDecodeError) as error:
            print(f"Archivdatei kann nicht gelesen werden: {error}", file=sys.stderr)
            return 1
        targets = [quiz for quiz in quizzes if len(quiz.get("questions", [])) < 10 and quiz.get("articleUrl")]
        for index, old_quiz in enumerate(targets, 1):
            url = old_quiz["articleUrl"]
            print(f"Reparatur [{index}/{len(targets)}] {url}", file=sys.stderr)
            try:
                refreshed = parse_article(url, max(0.0, args.delay))
            except (HTTPError, URLError, TimeoutError, UnicodeError) as error:
                print(f"WARN: Beitrag nicht erneut lesbar: {url} ({error})", file=sys.stderr)
                continue
            if refreshed and len(refreshed["questions"]) >= len(old_quiz["questions"]):
                quizzes[quizzes.index(old_quiz)] = refreshed
        for quiz in quizzes:
            quiz["title"] = clean_title(quiz.get("title", ""))
    else:
        try:
            if args.output.exists():
                _manifest, quizzes = read_database(args.output)
            else:
                quizzes = []
        except (OSError, json.JSONDecodeError) as error:
            print(f"Archivdatei kann nicht gelesen werden: {error}", file=sys.stderr)
            return 1

        existing_indices = {
            str(quiz.get("id")): index
            for index, quiz in enumerate(quizzes)
            if quiz.get("id")
        }
        known_ids = set() if args.refresh_existing else {
            str(quiz.get("id"))
            for quiz in quizzes
            if quiz.get("id") and quiz.get("questions")
        }
        limit = None if args.all else max(1, args.limit)
        try:
            urls = collect_articles(limit, max(0.0, args.delay), known_ids)
        except (HTTPError, URLError, TimeoutError) as error:
            print(f"Fehler beim Laden des DQV-Archivs: {error}", file=sys.stderr)
            return 1

        print(f"Vorhandene Quiz-Sets übernommen: {len(quizzes)}; neu zu parsen: {len(urls)}", file=sys.stderr)
        for index, url in enumerate(urls, 1):
            print(f"[{index}/{len(urls)}] {url}", file=sys.stderr)
            try:
                quiz = parse_article(url, max(0.0, args.delay))
            except (HTTPError, URLError, TimeoutError, UnicodeError) as error:
                print(f"WARN: Beitrag übersprungen: {url} ({error})", file=sys.stderr)
                continue
            if quiz:
                quiz_id = str(quiz.get("id") or "")
                if quiz_id in existing_indices:
                    quizzes[existing_indices[quiz_id]] = quiz
                else:
                    existing_indices[quiz_id] = len(quizzes)
                    quizzes.append(quiz)

    quizzes.sort(key=lambda quiz: quiz.get("date") or "", reverse=True)

    write_database(quizzes, args.output)
    print(f"Manifest geschrieben: {args.output} ({len(quizzes)} Quiz-Sets, einzelne Quizdateien in {args.output.parent / 'quizzes'})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
