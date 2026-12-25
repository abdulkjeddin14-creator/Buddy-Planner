import { parseCommand, isoDate, WAKE } from "/parser.js";
import { styleFor, greeting, cheer, countdown, confetti } from "/fun.js";
import { initActivities, openQuran, leaveQuran } from "/activities.js";
import { openGames, leaveGames } from "/games.js";
import { renderLearningMarkdown } from "/learning-markdown.js";

const $ = (selector) => document.querySelector(selector);
let events = [];
let calendar;
let pending = "";
let editingId = null;
let useCopilot = false;
let learningHistory = [];
let learningRequest = null;

async function api(path, method = "GET", body, signal) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: method === "GET" ? {} : { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    signal,
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== "login") showAuth();
    throw new Error(data.error);
  }
  return data;
}

function showAuth() {
  stopListening();
  leaveQuran();
  leaveGames();
  useCopilot = false;
  clearLearning();
  shownPage = null;
  $("#app").hidden = true;
  $("#auth").hidden = false;
  delete document.body.dataset.bg;
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  events = [];
  pending = "";
  $("#added").replaceChildren();
  $("#status").textContent = "";
}

async function showApp() {
  const me = await api("me");
  $("#auth").hidden = true;
  $("#app").hidden = false;
  $("#who").textContent = me.username;
  $("#greeting").textContent = greeting(me.username);
  $("#cheer").textContent = cheer();
  showMailState(me);
  useCopilot = me.copilot;
  $("#learn-submit").disabled = !useCopilot;
  $("#learn-availability").textContent = useCopilot
    ? "Copilot is available. You may need to sign in to Copilot if a request fails."
    : "Copilot isn't installed. Install and sign in to the Copilot CLI, then reload this page to use the learning helper.";
  $("#copilot-hint").textContent = me.copilot
    ? "✨ Copilot is reading your words. They are sent to GitHub."
    : "Copilot isn't installed, so the basic planner is in use.";
  if (!calendar) createCalendar();
  showPage();
  await refresh();
  resumeHandsFree();
}

const currentPage = () => ["calendar", "learn", "games", "quran"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "talk";
let shownPage = null;

// Each account keeps its own background for each page.
const backgroundKey = () => `buddy-background:${$("#who").textContent}:${currentPage()}`;

function showBackground() {
  const chosen = localStorage.getItem(backgroundKey()) ?? "aurora";
  document.body.dataset.bg = chosen;
  for (const button of document.querySelectorAll("#backgrounds button")) {
    button.setAttribute("aria-pressed", String(button.dataset.bg === chosen));
  }
}

$("#backgrounds").addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  localStorage.setItem(backgroundKey(), button.dataset.bg);
  showBackground();
});

function showPage() {
  if ($("#app").hidden) return;
  const page = currentPage();
  if (page === "quran" && shownPage !== page) openQuran();
  if (page === "games" && shownPage !== page) openGames($("#who").textContent);
  if (shownPage && shownPage !== page) {
    if (shownPage === "talk") stopListening();
    if (shownPage === "quran") leaveQuran();
    if (shownPage === "games") leaveGames();
    if (page === "talk") resumeHandsFree();
  }
  shownPage = page;
  showBackground();
  for (const name of ["talk", "calendar", "learn", "games", "quran"]) $(`#page-${name}`).hidden = name !== page;
  for (const link of document.querySelectorAll("nav a")) {
    link.toggleAttribute("aria-current", link.hash === `#${page}`);
  }
  // The calendar can only measure itself while its page is visible.
  if (page === "calendar") {
    calendar.render();
    calendar.updateSize();
  }
}

window.addEventListener("hashchange", showPage);

function clearLearning() {
  learningRequest?.abort();
  learningRequest = null;
  learningHistory = [];
  $("#learn-form").reset();
  $("#learn-conversation").replaceChildren();
  $("#learn-status").textContent = "";
  $("#learn-submit").disabled = !useCopilot;
  $("#learn-clear").disabled = false;
}

$("#learn-clear").addEventListener("click", clearLearning);
$("#learn-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const field = $("#learn-question");
  const question = field.value.trim();
  if (!question || learningRequest || !useCopilot) return;
  const controller = new AbortController();
  learningRequest = controller;
  $("#learn-submit").disabled = true;
  $("#learn-clear").disabled = true;
  $("#learn-status").textContent = "Asking Buddy…";
  try {
    const result = await api("study", "POST", { question, history: learningHistory.slice(-4) }, controller.signal);
    if (learningRequest !== controller) return;
    const exchange = { question, answer: result.answer };
    const item = document.createElement("section");
    item.className = "learn-exchange";
    const you = document.createElement("strong");
    you.textContent = "You";
    const paragraph = document.createElement("p");
    paragraph.textContent = question;
    const buddy = document.createElement("strong");
    buddy.textContent = "Buddy";
    const answer = document.createElement("div");
    answer.className = "learn-answer";
    answer.append(renderLearningMarkdown(result.answer));
    item.append(you, paragraph, buddy, answer);
    $("#learn-conversation").append(item);
    learningHistory.push(exchange);
    if (field.value.trim() === question) field.value = "";
    $("#learn-status").textContent = "You can ask a follow-up question.";
  } catch (error) {
    if (learningRequest === controller) $("#learn-status").textContent = `Couldn't get an answer: ${error.message}`;
  } finally {
    if (learningRequest === controller) {
      learningRequest = null;
      $("#learn-submit").disabled = !useCopilot;
      $("#learn-clear").disabled = false;
    }
  }
});

function showUpcoming() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const until = new Date(today.getTime() + 60 * 86400000);
  const next = events
    .flatMap((e) => occurrences(e, today, until))
    .map((o) => ({ ...o, start: o.allDay ? atTime(o.start) : o.start }))
    .filter((o) => (o.allDay ? o.start >= today : o.end > now))
    .sort((a, b) => a.start - b.start)
    .slice(0, 5);
  $("#upcoming").replaceChildren(...next.map((o) => {
    const item = document.createElement("li");
    item.style.borderColor = o.color;
    const when = o.start.toLocaleString(undefined, {
      weekday: "short", month: "short", day: "numeric", ...(o.allDay ? {} : { hour: "numeric", minute: "2-digit" }),
    });
    for (const [tag, text] of [["strong", o.title], ["span", when], ["em", countdown(o.start, o.allDay, now)]]) {
      const part = document.createElement(tag);
      part.textContent = text;
      item.append(part);
    }
    return item;
  }));
  if (!next.length) $("#upcoming").textContent = "Nothing yet. Tap an idea above or press Speak! 🎈";
}

function showMailState(me) {
  const warning = $("#mail-warning");
  warning.hidden = !me.mail_error && Boolean(me.email);
  warning.textContent = me.mail_error
    ? `The last reminder email failed: ${me.mail_error}`
    : "Reminders are off until you add your email under “Email reminders”.";
}

async function refresh() {
  events = await api("events");
  calendar.refetchEvents();
  showUpcoming();
}

// ---------- calendar ----------

const atTime = (date, time) => new Date(`${date}T${time || "00:00"}`);

function occurrences(event, from, to) {
  const step = { daily: 1, weekly: 7 }[event.repeat];
  const day = atTime(event.date);
  const found = [];
  if (step) {
    const skipped = Math.max(0, Math.floor((from - day) / 86400000 / step) - 1);
    day.setDate(day.getDate() + skipped * step);
  }
  do {
    if (day < to) {
      const start = atTime(isoDate(day), event.time);
      found.push({
        id: String(event.id),
        title: `${styleFor(event.title).emoji} ${event.title}`,
        color: styleFor(event.title).color,
        start: event.time ? start : isoDate(day),
        end: event.time ? new Date(start.getTime() + event.duration * 60000) : undefined,
        allDay: !event.time,
      });
    }
    day.setDate(day.getDate() + (step || 0));
  } while (step && day < to);
  return found;
}

function createCalendar() {
  calendar = new FullCalendar.Calendar($("#calendar"), {
    initialView: "dayGridMonth",
    headerToolbar: { left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay" },
    buttonText: { today: "Today", month: "Month", week: "Week", day: "Day" },
    nowIndicator: true,
    height: "auto",
    dayMaxEvents: 4,
    scrollTime: "07:00:00",
    events: (info, done) => done(events.flatMap((e) => occurrences(e, info.start, info.end))),
    dateClick: (info) => openEvent({
      title: "",
      date: info.dateStr.slice(0, 10),
      time: info.allDay ? null : info.dateStr.slice(11, 16),
      duration: 60,
      repeat: "none",
      remind_minutes: 2880,
    }),
    eventClick: (info) => openEvent(events.find((e) => String(e.id) === info.event.id)),
  });
}

// ---------- event editor ----------

function openEvent(event) {
  const form = $("#event-form");
  editingId = event.id ?? null;
  $("#event-heading").textContent = editingId ? "Edit event" : "New event";
  $("#event-delete").hidden = !editingId;
  $("#event-error").textContent = "";
  for (const name of ["title", "date", "time", "duration", "repeat"]) form.elements[name].value = event[name] ?? "";
  const remind = form.elements.remind_minutes;
  const value = event.remind_minutes == null ? "" : String(event.remind_minutes);
  if (![...remind.options].some((o) => o.value === value)) remind.add(new Option(`${value} minutes before`, value));
  remind.value = value;
  $("#event-dialog").showModal();
}

$("#event-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  data.time = data.time || null;
  data.duration = Number(data.duration);
  data.remind_minutes = data.remind_minutes === "" ? null : Number(data.remind_minutes);
  try {
    await api(editingId ? `events/${editingId}` : "events", editingId ? "PUT" : "POST", data);
    $("#event-dialog").close();
    $("#added").replaceChildren();
    await refresh();
  } catch (error) {
    $("#event-error").textContent = error.message;
  }
});

$("#event-delete").addEventListener("click", async () => {
  const repeating = events.find((e) => e.id === editingId)?.repeat !== "none";
  if (!confirm(repeating ? "Delete every repeat of this event?" : "Delete this event?")) return;
  try {
    await api(`events/${editingId}`, "DELETE");
    $("#event-dialog").close();
    $("#added").replaceChildren();
    await refresh();
  } catch (error) {
    $("#event-error").textContent = error.message;
  }
});

document.querySelectorAll("[data-close]").forEach((button) =>
  button.addEventListener("click", () => button.closest("dialog").close()));

// ---------- talking to the planner ----------

function say(message) {
  $("#status").textContent = message;
  if ($("#speak-back").checked && window.speechSynthesis) {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(message));
    // Stop listening while talking, or the planner hears itself.
    recognition?.abort();
  }
}

function describe(event) {
  const day = atTime(event.date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const time = event.time
    ? ` at ${atTime(event.date, event.time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : ", all day";
  const repeat = { daily: ", every day from", weekly: ", every week from", none: " on" }[event.repeat];
  return `${event.title}${repeat} ${day}${time}`;
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(",")[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// A follow-up answer only counts for a minute, so later chatter isn't taken as an answer.
let pendingTimer;
function setPending(text) {
  clearTimeout(pendingTimer);
  pending = text;
  if (text) pendingTimer = setTimeout(() => (pending = ""), 60000);
}

// The built-in rules, used when Copilot isn't installed or can't answer.
function understandLocally(text) {
  let result = parseCommand(pending ? `${text} ${pending}` : text);
  if (pending && result.intent !== "add") result = parseCommand(text);
  if (result.intent === "add") return { events: result.events, question: "" };
  if (result.intent === "delete") {
    return { events: [], question: "To delete something, click it on the calendar and choose Delete." };
  }
  return { events: [], question: "What day is that? Say or type the day, for example Monday at 5pm.", keep: text };
}

async function understand(text) {
  if (!useCopilot) return understandLocally(text);
  $("#status").textContent = "✨ Copilot is thinking…";
  try {
    const answer = await api("understand", "POST", { text, context: pending });
    const keep = answer.events.length ? "" : `${pending} ${text}`.trim();
    const question = answer.question || (answer.events.length ? "" : "I didn't catch an event. Try again.");
    return { events: answer.events, question, keep };
  } catch (error) {
    return { ...understandLocally(text), notice: `${error.message} I used the basic planner instead. ` };
  }
}

async function handleCommand(text) {
  if (!text.trim()) return;
  $("#added").replaceChildren();
  $("#heard").textContent = `I heard: “${text}”`;
  try {
    const result = await understand(text);
    if ($("#app").hidden) return;
    setPending(result.keep ?? "");
    const notice = result.notice ?? "";
    if (!result.events.length) return say(notice + result.question);
    for (const event of result.events) {
      const { id } = await api("events", "POST", event);
      addChip({ ...event, id });
    }
    await refresh();
    calendar.gotoDate(result.events[0].date);
    confetti();
    say(`${notice}Added ${result.events.map(describe).join("; and ")}. ${result.question}`.trim());
  } catch (error) {
    say(error.message);
  }
}

function addChip(event) {
  const row = document.createElement("div");
  row.className = "chip";
  const label = document.createElement("span");
  label.textContent = `${styleFor(event.title).emoji} ${describe(event)}`;
  const edit = document.createElement("button");
  edit.type = "button";
  edit.textContent = "Edit";
  edit.onclick = () => openEvent(events.find((e) => e.id === event.id) ?? event);
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "Undo";
  undo.onclick = async () => {
    try {
      await api(`events/${event.id}`, "DELETE");
      row.remove();
      await refresh();
      $("#status").textContent = "Removed.";
    } catch (error) {
      $("#status").textContent = error.message;
    }
  };
  row.append(label, edit, undo);
  $("#added").append(row);
}

$("#command-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#command");
  const text = input.value;
  if (recognition && !$("#wake").checked) stopListening();
  handleCommand(text);
  input.value = "";
});

// Tapping an idea fills the box, so it can be changed before adding.
$("#ideas").addEventListener("click", (e) => {
  const idea = e.target.closest("button");
  if (!idea) return;
  $("#command").value = idea.textContent.replace(/^\S+\s/, "");
  $("#command").focus();
});

// ---------- voice ----------

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let armedUntil = 0;
let attempt = 0;
let pauseTimer;
let quietTimer;

// Saying one of these ends the sentence without pressing Done.
const DONE = /[\s,.]*\b(?:that['’]?s (?:it|all)|i['’]?m done|done buddy|save it)[\s.!]*$/i;
const UNFINISHED = /\b(?:on|at|from|to|for|and|the|a|an|my|next|this|have|um|uh)$/i;

const NO_MIC = "No microphone found. Connect AirPods, a headset or a USB mic, select it in System Settings → Sound → Input, then try again.";

async function microphoneProblem() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const [track] = stream.getAudioTracks();
    stream.getTracks().forEach((t) => t.stop());
    // Virtual devices such as Zoom's look like microphones but only carry silence here.
    return /zoomaudio|blackhole|soundflower|virtual/i.test(track.label) ? NO_MIC : "";
  } catch (error) {
    if (error.name === "NotFoundError") return NO_MIC;
    if (error.name === "NotAllowedError") {
      return "Microphone access is blocked. Allow it from the address bar and in System Settings → Privacy & Security → Microphone.";
    }
    return `Couldn't open the microphone: ${error.message}`;
  }
}

function stopListening() {
  attempt++;
  clearTimeout(pauseTimer);
  clearTimeout(quietTimer);
  armedUntil = 0;
  const active = recognition;
  recognition = null;
  active?.abort();
  $("#wake").checked = false;
  setMic(false);
}

// Goes back to waiting for "Hey Buddy", once the reply has been read out.
function resumeHandsFree() {
  if ($("#app").hidden || currentPage() !== "talk" || localStorage.getItem("buddy-hands-free") !== "on") return;
  const current = attempt;
  const since = Date.now();
  const wait = () => {
    if (current !== attempt) return;
    const talking = window.speechSynthesis?.speaking || window.speechSynthesis?.pending;
    if (talking && Date.now() - since < 15000) return setTimeout(wait, 300);
    listen(true, true);
  };
  setTimeout(wait, 300);
}

function setMic(on) {
  $("#mic").setAttribute("aria-pressed", String(on));
  $("#mic").textContent = on ? "⏹ Done" : "🎤 Speak";
}

// keepStatus leaves the last reply on screen when hands-free restarts by itself.
async function listen(handsFree, keepStatus = false) {
  stopListening();
  if (!Recognition) return say("This browser can't do voice input. Open the planner in Google Chrome.");
  const current = attempt;
  const problem = await microphoneProblem();
  if (current !== attempt) return;
  if (problem) {
    $("#wake").checked = false;
    return say(problem);
  }
  if (!keepStatus) speechSynthesis?.cancel();
  const session = new Recognition();
  recognition = session;
  session.lang = navigator.language?.startsWith("en") ? navigator.language : "en-US";
  session.continuous = true;
  session.interimResults = true;
  $("#wake").checked = handsFree;
  setMic(!handsFree);
  const hint = () => ($("#pause").value === "done"
    ? "Listening… take your time. Press Done or say “that's it”."
    : "Listening… pause when you're done.");
  if (!keepStatus) $("#status").textContent = handsFree ? "Waiting for “Hey Buddy”…" : hint();
  const addressed = (text) => WAKE.test(text) || Date.now() < armedUntil || Boolean(pending);
  const waitFor = (text) => {
    if (DONE.test(text)) return 1200;
    if (handsFree && !addressed(text)) return 3000;
    // Only the wake word so far: answer "Yes?" without a long wait.
    if (handsFree && !text.replace(WAKE, "").trim()) return 4000;
    const choice = $("#pause").value;
    // Even in "Done" mode, a long silence adds what was heard so it isn't left hanging.
    if (choice === "done") return handsFree ? 10000 : 30000;
    return Number(choice) * 1000 + (UNFINISHED.test(text) ? 4000 : 0);
  };

  // Words are collected across pauses (and recognizer restarts) until you stop talking.
  let carried = "";
  let consumed = 0;
  let results = [];
  const heard = () => [carried, ...results.slice(consumed).map((r) => r[0].transcript.trim())].filter(Boolean).join(" ");

  const flush = () => {
    clearTimeout(pauseTimer);
    const text = heard().replace(DONE, "").trim();
    carried = "";
    consumed = results.length;
    if (!handsFree) {
      stopListening();
      $("#command").value = "";
      if (!text) {
        $("#status").textContent = "I didn't catch an event. Press Speak and try again.";
        return resumeHandsFree();
      }
      return handleCommand(text).finally(resumeHandsFree);
    }
    setMic(false);
    if (!text) return;
    const wake = text.match(WAKE);
    const armed = Date.now() < armedUntil;
    if (!wake && !armed && !pending) return;
    const command = wake ? text.slice(wake.index + wake[0].length) : text;
    armedUntil = command ? 0 : Date.now() + 15000;
    $("#command").value = "";
    if (command) handleCommand(command);
    else say("Yes?");
  };
  // The big button: finishes a sentence, or starts one while only waiting for "Hey Buddy".
  session.finish = () => {
    if (handsFree) return heard() && addressed(heard()) ? flush() : listen(false);
    if (heard()) return flush();
    stopListening();
    $("#status").textContent = "";
    resumeHandsFree();
  };

  session.onresult = (e) => {
    // Ignore the planner's own voice.
    if (window.speechSynthesis?.speaking) {
      consumed = e.results.length;
      return;
    }
    clearTimeout(quietTimer);
    clearTimeout(pauseTimer);
    results = [...e.results];
    const text = heard();
    // Once someone starts answering "Yes?", don't let the time limit expire mid-sentence.
    if (Date.now() < armedUntil) armedUntil = Infinity;
    if (!handsFree || addressed(text)) {
      $("#command").value = text;
      $("#status").textContent = hint();
      setMic(true);
    }
    pauseTimer = setTimeout(flush, waitFor(text));
  };
  session.onerror = (e) => {
    if (recognition !== session || e.error === "no-speech" || e.error === "aborted") return;
    stopListening();
    $("#status").textContent = {
      "not-allowed": "Microphone access is blocked. Allow it from the address bar, then try again.",
      "audio-capture": NO_MIC,
      network: "Chrome couldn't reach its speech service. Check your internet and use Google Chrome.",
    }[e.error] ?? `Voice input stopped (${e.error}).`;
  };
  session.onend = () => {
    if (recognition !== session) return;
    // Chrome ends recognition by itself now and then; keep what was heard and carry on.
    carried = heard();
    results = [];
    consumed = 0;
    const since = Date.now();
    const restart = () => {
      if (recognition !== session) return;
      const talking = window.speechSynthesis?.speaking || window.speechSynthesis?.pending;
      if (talking && Date.now() - since < 15000) return setTimeout(restart, 300);
      session.start();
    };
    // Restart quickly so words aren't lost in the gap.
    setTimeout(restart, 50);
  };
  session.start();
  if (!handsFree) {
    quietTimer = setTimeout(() => {
      stopListening();
      $("#status").textContent = "I didn't hear anything. Check the input level in System Settings → Sound → Input.";
      resumeHandsFree();
    }, 15000);
  }
}

$("#mic").addEventListener("click", () => (recognition ? recognition.finish() : listen(false)));
$("#wake").addEventListener("change", (e) => {
  localStorage.setItem("buddy-hands-free", e.target.checked ? "on" : "off");
  if (e.target.checked) return listen(true);
  stopListening();
  $("#status").textContent = "";
});

$("#pause").value = localStorage.getItem("buddy-pause") ?? "done";
$("#pause").addEventListener("change", (e) => localStorage.setItem("buddy-pause", e.target.value));

// ---------- pictures ----------

function eventsFromText(text) {
  const found = [];
  let heading = "";
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const result = parseCommand(line);
    if (result.intent !== "add") {
      heading = line;
      continue;
    }
    for (const event of result.events) {
      // Flyers often put the title on its own line above the date.
      if (event.title === "Event" && heading) event.title = heading.slice(0, 200);
      found.push(event);
    }
  }
  return found.slice(0, 50);
}

let found = [];

function showFound(events, text) {
  found = events;
  $("#ocr-text").textContent = text || "(no text found)";
  $("#picture-error").textContent = found.length ? "" : "No dates were found. Try a sharper picture, or add the event yourself.";
  $("#found").replaceChildren(...found.map((event) => {
    const row = document.createElement("div");
    row.className = "found-row";
    for (const [name, type] of [["use", "checkbox"], ["title", "text"], ["date", "date"], ["time", "time"]]) {
      const input = document.createElement("input");
      input.type = type;
      input.name = name;
      input.setAttribute("aria-label", name);
      if (name === "use") input.checked = true;
      else input.value = event[name] ?? "";
      row.append(input);
    }
    return row;
  }));
  $("#picture-dialog").showModal();
}

$("#picture").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  $("#status").textContent = "Reading the picture… this can take a little while.";
  if (useCopilot && file.size <= 10_000_000) {
    try {
      const answer = await api("understand", "POST", { image: await toBase64(file), mime: file.type });
      $("#status").textContent = answer.question;
      return showFound(answer.events, "(read by Copilot)");
    } catch {
      $("#status").textContent = "Copilot couldn't read it, so reading it on this computer…";
    }
  }
  let worker;
  try {
    worker = await Tesseract.createWorker("eng", 1, {
      workerPath: "/vendor/tesseract/worker.min.js",
      corePath: "/vendor/tesseract/core",
      langPath: "/vendor/tesseract/lang",
      workerBlobURL: false,
    });
    const { data } = await worker.recognize(file);
    $("#status").textContent = "";
    showFound(eventsFromText(data.text), data.text);
  } catch (error) {
    $("#status").textContent = `Couldn't read that picture: ${error.message ?? error}`;
  } finally {
    await worker?.terminate();
  }
});

$("#picture-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const rows = [...document.querySelectorAll(".found-row")];
  try {
    for (const [i, row] of rows.entries()) {
      const [use, title, date, time] = row.querySelectorAll("input");
      if (!use.checked || use.disabled) continue;
      await api("events", "POST", { ...found[i], title: title.value, date: date.value, time: time.value || null });
      use.disabled = true; // already saved: a retry after an error must not add it twice
    }
    $("#picture-dialog").close();
    await refresh();
  } catch (error) {
    $("#picture-error").textContent = error.message;
    await refresh();
  }
});

// ---------- account ----------

$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const action = e.submitter?.value ?? "login";
  $("#auth-error").textContent = "";
  try {
    await api(action, "POST", { username: $("#username").value, password: $("#password").value,
      ...(action === "register" ? { invitation: $("#invitation").value } : {}) });
    $("#password").value = "";
    $("#invitation").value = "";
    await showApp();
  } catch (error) {
    $("#auth-error").textContent = error.message;
  }
});

$("#logout").addEventListener("click", async () => {
  await api("logout", "POST");
  showAuth();
});

$("#settings-button").addEventListener("click", async () => {
  const me = await api("me");
  $("#settings-form").elements.email.value = me.email;
  $("#settings-status").textContent = "";
  $("#settings-dialog").showModal();
});

async function saveSettings() {
  await api("settings", "PUT", { email: $("#settings-form").elements.email.value });
  showMailState(await api("me"));
}

$("#settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await saveSettings();
    $("#settings-dialog").close();
  } catch (error) {
    $("#settings-status").textContent = error.message;
  }
});

$("#test-email").addEventListener("click", async () => {
  const status = $("#settings-status");
  status.textContent = "Sending…";
  try {
    await saveSettings();
    await api("test-email", "POST");
    status.textContent = "Sent. Check your inbox and spam folder.";
  } catch (error) {
    status.textContent = error.message;
  }
});

// Picks up changes made in other tabs and failed reminder emails.
setInterval(async () => {
  if ($("#app").hidden || document.querySelector("dialog[open]")) return;
  try {
    showMailState(await api("me"));
    await refresh();
  } catch {
    // The server may be stopped; try again on the next tick.
  }
}, 30000);

initActivities();
showApp().catch(showAuth);
