// Turns a spoken or typed sentence into events, entirely in the browser.
import * as chronoModule from "/vendor/chrono.js";

const chrono = chronoModule.parse ? chronoModule : chronoModule.default;
const DAYS = "sunday|monday|tuesday|wednesday|thursday|friday|saturday";
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const UNITS = { minute: 1, hour: 60, day: 1440, week: 10080 };
const AMOUNT = `(\\d+(?:\\.\\d+)?|half an|${Object.keys(NUMBERS).join("|")})`;

const toNumber = (word) => (word === "half an" ? 0.5 : NUMBERS[word] ?? Number(word));
const pad = (n) => String(n).padStart(2, "0");
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const WAKE = /\b(?:(?:hey|hay|hi|okay|ok)[\s,]+budd(?:y|ie)|(?:hey|hay)[\s,]+(?:body|bud))\b[\s,.!]*/i;

const WEEKDAYS = DAYS.split("|");
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december".split("|");
const MONTH = `(?:${MONTHS.join("|")})`;
const ONES = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve".split("|");
const HOUR = `(?:${ONES.join("|")}|1[0-2]|[1-9])`;
const MINUTES = { "o five": "05", "oh five": "05", ten: "10", fifteen: "15", twenty: "20", "twenty five": "25", thirty: "30", "thirty five": "35", forty: "40", "forty five": "45", fifty: "50", "fifty five": "55" };
const MINUTE = `(?:${Object.keys(MINUTES).sort((a, b) => b.length - a.length).join("|")}|[0-5]\\d)`;
const ORDINALS = "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth".split("|");
const ORDINAL = `(?:(?:twenty|thirty)[\\s-](?:${ORDINALS.slice(0, 9).join("|")})|thirtieth|${ORDINALS.join("|")})`;

const hourNumber = (word) => ONES.indexOf(word.toLowerCase()) + 1 || Number(word);
const suffix = (n) => `${n}${[11, 12, 13].includes(n % 100) ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const monthDay = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
const daysFrom = (now, count) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + count);

function ordinalNumber(words) {
  const [tens, one] = words.toLowerCase().split(/[\s-]/);
  if (one) return (tens === "twenty" ? 20 : 30) + ORDINALS.indexOf(one) + 1;
  return tens === "thirtieth" ? 30 : ORDINALS.indexOf(tens) + 1;
}

// Rewrites the way people talk into forms the date library reads correctly.
function normalize(input, now) {
  let text = ` ${input} `;
  const wake = text.match(WAKE);
  if (wake) {
    const after = text.slice(wake.index + wake[0].length);
    text = after.trim() ? ` ${after}` : text.replace(wake[0], " ");
  }
  const swap = (pattern, replacement) => (text = text.replace(new RegExp(pattern, "gi"), replacement));

  swap("[’]", "'");
  swap("\\b(?:um+|uh+|erm)\\b,?", "");
  swap("\\band (?:it's|it is|that's|that is)\\b", "");
  swap("\\b([ap])\\.\\s?m\\.?", "$1m");
  swap("\\b(?:12\\s+)?noon\\b", "12pm");
  swap("\\b(?:12\\s+)?midnight\\b", "12am");
  swap("\\bnew year's day\\b", "january 1");

  // Spoken times
  swap(`\\b(half past|quarter past|quarter to)\\s+(${HOUR})\\b`, (_, kind, word) => {
    const hour = hourNumber(word);
    if (/to$/i.test(kind)) return `${hour === 1 ? 12 : hour - 1}:45`;
    return `${hour}:${/^half/i.test(kind) ? "30" : "15"}`;
  });
  swap(`\\b(at|from)\\s+(${HOUR})(?:[\\s-]+(${MINUTE}))?(?![\\w:/])(?!\\s+(?:${MONTH}))`,
    (_, lead, hour, minute) => `${lead} ${hourNumber(hour)}${minute ? `:${MINUTES[minute.toLowerCase()] ?? minute}` : ""}`);
  swap(`\\b(${HOUR})(?:[\\s-]+(${MINUTE}))?\\s*(am|pm|o'clock)\\b`, (_, hour, minute, end) =>
    `${hourNumber(hour)}${minute ? `:${MINUTES[minute.toLowerCase()] ?? minute}` : ""}${/clock/i.test(end) ? "" : end}`);

  // Spoken and bare days of the month
  swap(`\\b(on the|the|${MONTH})\\s+(${ORDINAL})\\b`, (_, lead, words) => `${lead} ${suffix(ordinalNumber(words))}`);
  swap(`\\b(${ORDINAL})(?=\\s+of\\s+${MONTH})`, (words) => suffix(ordinalNumber(words)));
  swap(`\\b(${MONTH})\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\b`, "$1 $2");
  swap(`\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of\\s+(${MONTH})\\b`, "$2 $1");
  const bare = `(?:\\b(?:on\\s+)?(?:(?:${DAYS}),?\\s+(?:on\\s+)?the|(?<=\\bon\\s)the|the(?=\\s+\\d{1,2}(?:st|nd|rd|th)\\s*(?:at\\b|from\\b|[.!?]?\\s*$))))`;
  swap(`(?:\\b(next month)\\s+)?${bare}\\s+(\\d{1,2})(?:st|nd|rd|th)\\b(\\s+of next month)?`, (all, before, value, after) => {
    const day = Number(value);
    if (day < 1 || day > 31) return all;
    let month = now.getMonth() + (before || after || day < now.getDate() ? 1 : 0);
    let date = new Date(now.getFullYear(), month, day);
    while (date.getDate() !== day) date = new Date(now.getFullYear(), ++month, day);
    return ` on ${monthDay(date)}`;
  });

  // Relative days
  swap("\\b(?:the\\s+)?(?:day\\s+)?after tomorrow\\b", () => monthDay(daysFrom(now, 2)));
  swap(`\\b(?:next week\\s+(?:on\\s+)?(${DAYS})|(${DAYS})\\s+(?:of\\s+)?next week)\\b`, (_, a, b) =>
    monthDay(daysFrom(now, 7 - now.getDay() + WEEKDAYS.indexOf((a || b).toLowerCase()))));
  swap("\\b(?:on|over|this)\\s+(?:the\\s+)?weekend\\b", "on saturday");
  swap("\\b(?:every|each)\\s+weekday\\b", "every monday, tuesday, wednesday, thursday and friday");
  swap(`\\b(${DAYS})\\s+(?:through|thru)\\s+(${DAYS})\\b`, (all, from, to) => {
    const start = WEEKDAYS.indexOf(from.toLowerCase());
    const length = (WEEKDAYS.indexOf(to.toLowerCase()) - start + 7) % 7 + 1;
    return Array.from({ length }, (_, i) => WEEKDAYS[(start + i) % 7]).join(", ");
  });

  return text.replace(/[.!?]+\s*$/, " ");
}

export function parseCommand(input, now = new Date()) {
  let text = normalize(input, now);

  if (/^\s*(please\s+)?(cancel|delete|remove)\b/i.test(text)) return { intent: "delete" };

  const take = (pattern) => {
    const match = text.match(pattern);
    if (match) text = text.replace(match[0], " ");
    return match;
  };

  let remind;
  const lead = take(new RegExp(
    `,?\\s*(?:and\\s+)?remind me\\s+${AMOUNT}\\s+(minute|hour|day|week)s?\\s+(?:before(?:hand)?|early|earlier|in advance|ahead)`, "i"));
  if (lead) remind = Math.round(toNumber(lead[1].toLowerCase()) * UNITS[lead[2].toLowerCase()]);
  if (take(/,?\s*(?:with\s+)?(?:no|without(?: a)?)\s+reminders?\b/i)) remind = null;

  let duration;
  const lasting = take(new RegExp(`\\bfor\\s+${AMOUNT}\\s+(hour|minute)s?(\\s+and a half)?`, "i"));
  if (lasting) {
    duration = (toNumber(lasting[1].toLowerCase()) + (lasting[3] ? 0.5 : 0)) * UNITS[lasting[2].toLowerCase()];
  }

  let repeat = "none";
  if (take(/\b(?:every\s?day|each day|daily)\b/i)) repeat = "daily";
  if (take(/\b(?:every week|weekly)\b/i)) repeat = "weekly";
  if (new RegExp(`\\b(?:(?:every|each)\\s+(?:${DAYS})|(?:${DAYS})s)\\b`, "i").test(text)) {
    repeat = "weekly";
    text = text
      .replace(new RegExp(`\\b(?:every|each)\\s+(?=${DAYS})`, "gi"), "on ")
      .replace(new RegExp(`\\b(${DAYS})s\\b`, "gi"), "$1");
  }

  // "Monday and Wednesday" becomes one event per day.
  const list = text.match(new RegExp(`\\b(?:${DAYS})(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)(?:on\\s+)?(?:${DAYS}))+\\b`, "i"));
  const variants = list
    ? list[0].match(new RegExp(DAYS, "gi")).map((day) => text.replace(list[0], day))
    : [text];

  const events = [];
  for (const variant of variants) {
    const event = readEvent(variant, now, repeat);
    if (!event) return { intent: "need-date", events: [] };
    if (duration) event.duration = Math.min(1440, Math.max(1, Math.round(duration)));
    event.repeat = repeat;
    event.remind_minutes = remind !== undefined ? remind : repeat === "none" ? 2880 : null;
    events.push(event);
  }
  return { intent: "add", events };
}

function readEvent(text, now, repeat) {
  const results = chrono.parse(text, now, { forwardDate: true });
  const dated = results.find((r) => ["day", "weekday", "month"].some((k) => r.start.isCertain(k)));
  const timed = results.find((r) => r.start.isCertain("hour"));
  if (!dated && !timed && repeat !== "daily") return null;

  const date = new Date((dated ?? timed)?.start.date() ?? now);
  let time = null;
  let duration = 60;

  if (timed) {
    let hour = timed.start.get("hour");
    const assumePm = !timed.start.isCertain("meridiem") && hour >= 1 && hour <= 6;
    if (assumePm) hour += 12;
    const minute = timed.start.get("minute") ?? 0;
    time = `${pad(hour)}:${pad(minute)}`;
    if (timed.end) {
      let minutes = timed.end.get("hour") * 60 + (timed.end.get("minute") ?? 0) - hour * 60 - minute;
      while (minutes <= 0) minutes += 720;
      duration = Math.min(minutes, 1440);
    }
    if (!dated) {
      // Only a time was said: use today if it's still ahead, otherwise tomorrow.
      date.setTime(now.getTime());
      date.setHours(hour, minute, 0, 0);
      if (date <= now) date.setDate(date.getDate() + 1);
    } else if (dated.start.isCertain("weekday") && !dated.start.isCertain("day")) {
      const start = new Date(date);
      start.setHours(hour, minute, 0, 0);
      if (start <= now) date.setDate(date.getDate() + 7);
    }
  }

  let title = text;
  for (const r of [...results].reverse()) {
    title = title.slice(0, r.index) + " " + title.slice(r.index + r.text.length);
  }
  return { title: cleanTitle(title), date: isoDate(date), time, duration };
}

function cleanTitle(raw) {
  let title = raw.replace(/\s+/g, " ").trim();
  const leading = [
    /^(?:hey buddy|okay|ok|so|and|please|can you|could you)\b[\s,]*/i,
    /^(?:add|schedule|put|create|book|set up|set|remind me(?: to| about| that| of)?)\b\s*/i,
    /^(?:i have got|i've got|i have|i got|i am having|i'm having|i need to|i have to|there is|there's)\b\s*/i,
    /^(?:a|an|the|my|on|at)\b\s*/i,
    /^[\s,:;–-]+/,
  ];
  const trailing = [
    /\s*\b(?:on|at|from|to|in|for|this|next|the|and|is|starting|by)$/i,
    /\s*\b(?:to|on|in) (?:my |the )?calendar$/i,
    /[\s,:;|–-]+$/,
  ];
  let previous;
  do {
    previous = title;
    for (const pattern of [...leading, ...trailing]) title = title.replace(pattern, "").trim();
  } while (title !== previous);
  title = title.replace(/\s+,/g, ",").slice(0, 200);
  return title ? title[0].toUpperCase() + title.slice(1) : "Event";
}
