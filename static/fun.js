// Emojis, colors, greetings and confetti.
const STYLES = [
  [/qur'?an|koran|pray|salah|mosque|masjid|jumu/i, "📖", "#15803d"],
  [/study|homework|revis|class|school|lecture|exam|test|read/i, "📚", "#6d28d9"],
  [/doctor|dentist|clinic|hospital|appointment|medicine/i, "🩺", "#b91c1c"],
  [/gym|workout|run|swim|sport|football|soccer|walk/i, "🏋️", "#c2410c"],
  [/meet|work|shift|interview|call/i, "💼", "#1d4ed8"],
  [/birthday|party|wedding|eid/i, "🎉", "#be185d"],
  [/lunch|dinner|breakfast|iftar|coffee|cook/i, "🍽️", "#a16207"],
  [/flight|trip|travel|vacation|airport/i, "✈️", "#0369a1"],
];

const CHEERS = [
  "What are we planning today?",
  "Small steps count. Add one! 🌱",
  "Your future self says thanks. 🙌",
  "Let's make this week a good one. 🚀",
  "Say it once and I'll remember it. 🧠",
];

export function styleFor(title) {
  const [, emoji, color] = STYLES.find(([words]) => new RegExp(`\\b(?:${words.source})`, "i").test(title))
    ?? [null, "⭐", "#0f766e"];
  return { emoji, color };
}

export function greeting(name, now = new Date()) {
  const hour = now.getHours();
  const [words, emoji] = hour < 12 ? ["Good morning", "☀️"] : hour < 18 ? ["Good afternoon", "🌤️"] : ["Good evening", "🌙"];
  return `${words}, ${name}! ${emoji}`;
}

export const cheer = () => CHEERS[Math.floor(Math.random() * CHEERS.length)];

export function countdown(start, allDay, now = new Date()) {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(start) - midnight(now)) / 86400000);
  if (days > 1) return `in ${days} days`;
  if (days === 1) return "tomorrow";
  if (allDay) return "today";
  const minutes = Math.round((start - now) / 60000);
  if (minutes <= 0) return "happening now";
  return minutes < 60 ? `in ${minutes} min` : `in ${Math.round(minutes / 60)} h`;
}

export function confetti() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const colors = ["#f43f5e", "#f59e0b", "#10b981", "#3b82f6", "#a855f7"];
  for (let i = 0; i < 90; i++) {
    const piece = document.createElement("i");
    piece.className = "confetti";
    piece.style.left = `${Math.random() * 100}vw`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = `${Math.random() * 0.3}s`;
    piece.style.setProperty("--drift", `${Math.random() * 200 - 100}px`);
    document.body.append(piece);
    setTimeout(() => piece.remove(), 2400);
  }
}
