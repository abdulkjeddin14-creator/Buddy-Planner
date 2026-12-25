import { initArcade } from "/games.js";

const $ = (selector) => document.querySelector(selector);

function initGame() {
  const board = $("#game-board");
  const symbols = [["🌻", "sunflower"], ["🦋", "butterfly"], ["🍎", "apple"], ["🌙", "moon"]];
  let first = null;
  let locked = false;
  let pairs = 0;
  let moves = 0;
  let timer;

  function reset() {
    clearTimeout(timer);
    first = null;
    locked = false;
    pairs = 0;
    moves = 0;
    $("#game-score").textContent = "Pairs: 0 / 4 · Moves: 0";
    $("#game-status").textContent = "Pick two cards to find a pair.";
    const cards = [...symbols, ...symbols];
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    board.replaceChildren(...cards.map(([emoji, name], index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "❔";
      button.setAttribute("aria-label", `Card ${index + 1}, face down`);
      button.addEventListener("click", () => {
        if (locked || button === first?.button) return;
        button.textContent = emoji;
        button.setAttribute("aria-label", `Card ${index + 1}, ${name}`);
        if (!first) {
          first = { button, emoji, index };
          return;
        }
        moves++;
        if (first.emoji === emoji) {
          first.button.disabled = true;
          button.disabled = true;
          first = null;
          pairs++;
          $("#game-status").textContent = pairs === 4 ? "You found them all! Great job! 🎉" : "A match! Find another pair.";
        } else {
          locked = true;
          const previous = first;
          first = null;
          $("#game-status").textContent = "Not quite. Try another pair!";
          timer = setTimeout(() => {
            for (const [card, number] of [[previous.button, previous.index], [button, index]]) {
              card.textContent = "❔";
              card.setAttribute("aria-label", `Card ${number + 1}, face down`);
            }
            locked = false;
          }, 900);
        }
        $("#game-score").textContent = `Pairs: ${pairs} / 4 · Moves: ${moves}`;
      });
      return button;
    }));
  }
  $("#game-reset").addEventListener("click", reset);
  reset();
}

let surahs = [];
let editions = [];
let catalogRequest;
let request;
let audioKey = "";
let verseText = "";
let recognition = null;
let audioContext;

function stopRecitation() {
  const active = recognition;
  recognition = null;
  active?.abort();
  $("#quran-record").disabled = !verseText;
  $("#quran-stop").disabled = true;
}

export function leaveQuran() {
  closeReciterPicker();
  catalogRequest?.abort();
  catalogRequest = null;
  request?.abort();
  request = null;
  stopRecitation();
  $("#quran-audio").pause();
}

export function openQuran() {
  if (surahs.length && editions.length) loadVerse();
  else loadCatalog();
}

function populateVerses() {
  const verse = $("#quran-verse");
  const surah = surahs.find((item) => String(item.number) === $("#quran-surah").value);
  verse.replaceChildren(...Array.from({ length: surah.numberOfAyahs }, (_, i) =>
    new Option(`Verse ${i + 1}`, String(i + 1))));
}

function closeReciterPicker(restoreFocus = false) {
  $("#quran-reciter-panel").hidden = true;
  const toggle = $("#quran-reciter-toggle");
  toggle.setAttribute("aria-expanded", "false");
  if (restoreFocus) toggle.focus();
}

function syncReciterPicker() {
  const option = $("#quran-reciter").selectedOptions[0];
  $("#quran-reciter-value").textContent = option?.textContent ?? "Choose an audio edition";
}

function renderReciterPicker() {
  const select = $("#quran-reciter");
  const query = $("#quran-reciter-search").value.trim().toLocaleLowerCase();
  const list = $("#quran-reciter-list");
  let count = 0;
  const groups = [...select.querySelectorAll("optgroup")].map((source) => {
    const matches = [...source.querySelectorAll("option")].filter((option) => {
      const edition = editions.find((item) => item.identifier === option.value);
      return `${option.textContent} ${edition?.name ?? ""} ${source.label}`.toLocaleLowerCase().includes(query);
    });
    if (!matches.length) return null;
    count += matches.length;
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", source.label);
    const heading = document.createElement("span");
    heading.className = "reciter-group-title";
    heading.textContent = source.label;
    group.append(heading, ...matches.map((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "reciter-option";
      button.dataset.edition = option.value;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(option.value === select.value));
      button.tabIndex = -1;
      button.textContent = option.textContent;
      return button;
    }));
    return group;
  }).filter(Boolean);
  list.replaceChildren(...groups);
  $("#quran-reciter-count").textContent = count ? `${count} audio ${count === 1 ? "edition" : "editions"}` : "No matching audio editions.";
}

function initReciterPicker() {
  const picker = $("#quran-reciter-picker");
  const toggle = $("#quran-reciter-toggle");
  const panel = $("#quran-reciter-panel");
  const search = $("#quran-reciter-search");
  const list = $("#quran-reciter-list");
  toggle.addEventListener("click", () => {
    if (!panel.hidden) return closeReciterPicker();
    search.value = "";
    renderReciterPicker();
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    search.focus();
  });
  search.addEventListener("input", renderReciterPicker);
  search.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const options = list.querySelectorAll('[role="option"]');
    if (!options.length) return;
    event.preventDefault();
    options[event.key === "ArrowDown" ? 0 : options.length - 1].focus();
  });
  list.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = [...list.querySelectorAll('[role="option"]')];
    if (!options.length) return;
    event.preventDefault();
    const current = options.indexOf(document.activeElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
      : event.key === "ArrowDown" ? Math.min(current + 1, options.length - 1)
        : current < 0 ? options.length - 1 : Math.max(current - 1, 0);
    options[index].focus();
  });
  list.addEventListener("click", (event) => {
    const option = event.target.closest("button[data-edition]");
    if (!option || !list.contains(option)) return;
    const select = $("#quran-reciter");
    select.value = option.dataset.edition;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    closeReciterPicker(true);
  });
  picker.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      closeReciterPicker(true);
    }
  });
  picker.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !picker.contains(event.relatedTarget)) closeReciterPicker();
  });
  document.addEventListener("click", (event) => {
    if (!picker.contains(event.target)) closeReciterPicker();
  });
}

async function getQuranData(path, signal) {
  const response = await fetch(`https://api.alquran.cloud/v1/${path}`, { signal });
  if (!response.ok) throw new Error("Quran service unavailable");
  return (await response.json()).data;
}

async function loadCatalog() {
  catalogRequest?.abort();
  const controller = new AbortController();
  catalogRequest = controller;
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
  closeReciterPicker();
  for (const id of ["#quran-surah", "#quran-verse", "#quran-reciter", "#quran-reciter-toggle", "#quran-record"]) $(id).disabled = true;
  $("#quran-loading").textContent = "Loading surahs and audio editions…";
  $("#quran-retry").hidden = true;
  try {
    const [surahData, editionData] = await Promise.all([
      getQuranData("surah", controller.signal),
      getQuranData("edition?format=audio", controller.signal),
    ]);
    if (catalogRequest !== controller) return;
    if (!Array.isArray(surahData) || surahData.length !== 114 ||
        !surahData.every((s, i) => s.number === i + 1 && s.englishName && s.name && Number.isInteger(s.numberOfAyahs) && s.numberOfAyahs > 0) ||
        !Array.isArray(editionData) || !editionData.length ||
        !editionData.every((e) => e.identifier && e.englishName && e.language && e.format === "audio" && e.type) ||
        new Set(editionData.map((e) => e.identifier)).size !== editionData.length) {
      throw new Error("Incomplete Quran catalog");
    }
    surahs = surahData;
    editions = editionData;
    const surahSelect = $("#quran-surah");
    surahSelect.replaceChildren(...surahs.map((s) => new Option(`${s.number}. ${s.englishName} — ${s.name}`, String(s.number))));
    populateVerses();
    const editionSelect = $("#quran-reciter");
    const groups = [
      ["versebyverse", "Single-verse recordings"],
      ["surahbysurah", "Whole-surah recordings"],
      ["translation", "Other audio editions / translations"],
      ["other", "Other audio formats"],
    ];
    editionSelect.replaceChildren(...groups.map(([type, label]) => {
      const group = document.createElement("optgroup");
      group.label = label;
      const items = editions.filter((e) => type === "other"
        ? !["versebyverse", "surahbysurah", "translation"].includes(e.type) : e.type === type);
      items.sort((a, b) => a.englishName.localeCompare(b.englishName) || a.identifier.localeCompare(b.identifier));
      group.append(...items.map((e) => new Option(`${e.englishName} (${e.language}; ${e.identifier})`, e.identifier)));
      return group;
    }).filter((group) => group.children.length));
    if (editions.some((e) => e.identifier === "ar.alafasy")) editionSelect.value = "ar.alafasy";
    syncReciterPicker();
    for (const id of ["#quran-surah", "#quran-verse", "#quran-reciter", "#quran-reciter-toggle"]) $(id).disabled = false;
    loadVerse();
  } catch (error) {
    if (catalogRequest !== controller || (error.name === "AbortError" && !timedOut)) return;
    controller.abort();
    $("#quran-loading").textContent = "Could not load the complete Quran catalog. Check your internet and try again.";
    $("#quran-retry").hidden = false;
  } finally {
    clearTimeout(timeout);
    if (catalogRequest === controller) catalogRequest = null;
  }
}

async function loadVerse() {
  request?.abort();
  stopRecitation();
  verseText = "";
  $("#quran-record").disabled = true;
  $("#quran-text").textContent = "";
  $("#quran-heard").textContent = "";
  $("#quran-result").textContent = "";
  $("#quran-differences").textContent = "";
  $("#quran-status").textContent = "";
  const audio = $("#quran-audio");
  $("#quran-loading").textContent = "Loading verse and recitation…";
  $("#quran-retry").hidden = true;
  const controller = new AbortController();
  request = controller;
  const timeout = setTimeout(() => controller.abort(), 15000);
  const surah = $("#quran-surah").value;
  const verse = $("#quran-verse").value;
  const edition = editions.find((item) => item.identifier === $("#quran-reciter").value);
  const wholeSurah = edition?.type === "surahbysurah";
  const key = wholeSurah ? `${surah}:${edition.identifier}` : "";
  const keepAudio = Boolean(key && audioKey === key && audio.getAttribute("src"));
  if (!keepAudio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    audioKey = "";
  }
  $("#quran-audio-mode").textContent = wholeSurah
    ? "This recording plays the whole surah, not just the selected verse. Practice uses the selected verse."
    : edition?.type === "translation" || edition?.language !== "ar"
      ? "This audio edition may contain a translation. Practice compares the displayed Arabic verse."
      : "This recording plays the selected verse.";
  audio.setAttribute("aria-label", wholeSurah ? "Full surah audio" : "Selected verse audio");
  const supported = edition && ["surahbysurah", "versebyverse", "translation"].includes(edition.type);
  const identifier = encodeURIComponent(edition?.identifier ?? "");
  const recording = !supported ? Promise.resolve(null) : keepAudio
    ? Promise.resolve({ audio: audio.getAttribute("src") })
    : getQuranData(wholeSurah ? `surah/${surah}/${identifier}` : `ayah/${surah}:${verse}/${identifier}`, controller.signal);
  const [ayahResult, audioResult] = await Promise.allSettled([
    getQuranData(`ayah/${surah}:${verse}/quran-uthmani`, controller.signal),
    recording,
  ]);
  clearTimeout(timeout);
  if (request !== controller) return;
  const text = ayahResult.status === "fulfilled" ? ayahResult.value?.text : null;
  const audioUrl = audioResult.status === "fulfilled" ? audioResult.value?.audio : null;
  if (text) {
    verseText = text;
    $("#quran-text").textContent = verseText;
    $("#quran-record").disabled = false;
  }
  if (audioUrl) {
    if (!keepAudio) audio.src = audioUrl;
    audioKey = key;
  }
  if (text && audioUrl) {
    $("#quran-loading").textContent = "Ready to listen.";
  } else {
    $("#quran-loading").textContent = !text && !audioUrl
      ? "Could not load this verse or recording. Check your internet and retry."
      : !text ? "Could not load the verse text. The audio may still be played; retry for practice."
        : !supported ? "This audio format is not supported. Choose another edition; verse practice is available."
          : "Could not load this recording. Retry or choose another edition; verse practice is available.";
    $("#quran-retry").hidden = false;
  }
}

// Ignore Arabic vowel marks and common letter variants, not pronunciation.
export function words(text) {
  return text.normalize("NFKC").replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640\ufeff]/g, "")
    .replace(/[إأآٱ]/g, "ا").replace(/ى/g, "ي")
    .split(/[^\u0621-\u063a\u0641-\u064a\u066e-\u06d3]+/).filter(Boolean);
}

export function compareWords(expected, heard) {
  const a = words(expected);
  const b = words(heard);
  if (!a.length || !b.length) return null;
  return a.length === b.length && a.every((word, i) => word === b[i]);
}

function differentWords(expected, heard) {
  const a = words(expected);
  const b = words(heard).slice(0, 250);
  const lengths = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? 1 + lengths[i + 1][j + 1] : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const missing = [];
  const extra = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (j === b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1])) missing.push(a[i++]);
    else extra.push(b[j++]);
  }
  return { missing, extra };
}

async function playSound() {
  const choice = $("#quran-sound").value;
  if (choice === "off") return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) throw new Error("Sound is not supported in this browser.");
  audioContext ||= new AudioContext();
  if (audioContext.state === "suspended") await audioContext.resume();
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = choice === "pop" ? "sine" : "triangle";
  oscillator.frequency.value = { chime: 660, bell: 880, pop: 350 }[choice];
  const start = audioContext.currentTime;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.start(start);
  oscillator.stop(start + 0.36);
}

function soundWithMessage() {
  playSound().catch(() => {
    $("#quran-status").textContent = "The selected sound could not play. Check your browser's sound settings.";
  });
}

function startRecitation() {
  if (!verseText || recognition) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    $("#quran-status").textContent = "Speech recognition is unavailable in this browser. Try Google Chrome.";
    return;
  }
  // Unlock audio while the start button is a user gesture, without playing a sound.
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (AudioContext && $("#quran-sound").value !== "off") {
    audioContext ||= new AudioContext();
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {
      $("#quran-status").textContent = "Sound is unavailable; word comparison can still be used.";
    });
  }
  $("#quran-audio").pause();
  $("#quran-heard").textContent = "";
  $("#quran-result").textContent = "";
  $("#quran-differences").textContent = "";
  const session = new Recognition();
  recognition = session;
  session.lang = "ar-SA";
  session.interimResults = true;
  session.continuous = true;
  let transcript = "";
  let failed = false;
  $("#quran-record").disabled = true;
  $("#quran-stop").disabled = false;
  $("#quran-status").textContent = "Listening… recite the selected verse, then press Finish.";
  session.onresult = (event) => {
    if (recognition !== session) return;
    transcript = Array.from(event.results, (result) => result[0].transcript).join(" ").trim();
    $("#quran-heard").textContent = `Heard: ${transcript}`;
  };
  session.onerror = (event) => {
    if (recognition !== session) return;
    failed = true;
    $("#quran-status").textContent = ({
      "not-allowed": "Microphone access is blocked. Allow it in your browser and system settings, then try again.",
      "service-not-allowed": "The browser's speech service is not allowed. Check browser settings.",
      "audio-capture": "No microphone was found. Connect one and try again.",
      "network": "The speech service is unavailable. Check your internet connection.",
      "no-speech": "No speech was heard. Check your microphone and try again.",
    })[event.error] || `Speech recognition stopped (${event.error}). Try again.`;
  };
  session.onend = () => {
    if (recognition !== session) return;
    recognition = null;
    $("#quran-record").disabled = !verseText;
    $("#quran-stop").disabled = true;
    if (failed) return;
    const match = compareWords(verseText, transcript);
    if (match === null) {
      $("#quran-status").textContent = "No Arabic words were recognized. Check your microphone and try again.";
      return;
    }
    $("#quran-status").textContent = "Finished listening.";
    $("#quran-result").textContent = match
      ? "The recognized words look similar to the verse. This does not check pronunciation or tajweed."
      : "Some recognized words look different. Listen again and compare the verse with what was heard; the browser may have misheard you.";
    if (!match) {
      const { missing, extra } = differentWords(verseText, transcript);
      $("#quran-differences").textContent = `Possible differences (vowel marks removed): verse: ${missing.join("، ") || "—"}; heard: ${extra.join("، ") || "—"}.`;
      soundWithMessage();
    }
  };
  try {
    session.start();
  } catch (error) {
    recognition = null;
    $("#quran-record").disabled = false;
    $("#quran-stop").disabled = true;
    $("#quran-status").textContent = `Could not start speech recognition: ${error.message}`;
  }
}

export function initActivities() {
  initGame();
  initArcade();
  initReciterPicker();
  $("#quran-surah").addEventListener("change", () => { populateVerses(); loadVerse(); });
  $("#quran-verse").addEventListener("change", loadVerse);
  $("#quran-reciter").addEventListener("change", () => { syncReciterPicker(); loadVerse(); });
  $("#quran-retry").addEventListener("click", openQuran);
  $("#quran-record").addEventListener("click", startRecitation);
  $("#quran-stop").addEventListener("click", () => {
    if (!recognition) return;
    $("#quran-stop").disabled = true;
    $("#quran-status").textContent = "Finishing…";
    recognition.stop();
  });
  $("#sound-preview").addEventListener("click", soundWithMessage);
  $("#quran-audio").addEventListener("error", () => {
    if ($("#quran-audio").getAttribute("src")) {
      audioKey = "";
      $("#quran-loading").textContent = "The recitation could not play. Check your internet or try another reciter.";
      $("#quran-retry").hidden = false;
    }
  });
}
