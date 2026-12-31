# DQV „10 der Woche“ als Quizkarten

Eine kleine P5.js-Oberfläche mit statischem JSON-Archiv. Ein kleines Manifest stellt die Menüs Jahr → Monat → Quiz bereit. Die Fragen eines Sets werden erst geladen, wenn das Quiz ausgewählt wird. Die Antworten erscheinen nach dem Umdrehen der aktuellen Karte; danach wird sie als richtig oder falsch gewertet. Für richtige Antworten gibt es einen Punkt.

## Starten

Im Projektordner einen lokalen Webserver starten:

```sh
python -m http.server 8000
```

Dann `http://localhost:8000` im Browser öffnen. `data/manifest.json` enthält nur die Menü-Metadaten. Die Fragen liegen einzeln unter `data/quizzes/` und werden bei Auswahl eines Quiz geladen. Die Seite fragt das DQV-Archiv nicht live ab. P5.js wird über jsDelivr eingebunden.

Der Spielfortschritt wird lokal im Browser gespeichert. Das Menü markiert abgeschlossene Quiz-Sets grün. Die Gesamtpunkte summieren den jeweils besten Punktestand pro Quiz; der Durchschnitt zeigt die mittlere Prozentquote der besten Ergebnisse. Der Speicher bleibt auf diesem Browser und Gerät.

Über das Zahnrad in der Quiz-Auswahl lassen sich Sans Serif, Serif oder OpenDyslexic sowie die Schriftgröße für Kartenfragen und Antworten einstellen. Zu langer Kartentext kann mit Scrollen oder Wischen gelesen werden. Dort lassen sich auch alle gespeicherten Quiz-Ergebnisse und Bestwerte zurücksetzen.

## GitHub Pages und Jimdo

Der Workflow `.github/workflows/deploy-pages.yml` veröffentlicht den Ordner `DQV Quizkarte` bei jedem Push auf `main`. Im GitHub-Repository muss unter **Settings → Pages → Build and deployment** einmal **GitHub Actions** als Quelle ausgewählt werden. Die Seite wird danach unter `https://legitwelto.github.io/DQV10/` erreichbar sein.

Jimdo kann die veröffentlichte Seite über ein Widget/HTML-Element einbetten:

```html
<iframe
  src="https://legitwelto.github.io/DQV10/"
  title="DQV Quizkarten"
  loading="lazy"
  style="display:block;width:100%;height:900px;border:0"
></iframe>
```

## Archiv neu einlesen

GitHub Actions sucht automatisch täglich um 05:23 Uhr (Europe/Berlin) nach neuen Quiz-Sets, übernimmt sie ins Repository und veröffentlicht anschließend die aktualisierte Seite. Ein manueller Start ist über **Actions → Publish DQV Quiz → Run workflow** möglich. Wenn sich keine Quizdaten ändern, wird kein Commit erzeugt.

Der Importer verwendet nur die Python-Standardbibliothek. Standardmäßig sucht er nach bis zu 20 neuen Quiz-Sets und übernimmt bereits vorhandene Sets unverändert:

```sh
python tools/parse_dqv.py
```

Für das gesamte verlinkte Archiv. Bereits importierte Sets werden auch hier übersprungen:

```sh
python tools/parse_dqv.py --all
```

Vorhandene Sets erneut einlesen und aktualisieren:

```sh
python tools/parse_dqv.py --all --refresh-existing
```

Für einen bereits erzeugten Export versucht der Reparaturlauf, Sets mit weniger als zehn Frage-Antwort-Paaren erneut zu parsen:

```sh
python tools/parse_dqv.py --repair-incomplete
```

Fehlende Einleitungen vorhandener Quiz-Sets lassen sich separat erneut aus den Beitragsseiten einlesen:

```sh
python tools/parse_dqv.py --repair-missing-intros
```

Der Import erzeugt `data/manifest.json` und eine JSON-Datei pro Quiz unter `data/quizzes/`. Zum Begrenzen der neu importierten Sets kann `--limit 50` verwendet werden; mit `--output pfad/manifest.json` lässt sich ein anderes Manifest-Ziel wählen. Eine Quiz-Datei enthält Titel, Datum, Einleitung, Quellenlinks und gepaarte Fragen und Antworten. Wenn die Seitenstruktur einzelne Fragen nicht automatisch zuordnet, meldet das Skript die URL und die erkannte Anzahl, statt unvollständige Paare stillschweigend zu verbergen.

## Suchindex

`data/search-index.json` ist ein feldgewichteter BM25F-Index mit einem Dokument pro Quiz. Nur `intro` und `question` fließen in die Term-Postings ein; der Index enthält dafür keine Antworttexte. Einleitung und Fragen haben dasselbe Feldgewicht. Unicode wird normalisiert und kleingeschrieben; es gibt kein Stemming.

Die Quiz-Auswahl zeigt während der Eingabe die fünf bestplatzierten Quiz-Sets. Das Ranking aktualisiert sich bei jedem Tastendruck; der letzte Begriff wird als Präfix gesucht. Die Indexdatei enthält nur IDs und Ranking-Daten. Für die Erklärungsausschnitte lädt die Seite nach kurzer Eingabepause die JSON-Dateien der fünf Treffer und liest daraus ausschließlich Einleitung und Fragen. Ein Klick auf den Treffer lädt das Quiz zum Spielen.

GitHub Actions baut den Index nach dem täglichen Import neu und committet ihn zusammen mit Archivänderungen. Er wird außerdem bei manuellen Workflow-Starts und Pushes aktualisiert. Lokal lässt er sich so erzeugen:

```sh
python tools/build_search_index.py
```

Die Seite liest die Dokument- und Term-Postings aus und berechnet BM25F. Für jedes Suchwort ist `df` die Zahl der Quiz-Dokumente, in deren Einleitung oder Fragenfeld es vorkommt. Die IDF ist `ln(1 + (N - df + 0.5) / (df + 0.5))`. Die normalisierte Termfrequenz summiert je Feld `fieldWeight × tf / (1 - b + b × fieldLength / averageFieldLength)`; die Gewichtung und `b` stehen im Index. Der BM25-Termbeitrag lautet `IDF × ((k1 + 1) × weightedTf) / (k1 + weightedTf)`.

Das mitgelieferte Archiv enthält 1.131 eingelesene Quiz-Sets (Datenstand: 29.12.2026). Bei einem früheren vollständigen Import waren sieben im Monatsarchiv verlinkte Seiten nicht erreichbar. Historische Beiträge mit weniger als zehn erkannten Frage-Antwort-Paaren bleiben mit ihrer tatsächlichen Zahl enthalten; der Parser meldet solche Abweichungen beim Import.

## JSON-Format

```json
{
  "schemaVersion": 2,
  "source": "https://www.quizverein.de/10-der-woche",
  "generatedAt": "2026-11-26T12:00:00+00:00",
  "quizzes": [
    {
      "id": "beitrag-slug",
      "date": "2026-11-22",
      "title": "10 der Woche · 22.11.2026",
      "questionCount": 10,
      "sample": false,
      "file": "quizzes/beitrag-slug.json"
    }
  ]
}
```

Die referenzierte Datei `data/quizzes/beitrag-slug.json` enthält die Einleitung, Quellenlinks und Fragen dieses Quiz-Sets.
