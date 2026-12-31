const DATA_URL = "data/manifest.json";
const SEARCH_INDEX_URL = "data/search-index.json";
const PROGRESS_KEY = "dqv-quiz-progress-v1";
const SETTINGS_KEY = "dqv-quiz-settings-v1";
// p5 canvas text gets a single family name; the settings preview can use CSS stacks.
const FONT_FAMILIES = {
  sans: { canvas: "Manrope", preview: "Manrope, 'Segoe UI', sans-serif" },
  serif: { canvas: "Georgia", preview: "Georgia, 'Times New Roman', serif" },
  dyslexic: { canvas: "OpenDyslexic", preview: "OpenDyslexic, sans-serif" }
};
const COLORS = {
  bg: "#101a1b",
  card: "#172323",
  ink: "#f3f0e7",
  muted: "#9aa5a1",
  line: "#34413c",
  accent: "#c6fa64",
  coral: "#ff8a6b",
  green: "#b9f276",
  red: "#ff9278"
};

let archive = null;
let searchIndex = null;
let searchIndexPromise = null;
let searchTerms = [];
let selectedQuiz = null;
let selectedQuizId = null;
let questionIndex = 0;
let points = 0;
let rightCount = 0;
let wrongCount = 0;
let flipped = false;
let flipAmount = 0;
let finished = false;
let started = false;
let cardBox;
let cardTextBox;
let buttons = {};
let contentScroll = 0;
let maxContentScroll = 0;
let activeYear = null;
let activeMonth = null;
let loadingQuiz = false;
let quizLoadRequest = 0;
const quizCache = new Map();
const progress = readProgress();
const settings = readSettings();
const searchPassageCache = new Map();
const searchPassageRequests = new Map();
let searchRenderVersion = 0;
let searchEvidenceTimer = 0;

function setup() {
  const canvas = createCanvas(windowWidth, canvasHeight());
  canvas.parent("canvas-wrap");
  bindCanvasInput(canvas.elt);
  textFont("Manrope, Segoe UI, sans-serif");
  const picker = document.querySelector("#picker");
  document.querySelector("#picker-toggle").addEventListener("click", () => {
    if (picker.open) closeQuizPicker();
    else openQuizPicker();
  });
  document.querySelector("#picker-close").addEventListener("click", closeQuizPicker);
  picker.addEventListener("close", () => {
    if (!document.querySelector("#settings-panel").hidden) setSettingsOpen(false, false);
    updatePickerToggle();
  });
  setupSettings();
  setupSearch();
  openQuizPicker();
  loadManifest();
}

function readSettings() {
  const defaults = { font: "sans", fontSize: 22 };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const font = Object.prototype.hasOwnProperty.call(FONT_FAMILIES, saved.font) ? saved.font : defaults.font;
    const fontSize = Number(saved.fontSize);
    return {
      font,
      fontSize: Number.isFinite(fontSize) ? Math.min(40, Math.max(14, fontSize)) : defaults.fontSize
    };
  } catch (_error) {
    return defaults;
  }
}

function setupSettings() {
  const toggle = document.querySelector("#settings-toggle");
  const panel = document.querySelector("#settings-panel");
  const fontSelect = document.querySelector("#font-family");
  const sizeInput = document.querySelector("#font-size");
  toggle.addEventListener("click", () => setSettingsOpen(panel.hidden));
  document.querySelector("#settings-back").addEventListener("click", () => setSettingsOpen(false));
  fontSelect.addEventListener("change", () => {
    settings.font = fontSelect.value;
    contentScroll = 0;
    saveSettings();
    updateSettingsPreview();
  });
  sizeInput.addEventListener("input", () => {
    settings.fontSize = Number(sizeInput.value);
    contentScroll = 0;
    saveSettings();
    updateSettingsPreview();
  });
  document.querySelector("#reset-progress").addEventListener("click", resetAllProgress);
  updateSettingsPreview();
}

function setSettingsOpen(open, restoreFocus = true) {
  const main = document.querySelector("#picker-content");
  const panel = document.querySelector("#settings-panel");
  const toggle = document.querySelector("#settings-toggle");
  document.querySelector("#picker").setAttribute("aria-labelledby", open ? "settings-heading" : "picker-heading");
  main.hidden = open;
  panel.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  if (open) {
    document.querySelector("#settings-status").textContent = "";
    document.querySelector("#font-family").focus();
  } else if (restoreFocus) {
    toggle.focus();
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.warn("Die Lesedarstellung konnte nicht gespeichert werden:", error);
  }
}

function updateSettingsPreview() {
  const fontSelect = document.querySelector("#font-family");
  const sizeInput = document.querySelector("#font-size");
  const sizeLabel = document.querySelector("#font-size-value");
  const preview = document.querySelector("#font-preview");
  if (!fontSelect || !sizeInput || !sizeLabel || !preview) return;
  fontSelect.value = settings.font;
  sizeInput.value = String(settings.fontSize);
  sizeLabel.value = `${settings.fontSize} px`;
  sizeLabel.textContent = `${settings.fontSize} px`;
  preview.style.fontFamily = FONT_FAMILIES[settings.font].preview;
  preview.style.fontSize = `${settings.fontSize}px`;
}

function fontFamily(name = settings.font) {
  return (FONT_FAMILIES[name] || FONT_FAMILIES.sans).canvas;
}

function resetAllProgress() {
  if (!window.confirm("Alle gespeicherten Quiz-Ergebnisse und Bestwerte zurücksetzen?")) return;
  progress.quizzes = {};
  let storageReset = true;
  try {
    localStorage.removeItem(PROGRESS_KEY);
  } catch (error) {
    console.warn("Der gespeicherte Quizstand konnte nicht gelöscht werden:", error);
    storageReset = false;
  }
  updateScoreboard();
  if (archive) renderQuizzes();
  document.querySelector("#settings-status").textContent = storageReset
    ? "Alle Quiz-Ergebnisse wurden zurückgesetzt."
    : "Die Statistik wurde hier zurückgesetzt, aber der Browser konnte den Speicher nicht löschen.";
}

function canvasHeight() {
  if (isPhoneQuizInProgress()) {
    const wrap = document.querySelector("#canvas-wrap");
    return max(260, wrap?.clientHeight || windowHeight - 52);
  }
  return max(260, windowHeight - (windowWidth < 620 ? 170 : 200));
}

function isPhoneQuizInProgress() {
  const phoneViewport = windowWidth < 620 || (windowWidth <= 900 && windowHeight <= 520);
  return phoneViewport && started;
}

function syncQuizLayout() {
  const compact = isPhoneQuizInProgress();
  document.querySelector("#app")?.classList.toggle("quiz-in-progress", compact);
  requestAnimationFrame(() => resizeCanvas(windowWidth, canvasHeight()));
}

function openQuizPicker() {
  const picker = document.querySelector("#picker");
  if (!picker.open) picker.showModal();
  updatePickerToggle();
  document.querySelector("#picker-close").focus();
}

function closeQuizPicker() {
  const picker = document.querySelector("#picker");
  if (picker.open) picker.close();
  updatePickerToggle();
  requestAnimationFrame(() => document.querySelector("#picker-toggle").focus());
}

function updatePickerToggle() {
  const picker = document.querySelector("#picker");
  const toggle = document.querySelector("#picker-toggle");
  if (!picker || !toggle) return;
  toggle.setAttribute("aria-expanded", String(picker.open));
  toggle.textContent = picker.open ? "Auswahl schließen" : "Quiz wählen";
}

async function loadManifest() {
  try {
    const response = await fetch(DATA_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    archive = await response.json();
    archive.quizzes = Array.isArray(archive.quizzes) ? archive.quizzes : [];
    archive.quizzes.sort((a, b) => {
      const dateOrder = quizDate(b).localeCompare(quizDate(a));
      return dateOrder || String(a.title || "").localeCompare(String(b.title || ""), "de");
    });
    renderYears();
    renderMonths();
    renderQuizzes();
    renderSearchResults(document.querySelector("#quiz-search-input").value);
    if (document.querySelector("#picker").open) {
      document.querySelector("#year-options button")?.focus();
    }
    updateScoreboard();
    setMenuStatus(archive.quizzes.length
      ? "Wähle Jahr, Monat und Quiz. Die Fragen werden erst dann geladen."
      : "Das Archiv enthält keine Quiz-Sets.");
  } catch (error) {
    archive = { quizzes: [] };
    setMenuStatus("Das Quiz-Manifest konnte nicht geladen werden. Bitte lade die Seite über einen lokalen Webserver.");
    console.error("Quiz-Manifest konnte nicht geladen werden:", error);
  }
}

function setupSearch() {
  const input = document.querySelector("#quiz-search-input");
  input.addEventListener("input", (event) => {
    renderSearchResults(event.currentTarget.value);
    if (queryParts(event.currentTarget.value).length && !searchIndex) loadSearchIndex();
  });
}

function loadSearchIndex() {
  if (searchIndex) return Promise.resolve();
  if (searchIndexPromise) return searchIndexPromise;
  const status = document.querySelector("#search-status");
  searchIndexPromise = (async () => {
    try {
      const response = await fetch(SEARCH_INDEX_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const index = await response.json();
      if (index.schemaVersion !== 2 || !Array.isArray(index.documents) || !index.terms) {
        throw new Error("Unerwartetes Suchindex-Format.");
      }
      searchIndex = index;
      searchTerms = Object.keys(index.terms).sort();
      if (status) status.textContent = "Durchsucht Einleitungen und Fragen. Treffer aktualisieren sich beim Tippen.";
      renderSearchResults(document.querySelector("#quiz-search-input").value);
    } catch (error) {
      searchIndexPromise = null;
      if (status) status.textContent = "Die Suche ist gerade nicht verfügbar.";
      console.error("Suchindex konnte nicht geladen werden:", error);
    }
  })();
  return searchIndexPromise;
}

function normalizeSearchText(value) {
  return value.normalize("NFKC").toLocaleLowerCase("de-DE").replace(/ß/g, "ss").replace(/ς/g, "σ");
}

function queryParts(value) {
  const normalized = normalizeSearchText(value);
  const found = [...normalized.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => match[0]);
  const trailingSpace = /\s$/u.test(value);
  return found.map((term, index) => ({
    term,
    prefix: (!trailingSpace && index === found.length - 1) || term.length < 2
  }));
}

function termsWithPrefix(prefix) {
  let low = 0;
  let high = searchTerms.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (searchTerms[middle] < prefix) low = middle + 1;
    else high = middle;
  }
  const matches = [];
  for (let index = low; index < searchTerms.length && searchTerms[index].startsWith(prefix); index++) {
    matches.push(searchTerms[index]);
  }
  return matches;
}

function scoreIndexTerm(term) {
  const fields = searchIndex.terms[term];
  if (!fields) return new Map();
  const frequencies = new Map();
  for (const field of ["intro", "questions"]) {
    for (const [docNumber, frequency] of fields[field] || []) {
      let counts = frequencies.get(docNumber);
      if (!counts) {
        counts = { intro: 0, questions: 0 };
        frequencies.set(docNumber, counts);
      }
      counts[field] = frequency;
    }
  }

  const documentCount = searchIndex.documentCount;
  const inverseDocumentFrequency = Math.log(1 + (documentCount - frequencies.size + 0.5) / (frequencies.size + 0.5));
  const { k1, b, fieldWeights } = searchIndex.algorithm;
  const scores = new Map();
  for (const [docNumber, counts] of frequencies) {
    const document = searchIndex.documents[docNumber];
    let weightedFrequency = 0;
    for (const field of ["intro", "questions"]) {
      const length = field === "intro" ? document.introLength : document.questionsLength;
      const averageLength = searchIndex.averageFieldLengths[field] || 1;
      const normalization = 1 - b[field] + b[field] * (length / averageLength);
      weightedFrequency += fieldWeights[field] * counts[field] / normalization;
    }
    if (weightedFrequency > 0) {
      scores.set(docNumber, inverseDocumentFrequency * ((k1 + 1) * weightedFrequency) / (k1 + weightedFrequency));
    }
  }
  return scores;
}

function rankSearchResults(parts) {
  const scores = new Map();
  for (const part of parts.filter((item) => !item.prefix)) {
    const termScores = scoreIndexTerm(part.term);
    for (const [docNumber, score] of termScores) {
      scores.set(docNumber, (scores.get(docNumber) || 0) + score);
    }
  }

  const prefixes = parts.filter((item) => item.prefix);
  for (const part of prefixes) {
    const bestPrefixScores = new Map();
    for (const term of termsWithPrefix(part.term)) {
      for (const [docNumber, score] of scoreIndexTerm(term)) {
        if (score > (bestPrefixScores.get(docNumber) || 0)) bestPrefixScores.set(docNumber, score);
      }
    }
    for (const [docNumber, score] of bestPrefixScores) {
      scores.set(docNumber, (scores.get(docNumber) || 0) + score);
    }
  }

  return [...scores]
    .filter(([, score]) => score > 0)
    .sort((left, right) => {
      const scoreOrder = right[1] - left[1];
      if (scoreOrder) return scoreOrder;
      const leftDate = quizDate(searchIndex.documents[left[0]]);
      const rightDate = quizDate(searchIndex.documents[right[0]]);
      return rightDate.localeCompare(leftDate);
    })
    .slice(0, 5)
    .map(([docNumber, score]) => ({ document: searchIndex.documents[docNumber], score }));
}

function passageMatchCount(text, parts) {
  const tokens = new Set([...normalizeSearchText(text).matchAll(/[\p{L}\p{N}]+/gu)].map((match) => match[0]));
  return parts.reduce((count, part) => {
    const matched = part.prefix
      ? [...tokens].some((token) => token.startsWith(part.term))
      : tokens.has(part.term);
    return count + (matched ? 1 : 0);
  }, 0);
}

function passageExcerpt(text, parts, limit = 210) {
  if (text.length <= limit) return text;
  const matches = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  const firstMatch = matches.find((token) => {
    const normalizedToken = normalizeSearchText(token[0]);
    return parts.some((part) => part.prefix
      ? normalizedToken.startsWith(part.term)
      : normalizedToken === part.term);
  });
  const center = firstMatch ? firstMatch.index : 0;
  let start = Math.max(0, center - 65);
  if (start > 0) {
    const nextSpace = text.indexOf(" ", start);
    start = nextSpace < 0 ? start : nextSpace + 1;
  }
  let end = Math.min(text.length, start + limit);
  if (end < text.length) {
    const previousSpace = text.lastIndexOf(" ", end);
    if (previousSpace > start + limit * 0.65) end = previousSpace;
  }
  return `${start ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

function bestSearchEvidence(document, parts) {
  const passages = [];
  if (document.intro) passages.push({ text: document.intro, label: "Einleitung" });
  for (const question of document.questions || []) {
    if (question.text) passages.push({ text: question.text, label: `Frage ${question.number}` });
  }
  let best = null;
  for (const passage of passages) {
    const matches = passageMatchCount(passage.text, parts);
    if (matches > (best?.matches || 0)) best = { ...passage, matches };
  }
  if (!best) return { label: "Quiztext", excerpt: "Dieser Quiztext passt zu deiner Suche." };
  return { label: best.label, excerpt: passageExcerpt(best.text, parts) };
}

function loadSearchPassages(quiz) {
  if (searchPassageCache.has(quiz.id)) return Promise.resolve(searchPassageCache.get(quiz.id));
  if (searchPassageRequests.has(quiz.id)) return searchPassageRequests.get(quiz.id);
  const quizUrl = new URL(quiz.file, new URL(DATA_URL, document.baseURI));
  const request = fetch(quizUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((data) => {
      const passages = {
        intro: String(data.intro || ""),
        questions: Array.isArray(data.questions)
          ? data.questions.filter((item) => item && typeof item === "object").map((item) => ({
            number: item.number,
            text: String(item.question || "")
          }))
          : []
      };
      searchPassageCache.set(quiz.id, passages);
      return passages;
    })
    .finally(() => searchPassageRequests.delete(quiz.id));
  searchPassageRequests.set(quiz.id, request);
  return request;
}

function setSearchEvidence(why, excerpt, quizText, parts) {
  const evidence = bestSearchEvidence(quizText, parts);
  why.textContent = `Passt zu deiner Suche · ${evidence.label}`;
  excerpt.textContent = evidence.excerpt;
}

function renderSearchResults(value) {
  const renderVersion = ++searchRenderVersion;
  const resultsBox = document.querySelector("#search-results");
  const status = document.querySelector("#search-status");
  const parts = queryParts(value);
  window.clearTimeout(searchEvidenceTimer);
  resultsBox.replaceChildren();
  if (!parts.length) {
    resultsBox.hidden = true;
    if (value.trim() && status) status.textContent = "Gib mindestens ein Suchwort ein.";
    else if (status && searchIndex) status.textContent = "Durchsucht Einleitungen und Fragen. Treffer aktualisieren sich beim Tippen.";
    return;
  }
  resultsBox.hidden = false;
  if (!searchIndex || !archive) {
    const loading = document.createElement("p");
    loading.className = "search-empty";
    loading.textContent = "Suche wird geladen …";
    resultsBox.append(loading);
    if (status) status.textContent = "";
    return;
  }

  const results = rankSearchResults(parts);
  if (!results.length) {
    const empty = document.createElement("p");
    empty.className = "search-empty";
    empty.textContent = "Keine passenden Quiz gefunden.";
    resultsBox.append(empty);
    if (status) status.textContent = "0 Treffer";
    return;
  }

  const pendingEvidence = [];
  for (const { document: quiz } of results) {
    const card = document.createElement("article");
    card.className = "search-result";
    const heading = document.createElement("div");
    heading.className = "search-result-heading";
    const titleButton = document.createElement("button");
    titleButton.type = "button";
    titleButton.className = "search-result-title";
    titleButton.textContent = quiz.title || "Quiz ohne Titel";
    titleButton.title = "Dieses Quiz spielen";
    titleButton.addEventListener("click", () => selectQuiz(quiz));
    const meta = document.createElement("span");
    meta.className = "search-result-meta";
    const date = quizDate(quiz).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const dateLabel = date ? `${date[3]}.${date[2]}.${date[1]}` : "";
    meta.textContent = [dateLabel, `${quiz.questionCount} Fragen`].filter(Boolean).join(" · ");
    const why = document.createElement("p");
    why.className = "search-result-why";
    const excerpt = document.createElement("p");
    excerpt.className = "search-result-excerpt";
    const cachedPassages = searchPassageCache.get(quiz.id);
    if (cachedPassages) {
      setSearchEvidence(why, excerpt, cachedPassages, parts);
    } else {
      why.textContent = "Prüfe passenden Abschnitt …";
      pendingEvidence.push({ quiz, why, excerpt });
    }
    heading.append(titleButton, meta);
    card.append(heading, why, excerpt);
    resultsBox.append(card);
  }
  if (status) status.textContent = `Die besten ${results.length} Treffer`;
  if (pendingEvidence.length) {
    searchEvidenceTimer = window.setTimeout(() => {
      for (const { quiz, why, excerpt } of pendingEvidence) {
        loadSearchPassages(quiz).then((passages) => {
          if (renderVersion !== searchRenderVersion || document.querySelector("#quiz-search-input").value !== value) return;
          setSearchEvidence(why, excerpt, passages, parts);
        }).catch((error) => {
          if (renderVersion !== searchRenderVersion || document.querySelector("#quiz-search-input").value !== value) return;
          why.textContent = "Passender Abschnitt nicht verfügbar";
          excerpt.textContent = "Das Quiz kann weiterhin über seinen Titel geöffnet werden.";
          console.warn("Suchergebnistext konnte nicht geladen werden:", error);
        });
      }
    }, 180);
  }
}

function periodForQuiz(quiz) {
  const match = quizDate(quiz).match(/^(\d{4})-(\d{2})-/);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
    return { year: "Ohne Datum", monthKey: "Ohne Datum", monthLabel: "Ohne Datum" };
  }
  const monthNames = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  return {
    year: match[1],
    monthKey: `${match[1]}-${match[2]}`,
    monthLabel: monthNames[Number(match[2]) - 1]
  };
}

function renderYears() {
  const container = document.querySelector("#year-options");
  container.replaceChildren();
  const counts = new Map();
  for (const quiz of archive.quizzes) {
    const { year } = periodForQuiz(quiz);
    counts.set(year, (counts.get(year) || 0) + 1);
  }
  const years = [...counts.keys()].sort((a, b) => {
    if (a === "Ohne Datum") return 1;
    if (b === "Ohne Datum") return -1;
    return b.localeCompare(a);
  });
  for (const year of years) {
    const button = menuButton(container, year, counts.get(year), activeYear === year);
    button.addEventListener("click", () => {
      activeYear = year;
      activeMonth = null;
      selectedQuizId = null;
      clearSelectedQuiz();
      renderYears();
      renderMonths();
      renderQuizzes();
      setMenuStatus(`Jahr ${year} ausgewählt. Wähle einen Monat.`);
    });
  }
}

function renderMonths() {
  const container = document.querySelector("#month-options");
  container.replaceChildren();
  if (!activeYear) {
    menuHint(container, "Zuerst ein Jahr auswählen.");
    return;
  }
  const months = new Map();
  for (const quiz of archive.quizzes) {
    const period = periodForQuiz(quiz);
    if (period.year !== activeYear) continue;
    const current = months.get(period.monthKey) || { label: period.monthLabel, count: 0 };
    current.count++;
    months.set(period.monthKey, current);
  }
  const monthKeys = [...months.keys()].sort((a, b) => b.localeCompare(a));
  for (const monthKey of monthKeys) {
    const month = months.get(monthKey);
    const button = menuButton(container, month.label, month.count, activeMonth === monthKey);
    button.addEventListener("click", () => {
      activeMonth = monthKey;
      selectedQuizId = null;
      clearSelectedQuiz();
      renderMonths();
      renderQuizzes();
      setMenuStatus(`${month.label} ${activeYear} ausgewählt. Wähle ein Quiz.`);
    });
  }
}

function renderQuizzes() {
  const container = document.querySelector("#quiz-options");
  container.replaceChildren();
  if (!activeYear || !activeMonth) {
    menuHint(container, "Zuerst einen Monat auswählen.");
    return;
  }
  const quizzes = archive.quizzes.filter((quiz) => {
    const period = periodForQuiz(quiz);
    return period.year === activeYear && period.monthKey === activeMonth;
  });
  for (const quiz of quizzes) {
    const record = progress.quizzes[quiz.id];
    const completed = Boolean(record && Number.isFinite(record.bestPoints));
    const label = pickerLabel(quiz);
    const detail = completed ? `✓ ${record.bestPoints}/${record.questionCount}` : `${quiz.questionCount || 0} Fragen`;
    const button = menuButton(container, label, detail, selectedQuizId === quiz.id, completed);
    button.classList.add("quiz-choice");
    button.title = label;
    button.addEventListener("click", () => selectQuiz(quiz));
  }
}

function menuButton(container, label, meta, selected = false, completed = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "menu-option";
  button.setAttribute("aria-pressed", String(selected));
  const labelSpan = document.createElement("span");
  labelSpan.className = "menu-option-label";
  labelSpan.textContent = label;
  const metaSpan = document.createElement("span");
  metaSpan.className = `menu-option-meta${completed ? " completed" : ""}`;
  metaSpan.textContent = String(meta);
  button.append(labelSpan, metaSpan);
  container.append(button);
  return button;
}

function menuHint(container, message) {
  const hint = document.createElement("span");
  hint.className = "menu-hint";
  hint.textContent = message;
  container.append(hint);
}

async function selectQuiz(metadata) {
  const request = ++quizLoadRequest;
  selectedQuizId = metadata.id;
  loadingQuiz = true;
  clearSelectedQuiz(false);
  renderQuizzes();
  setMenuStatus(`„${metadata.title}“ wird geladen …`);
  try {
    let quiz = quizCache.get(metadata.id);
    if (!quiz) {
      const quizUrl = new URL(metadata.file, new URL(DATA_URL, document.baseURI));
      const response = await fetch(quizUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      quiz = { ...metadata, ...data };
      if (!Array.isArray(quiz.questions)) throw new Error("Quizdatei enthält keine Fragen.");
      quizCache.set(metadata.id, quiz);
    }
    if (request !== quizLoadRequest) return;
    selectedQuiz = quiz;
    loadingQuiz = false;
    resetQuiz(false);
    setMenuStatus(`„${quiz.title}“ ist bereit. Starte das Quiz auf der Karte.`);
    closeQuizPicker();
  } catch (error) {
    if (request !== quizLoadRequest) return;
    loadingQuiz = false;
    selectedQuiz = null;
    setMenuStatus(`Quiz konnte nicht geladen werden: ${metadata.title}`);
    console.error("Quiz konnte nicht geladen werden:", error);
  }
}

function clearSelectedQuiz(clearLoading = true) {
  if (clearLoading) quizLoadRequest++;
  selectedQuiz = null;
  if (clearLoading) loadingQuiz = false;
  resetQuiz(false);
}

function setMenuStatus(message) {
  const status = document.querySelector("#menu-status");
  if (status) status.textContent = message;
}

function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}");
    return { quizzes: saved.quizzes && typeof saved.quizzes === "object" ? saved.quizzes : {} };
  } catch (_error) {
    return { quizzes: {} };
  }
}

function updateScoreboard() {
  if (!archive) return;
  const records = archive.quizzes.map((quiz) => progress.quizzes[quiz.id]).filter((record) => record && Number.isFinite(record.bestPoints));
  const total = records.reduce((sum, record) => sum + record.bestPoints, 0);
  const average = records.length
    ? records.reduce((sum, record) => sum + (record.bestPoints / Math.max(1, record.questionCount)) * 100, 0) / records.length
    : null;
  document.querySelector("#completed-count").textContent = `${records.length} / ${archive.quizzes.length}`;
  document.querySelector("#total-score").textContent = String(total);
  document.querySelector("#average-score").textContent = average === null ? "–" : `${average.toFixed(1)}%`;
}

function saveQuizResult(quiz) {
  const previous = progress.quizzes[quiz.id] || {};
  progress.quizzes[quiz.id] = {
    bestPoints: Math.max(Number(previous.bestPoints) || 0, points),
    latestPoints: points,
    questionCount: quiz.questions.length,
    attempts: (Number(previous.attempts) || 0) + 1,
    completedAt: new Date().toISOString()
  };
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch (error) {
    console.warn("Der Quizstand konnte nicht lokal gespeichert werden:", error);
  }
  updateScoreboard();
  renderQuizzes();
}

function quizDate(quiz) {
  const stored = String(quiz.date || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(stored)) return stored;

  const candidates = [quiz.id, quiz.articleUrl, quiz.title].filter(Boolean).map(String);
  for (const value of candidates) {
    const compact = value.match(/(\d{2})(\d{2})(20\d{2})$/);
    if (compact) return `${compact[3]}-${compact[2]}-${compact[1]}`;
    const dotted = value.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    if (dotted) return `${dotted[3]}-${dotted[2]}-${dotted[1]}`;
  }
  for (const value of candidates) {
    const routeDate = value.match(/\/(20\d{2})\/(\d{2})\//);
    if (routeDate) return `${routeDate[1]}-${routeDate[2]}-00`;
  }
  return "";
}

function pickerLabel(quiz) {
  const title = quiz.title || "Quiz ohne Titel";
  const sortableDate = quizDate(quiz);
  const match = sortableDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return title;
  const [, year, month, day] = match;
  const dateLabel = day === "00" ? `${month}.${year}` : `${day}.${month}.${year}`;
  if (title.includes(dateLabel)) return title;
  return `${dateLabel} · ${title}`;
}

function windowResized() {
  syncQuizLayout();
}

function currentQuiz() {
  return selectedQuiz;
}

function resetQuiz(shouldStart = true) {
  questionIndex = 0;
  points = 0;
  rightCount = 0;
  wrongCount = 0;
  flipped = false;
  flipAmount = 0;
  finished = false;
  started = shouldStart;
  contentScroll = 0;
  maxContentScroll = 0;
  syncQuizLayout();
}

function draw() {
  lerpFlip();
  background(COLORS.bg);
  if (!isPhoneQuizInProgress()) drawHeading();
  const quiz = currentQuiz();
  if (!archive || loadingQuiz) {
    drawLoadingState();
    return;
  }
  if (!quiz) {
    drawChooseState();
    return;
  }
  if (!quiz.questions || quiz.questions.length === 0) {
    drawChooseState();
    return;
  }
  if (finished) {
    drawResults(quiz);
    return;
  }
  if (!started) {
    drawIntroduction(quiz);
    return;
  }
  drawStats(quiz);
  drawCard(quiz);
  drawProgress(quiz);
}

function drawHeading() {
  noStroke();
  fill(COLORS.muted);
  textAlign(CENTER, TOP);
  textStyle(BOLD);
  textSize(width < 620 ? 9 : 10);
  text("QUIZ-ARCHIV  /  LERNKARTEN", width / 2, 35);
  fill(COLORS.ink);
  textSize(width < 620 ? 24 : 31);
  text("10 der Woche", width / 2, 53);
  fill(COLORS.muted);
  textStyle(NORMAL);
  textSize(12);
  text("Erst überlegen. Dann aufdecken. Danach selbst bewerten.", width / 2, 94);
}

function drawIntroduction(quiz) {
  const w = min(width - 36, 620);
  const h = min(330, max(200, height - 205));
  const x = (width - w) / 2;
  const y = max(128, (height - h) / 2 + 25);
  noStroke();
  fill(COLORS.card);
  stroke(COLORS.line);
  rect(x, y, w, h, 20);
  noStroke();
  fill(COLORS.accent);
  textFont("DM Mono, Consolas, monospace");
  textAlign(LEFT, TOP);
  textSize(10);
  text(quiz.sample ? "DEMO-SET" : (quiz.date || "10 DER WOCHE"), x + 30, y + 27);

  fill(COLORS.ink);
  textFont("Manrope, Segoe UI, sans-serif");
  textStyle(BOLD);
  const titleSize = width < 620 ? 21 : 26;
  textSize(titleSize);
  textAlign(LEFT, TOP);
  const titleLines = wrapText(quiz.title || "10 der Woche", w - 60, titleSize);
  let titleY = y + 58;
  for (const line of titleLines.slice(0, 2)) {
    text(line, x + 30, titleY);
    titleY += titleSize * 1.35;
  }

  textStyle(NORMAL);
  fill(COLORS.muted);
  const introSize = 14;
  textSize(introSize);
  const introLines = wrapText(quiz.intro || "Zehn Fragen warten auf dich.", w - 60, introSize);
  const introTop = titleY + 13;
  const introBottom = y + h - 72;
  const introHeight = max(30, introBottom - introTop);
  maxContentScroll = max(0, introLines.length * 21 - introHeight);
  contentScroll = constrain(contentScroll, 0, maxContentScroll);
  drawingContext.save();
  drawingContext.beginPath();
  drawingContext.rect(x + 26, introTop - 3, w - 52, introHeight);
  drawingContext.clip();
  let introY = introTop - contentScroll;
  for (const line of introLines) {
    text(line, x + 30, introY);
    introY += 21;
  }
  drawingContext.restore();
  if (maxContentScroll > 0) {
    textAlign(RIGHT, BOTTOM);
    fill(COLORS.muted);
    textSize(10);
    text("Einleitung scrollen ↓", x + w - 28, introBottom - 5);
  }
  buttons.begin = { x: width / 2 - 105, y: y + h - 57, w: 210, h: 40 };
  roundedButton(buttons.begin, "Quiz starten   →", COLORS.accent, "#17211a");
}

function drawStats(quiz) {
  if (isPhoneQuizInProgress()) {
    noStroke();
    textFont("DM Mono, Consolas, monospace");
    textSize(11);
    textAlign(LEFT, CENTER);
    fill(COLORS.muted);
    text(`${String(questionIndex + 1).padStart(2, "0")} / ${String(quiz.questions.length).padStart(2, "0")}`, 18, 22);
    textAlign(RIGHT, CENTER);
    fill(COLORS.accent);
    text(`${points} PUNKTE`, width - 18, 22);
    return;
  }
  const y = 132;
  noStroke();
  textAlign(LEFT, CENTER);
  fill(COLORS.accent);
  textFont("DM Mono, Consolas, monospace");
  textSize(11);
  text(String(quiz.date || "ARCHIV").toUpperCase(), 24, y);
  textFont("Manrope, Segoe UI, sans-serif");
  textAlign(RIGHT, CENTER);
  fill(COLORS.ink);
  textStyle(BOLD);
  text(`${points} PUNKTE`, width - 24, y);
  textStyle(NORMAL);
  fill(COLORS.muted);
  textAlign(CENTER, CENTER);
  text(`${questionIndex + 1} / ${quiz.questions.length}   ·   ${rightCount} richtig   ·   ${wrongCount} falsch`, width / 2, y + 25);
}

function drawCard(quiz) {
  if (isPhoneQuizInProgress()) {
    drawPhoneCard(quiz);
    return;
  }
  const maxW = min(width - 36, 660);
  const maxH = min(height - 260, 395);
  const w = maxW;
  const h = max(205, maxH);
  const x = (width - w) / 2;
  const y = min(202, max(130, height - h - 30));
  cardBox = { x, y, w, h };

  const squash = abs(cos(flipAmount * PI));
  const displayW = max(22, w * squash);
  const displayX = width / 2 - displayW / 2;
  noStroke();
  fill(10, 18, 18, 80);
  rect(displayX + 1, y + 10, displayW, h, 20);
  fill(COLORS.card);
  stroke(COLORS.line);
  strokeWeight(1);
  rect(displayX, y, displayW, h, 20);
  noStroke();

  if (squash > 0.35) {
    const revealed = flipAmount >= 0.5;
    const item = quiz.questions[questionIndex];
    const side = revealed ? "ANTWORT" : "FRAGE";
    fill(revealed ? COLORS.accent : COLORS.coral);
    textAlign(LEFT, TOP);
    textFont("DM Mono, Consolas, monospace");
    textSize(10);
    text(side, x + 30, y + 28);

    fill(COLORS.muted);
    textAlign(RIGHT, TOP);
    text(`${String(questionIndex + 1).padStart(2, "0")} / ${String(quiz.questions.length).padStart(2, "0")}`, x + w - 30, y + 28);

    fill(COLORS.ink);
    textFont(fontFamily());
    textStyle(BOLD);
    textAlign(LEFT, TOP);
    const content = revealed ? item.answer : item.question;
    const maxTextWidth = w - 64;
    const availableHeight = h - (revealed ? 177 : 153);
    const contentSize = settings.fontSize;
    const lines = wrapText(content, maxTextWidth, contentSize, fontFamily());
    const lineHeight = contentSize * (settings.font === "dyslexic" ? 1.55 : 1.42);
    const totalHeight = lines.length * lineHeight;
    maxContentScroll = max(0, totalHeight - availableHeight);
    contentScroll = constrain(contentScroll, 0, maxContentScroll);
    let ty = y + 76 + max(0, (availableHeight - totalHeight) / 2) - contentScroll;
    cardTextBox = { x: x + 25, y: y + 68, w: w - 50, h: availableHeight };
    textSize(contentSize);
    textStyle(BOLD);
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.rect(cardTextBox.x, cardTextBox.y, cardTextBox.w, cardTextBox.h);
    drawingContext.clip();
    for (const line of lines) {
      text(line, x + 32, ty);
      ty += lineHeight;
    }
    drawingContext.restore();
    textStyle(NORMAL);

    if (!revealed) {
      fill(COLORS.muted);
      textAlign(CENTER, BOTTOM);
      textSize(11);
      text(maxContentScroll > 0 ? "Scrollen / wischen zum Weiterlesen · Leertaste deckt auf" : "Karte anklicken oder Leertaste drücken, um umzudrehen", width / 2, y + h - 24);
    } else {
      drawGradeButtons(x, y, w, h);
    }
  }
}

function drawPhoneCard(quiz) {
  const x = 12;
  const y = 58;
  const w = width - 24;
  const h = max(205, height - y - 22);
  cardBox = { x, y, w, h };

  const squash = abs(cos(flipAmount * PI));
  const displayW = max(22, w * squash);
  const displayX = width / 2 - displayW / 2;
  noStroke();
  fill(10, 18, 18, 80);
  rect(displayX + 1, y + 8, displayW, h, 18);
  fill(COLORS.card);
  stroke(COLORS.line);
  strokeWeight(1);
  rect(displayX, y, displayW, h, 18);
  noStroke();

  if (squash <= 0.35) return;

  const revealed = flipAmount >= 0.5;
  const item = quiz.questions[questionIndex];
  fill(revealed ? COLORS.accent : COLORS.coral);
  textAlign(LEFT, TOP);
  textFont("DM Mono, Consolas, monospace");
  textSize(10);
  text(revealed ? "ANTWORT" : "FRAGE", x + 20, y + 20);

  fill(COLORS.muted);
  textAlign(RIGHT, TOP);
  text(`${String(questionIndex + 1).padStart(2, "0")} / ${String(quiz.questions.length).padStart(2, "0")}`, x + w - 20, y + 20);

  const content = revealed ? item.answer : item.question;
  const maxTextWidth = w - 44;
  const availableHeight = h - (revealed ? 160 : 126);
  const contentSize = settings.fontSize;
  const lines = wrapText(content, maxTextWidth, contentSize, fontFamily());
  const lineHeight = contentSize * (settings.font === "dyslexic" ? 1.55 : 1.4);
  const totalHeight = lines.length * lineHeight;
  maxContentScroll = max(0, totalHeight - availableHeight);
  contentScroll = constrain(contentScroll, 0, maxContentScroll);
  let ty = y + 58 + max(0, (availableHeight - totalHeight) / 2) - contentScroll;
  cardTextBox = { x: x + 16, y: y + 52, w: w - 32, h: availableHeight };
  textFont(fontFamily());
  textSize(contentSize);
  textStyle(BOLD);
  textAlign(LEFT, TOP);
  drawingContext.save();
  drawingContext.beginPath();
  drawingContext.rect(cardTextBox.x, cardTextBox.y, cardTextBox.w, cardTextBox.h);
  drawingContext.clip();
  for (const line of lines) {
    text(line, x + 22, ty);
    ty += lineHeight;
  }
  drawingContext.restore();
  textStyle(NORMAL);

  if (!revealed) {
    fill(COLORS.muted);
    textAlign(CENTER, BOTTOM);
    textSize(9);
    text(maxContentScroll > 0 ? "Wische zum Weiterlesen · Tippe zum Aufdecken" : "Tippe auf die Karte zum Aufdecken", width / 2, y + h - 15);
  } else {
    drawGradeButtons(x, y, w, h);
  }
}

function drawGradeButtons(x, y, w, h) {
  const gap = 12;
  const bw = (w - 64 - gap) / 2;
  const bh = 44;
  const by = y + h - 68;
  buttons.right = { x: x + 32, y: by, w: bw, h: bh };
  buttons.wrong = { x: x + 32 + bw + gap, y: by, w: bw, h: bh };
  roundedButton(buttons.right, "✓   Richtig", COLORS.accent, "#17211a");
  roundedButton(buttons.wrong, "✕   Falsch", "#293532", COLORS.ink);
}

function roundedButton(box, label, bg, fg) {
  noStroke();
  fill(bg);
  rect(box.x, box.y, box.w, box.h, 9);
  fill(fg);
  textAlign(CENTER, CENTER);
  textStyle(BOLD);
  textSize(12);
  text(label, box.x + box.w / 2, box.y + box.h / 2);
  textStyle(NORMAL);
}

function drawProgress(quiz) {
  if (isPhoneQuizInProgress()) {
    const w = width - 36;
    const x = 18;
    const y = 42;
    noStroke();
    fill(55, 68, 63);
    rect(x, y, w, 2, 1);
    fill(COLORS.accent);
    rect(x, y, w * (questionIndex / quiz.questions.length), 2, 1);
    return;
  }
  const w = min(260, width - 72);
  const x = (width - w) / 2;
  const y = 177;
  noStroke();
  fill(55, 68, 63);
  rect(x, y, w, 3, 2);
  fill(COLORS.accent);
  rect(x, y, w * (questionIndex / quiz.questions.length), 3, 2);
}

function drawResults(quiz) {
  const w = min(width - 36, 600);
  const x = (width - w) / 2;
  const y = isPhoneQuizInProgress()
    ? max(12, (height - 290) / 2)
    : max(205, height / 2 - 145);
  noStroke();
  fill(COLORS.card);
  stroke(COLORS.line);
  rect(x, y, w, 290, 20);
  noStroke();
  fill(COLORS.accent);
  textAlign(CENTER, TOP);
  textFont("DM Mono, Consolas, monospace");
  textSize(10);
  text("RUN ABGESCHLOSSEN", width / 2, y + 28);
  fill(COLORS.ink);
  textFont("Manrope, Segoe UI, sans-serif");
  textStyle(BOLD);
  textSize(31);
  text(`${points} / ${quiz.questions.length} Punkte`, width / 2, y + 58);
  textStyle(NORMAL);
  fill(COLORS.muted);
  textSize(13);
  text(`${rightCount} richtig  ·  ${wrongCount} falsch`, width / 2, y + 113);
  buttons.restart = { x: width / 2 - 105, y: y + 174, w: 210, h: 46 };
  roundedButton(buttons.restart, "Nochmal spielen   ↻", COLORS.accent, "#17211a");
}

function drawEmptyState() {
  drawChooseState();
}

function drawChooseState() {
  fill(COLORS.ink);
  textAlign(CENTER, CENTER);
  textSize(18);
  text("Öffne oben die Quiz-Auswahl.", width / 2, height / 2);
  fill(COLORS.muted);
  textSize(12);
  text("Die Fragen werden erst nach der Quiz-Auswahl geladen.", width / 2, height / 2 + 30);
}

function drawLoadingState() {
  fill(COLORS.muted);
  textAlign(CENTER, CENTER);
  textSize(14);
  text(archive ? "Quiz wird geladen …" : "Archiv wird geladen …", width / 2, height / 2);
}

function wrapText(value, maxWidth, fontSize = 16, family = fontFamily()) {
  const words = String(value || "").split(/\s+/);
  const lines = [];
  let line = "";
  textFont(family);
  textStyle(BOLD);
  textSize(fontSize);
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (!line || textWidth(candidate) <= maxWidth) {
      if (textWidth(word) <= maxWidth) {
        line = candidate;
        continue;
      }
    } else {
      lines.push(line);
      line = "";
    }
    for (const character of word) {
      const fragment = line + character;
      if (line && textWidth(fragment) > maxWidth) {
        lines.push(line);
        line = character;
      } else {
        line = fragment;
      }
    }
  }
  if (line) lines.push(line);
  textStyle(NORMAL);
  return lines;
}

function bindCanvasInput(canvas) {
  let gesture = null;
  // Use the displayed CSS bounds, not backing pixels or p5's touch/mouse state.
  const canvasPoint = (event) => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * width / bounds.width,
      y: (event.clientY - bounds.top) * height / bounds.height
    };
  };
  const movedBeyondTap = (event) => Math.hypot(
    event.clientX - gesture.startX, event.clientY - gesture.startY
  ) > 8;
  const releaseGesture = (event) => {
    gesture = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (gesture || !event.isPrimary || event.button !== 0 || document.querySelector("#picker").open) return;
    const quiz = currentQuiz();
    if (!quiz || !quiz.questions.length || loadingQuiz) return;
    const point = canvasPoint(event);
    const inCardText = hit(cardTextBox, point.x, point.y);
    gesture = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY,
      lastY: point.y, moved: false,
      scrollable: !finished && maxContentScroll > 0 && (!started || inCardText)
    };
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const point = canvasPoint(event);
    gesture.moved ||= movedBeyondTap(event);
    if (gesture.moved && gesture.scrollable) {
      contentScroll = constrain(contentScroll + gesture.lastY - point.y, 0, maxContentScroll);
    }
    gesture.lastY = point.y;
    event.preventDefault();
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const tapped = !gesture.moved && !movedBeyondTap(event);
    const point = canvasPoint(event);
    releaseGesture(event);
    if (tapped) handleCanvasPress(point.x, point.y);
    event.preventDefault();
  });
  canvas.addEventListener("pointercancel", (event) => {
    if (gesture && event.pointerId === gesture.id) releaseGesture(event);
  });
  canvas.addEventListener("lostpointercapture", (event) => {
    if (gesture && event.pointerId === gesture.id) gesture = null;
  });
}

function handleCanvasPress(x, y) {
  if (document.querySelector("#picker").open || loadingQuiz || !currentQuiz()?.questions.length) return;
  if (finished) {
    if (hit(buttons.restart, x, y)) resetQuiz(true);
    return;
  }
  if (!started) {
    if (hit(buttons.begin, x, y)) resetQuiz(true);
    return;
  }
  if (!cardBox || x < cardBox.x || x > cardBox.x + cardBox.w || y < cardBox.y || y > cardBox.y + cardBox.h) return;
  if (flipped) {
    if (hit(buttons.right, x, y)) grade(true);
    else if (hit(buttons.wrong, x, y)) grade(false);
    else setFlipped(false);
  } else if (x >= cardBox.x && x <= cardBox.x + cardBox.w) {
    setFlipped(true);
  }
}

function keyPressed() {
  if (key === " " || keyCode === ENTER) {
    if (finished) resetQuiz(true);
    else if (!started) resetQuiz(true);
    else setFlipped(!flipped);
    return false;
  }
  if (key === "1" && flipped && !finished) grade(true);
  if (key === "2" && flipped && !finished) grade(false);
  return true;
}

function setFlipped(value) {
  flipped = value;
  contentScroll = 0;
}

function grade(correct) {
  if (correct) {
    points++;
    rightCount++;
  } else {
    wrongCount++;
  }
  contentScroll = 0;
  if (questionIndex + 1 >= currentQuiz().questions.length) {
    finished = true;
    syncQuizLayout();
    saveQuizResult(currentQuiz());
  } else {
    questionIndex++;
    flipped = false;
  }
}

function mouseWheel(event) {
  const inCardText = cardTextBox && mouseX >= cardTextBox.x && mouseX <= cardTextBox.x + cardTextBox.w && mouseY >= cardTextBox.y && mouseY <= cardTextBox.y + cardTextBox.h;
  if (inCardText && maxContentScroll > 0) {
    contentScroll = constrain(contentScroll + event.delta, 0, maxContentScroll);
    return false;
  }
  if (!started && maxContentScroll > 0) {
    contentScroll = constrain(contentScroll + event.delta, 0, maxContentScroll);
    return false;
  }
  return true;
}

function hit(box, x, y) {
  return box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
}

function lerpFlip() {
  flipAmount += (Number(flipped) - flipAmount) * 0.19;
  if (abs(Number(flipped) - flipAmount) < 0.005) flipAmount = Number(flipped);
}
