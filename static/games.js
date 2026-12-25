const $ = (selector) => document.querySelector(selector);
const PLATFORM_SPEED = 170;
const WAVE_SPEED = 25;
const WAVE_START = -200;

const platformLayouts = [
  [[110, 245, 80], [250, 200, 80], [390, 155, 80]],
  [[95, 235, 70], [205, 195, 75], [320, 230, 70], [435, 180, 75]],
  [[75, 255, 65], [165, 220, 65], [255, 185, 65], [345, 215, 65], [435, 175, 65]],
  [[120, 220, 90], [265, 255, 85], [410, 210, 85]],
  [[90, 235, 80], [205, 235, 70], [325, 205, 75], [445, 235, 70]],
  [[80, 245, 70], [170, 210, 70], [260, 245, 65], [350, 205, 70], [440, 240, 70]],
  [[100, 250, 65], [215, 205, 80], [335, 250, 65], [450, 205, 70]],
  [[72, 230, 65], [160, 260, 70], [250, 215, 65], [345, 245, 65], [435, 200, 70]],
  [[100, 230, 85], [255, 185, 75], [410, 230, 80]],
  [[95, 225, 70], [215, 180, 70], [330, 210, 75], [440, 170, 75]],
  [[75, 245, 65], [165, 245, 60], [255, 215, 70], [345, 245, 65], [435, 215, 75]],
  [[115, 245, 85], [260, 205, 70], [400, 245, 85]],
];

export function newPlatformGame(level = 1) {
  if (!Number.isInteger(level) || level < 1 || level > 300) throw new RangeError("Level must be between 1 and 300");
  const n = level - 1;
  const layout = n % platformLayouts.length;
  const variation = Math.floor(n / platformLayouts.length);
  const ledges = platformLayouts[layout].map(([x, y, w], i) => ({
    x: x + (variation % 5 - 2) * 4 + (i === 1 ? Math.floor(variation / 5) - 5 : 0),
    y: y + (variation % 5 - 2) * 3 + (i % 2 ? (Math.floor(variation / 5) % 3 - 1) * 4 : 0),
    w: w + (variation % 3 - 1) * 6,
    shape: ["island", "stone", "cloud"][(layout + i + variation) % 3],
  }));
  const platforms = [{ x: 0, y: 300, w: 640 }, ...ledges];
  const starLedges = [0, 1 + (n % (ledges.length - 2)), ledges.length - 1];
  const stars = starLedges.map((index, i) => {
    const ledge = ledges[index];
    return { x: ledge.x + 19 + ((n * 7 + i * 13) % (ledge.w - 37)), y: ledge.y - 27 };
  });
  const obstacles = [{ x: 70 + (n % 3) * 7, y: 278, w: 20, h: 22 }];
  for (let i = 0; i < Math.min(3, ledges.length - 1); i++) {
    const x = Math.round((ledges[i].x + ledges[i].w + ledges[i + 1].x) / 2);
    obstacles.push({ x, y: 278, w: 20, h: 22 });
  }
  const goal = { x: 565 + ((n * 7) % 5) * 9, y: 265, w: 25, h: 35 };
  return {
    level, layout, platforms, stars, obstacles, goal, x: 25, y: 268, vy: 0, grounded: true, won: false, collected: 0,
    waveFront: WAVE_START, movementSpeed: 0, waveRevealed: false,
  };
}

export function showPlatformWave(state) {
  return state.waveRevealed;
}

export function stepPlatform(state, controls, dt) {
  if (state.won) return;
  const previousX = state.x;
  const previousY = state.y;
  state.x = Math.max(0, Math.min(614, state.x + (Number(Boolean(controls.right)) - Number(Boolean(controls.left))) * PLATFORM_SPEED * dt));
  state.waveFront += WAVE_SPEED * dt;
  if (controls.jump && state.grounded) {
    state.vy = -550;
    state.grounded = false;
  }
  const previousBottom = state.y + 32;
  state.vy += 1350 * dt;
  state.y += state.vy * dt;
  state.grounded = false;
  if (state.vy >= 0) {
    for (const platform of state.platforms) {
      if (state.x + 26 > platform.x && state.x < platform.x + platform.w &&
          previousBottom <= platform.y && state.y + 32 >= platform.y) {
        state.y = platform.y - 32;
        state.vy = 0;
        state.grounded = true;
        break;
      }
    }
  }
  state.movementSpeed = dt > 0 ? Math.hypot(state.x - previousX, state.y - previousY) / dt : 0;
  if (state.waveFront > 0 && state.movementSpeed <= PLATFORM_SPEED / 2) state.waveRevealed = true;
  if (state.obstacles.some((block) =>
    state.x < block.x + block.w && state.x + 26 > block.x &&
    state.y < block.y + block.h && state.y + 32 > block.y)) {
    Object.assign(state, newPlatformGame(state.level));
    return "obstacle";
  }
  if (state.waveFront >= state.x) {
    Object.assign(state, newPlatformGame(state.level));
    return "wave";
  }
  state.stars = state.stars.filter((star) => {
    const found = Math.abs(state.x + 13 - star.x) < 22 && Math.abs(state.y + 16 - star.y) < 24;
    if (found) state.collected++;
    return !found;
  });
  if (state.collected === 3 && state.x + 26 > state.goal.x && state.x < state.goal.x + state.goal.w &&
      state.y + 32 > state.goal.y && state.y < state.goal.y + state.goal.h) state.won = true;
}

const laneX = (lane) => 215 + lane * 105;

export function newCarGame() {
  return { lane: 1, x: laneX(1), obstacles: [], spawn: 0.8, passed: 0, over: false };
}

export function stepCar(state, dt, random = Math.random) {
  if (state.over) return;
  const distance = laneX(state.lane) - state.x;
  state.x += Math.sign(distance) * Math.min(Math.abs(distance), 360 * dt);
  state.spawn -= dt;
  if (state.spawn <= 0) {
    state.obstacles.push({ lane: Math.min(2, Math.floor(random() * 3)), y: -20 });
    state.spawn += 1.2;
  }
  for (const obstacle of state.obstacles) {
    const previousY = obstacle.y;
    obstacle.y += 125 * dt;
    if (Math.abs(laneX(obstacle.lane) - state.x) < 38 && previousY <= 300 && obstacle.y >= 240) {
      state.over = true;
      return "collision";
    }
  }
  state.obstacles = state.obstacles.filter((obstacle) => {
    if (obstacle.y > 340) { state.passed++; return false; }
    return true;
  });
}

let pausePlatform = () => {};
let pauseCar = () => {};
let preparePlatform = () => {};

export function openGames(player) {
  preparePlatform(player);
}

export function leaveGames() {
  pausePlatform();
  pauseCar();
}

function initPlatform() {
  const canvas = $("#platform-canvas");
  const ctx = canvas.getContext("2d");
  const status = $("#platform-status");
  const start = $("#platform-start");
  const pause = $("#platform-pause");
  const level = $("#platform-level");
  const character = $("#platform-character");
  const controls = { left: false, right: false, jump: false };
  let state = newPlatformGame();
  let running = false;
  let frame;
  let last;
  let player = null;
  const preference = (name) => `buddy-platform-${name}:${player}`;

  function draw() {
    const themes = [
      { sky: "#60a5fa", horizon: "#dbeafe", hills: "#86c98b", grass: "#22a35a", soil: "#985d32" },
      { sky: "#f9a8d4", horizon: "#fef3c7", hills: "#d8a4c7", grass: "#a84d87", soil: "#814a62" },
      { sky: "#fbbf24", horizon: "#fef3c7", hills: "#e5aa67", grass: "#b76824", soil: "#874b26" },
      { sky: "#818cf8", horizon: "#e9d5ff", hills: "#a78bca", grass: "#7157a7", soil: "#594372" },
    ];
    const theme = themes[(state.level - 1) % themes.length];
    const sky = ctx.createLinearGradient(0, 0, 0, 300);
    sky.addColorStop(0, theme.sky);
    sky.addColorStop(1, theme.horizon);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 640, 320);
    ctx.fillStyle = "#fff6";
    for (const [x, y] of [[115, 55], [370, 45], [560, 80]]) {
      ctx.beginPath();
      ctx.ellipse(x, y, 44, 13, 0, 0, Math.PI * 2);
      ctx.ellipse(x + 16, y - 10, 22, 14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#fff5b0";
    ctx.beginPath();
    ctx.arc(530, 45, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.hills;
    ctx.beginPath();
    ctx.moveTo(0, 300);
    ctx.quadraticCurveTo(85, 180, 190, 300);
    ctx.quadraticCurveTo(305, 155, 425, 300);
    ctx.quadraticCurveTo(545, 185, 640, 300);
    ctx.fill();
    for (const platform of state.platforms) {
      ctx.fillStyle = theme.soil;
      if (platform.shape === "stone") {
        ctx.beginPath();
        ctx.moveTo(platform.x, platform.y);
        ctx.lineTo(platform.x + platform.w, platform.y);
        ctx.lineTo(platform.x + platform.w - 10, platform.y + 20);
        ctx.lineTo(platform.x + 10, platform.y + 20);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = platform.shape === "cloud" ? "#f8fafc" : theme.soil;
        ctx.fillRect(platform.x, platform.y, platform.w, platform.y === 300 ? 20 : 16);
      }
      ctx.fillStyle = platform.shape === "cloud" ? "#bae6fd" : theme.grass;
      ctx.fillRect(platform.x, platform.y, platform.w, 6);
      ctx.fillStyle = platform.shape === "cloud" ? "#93c5fd" : "#ffffff55";
      for (let x = platform.x + 8; x < platform.x + platform.w - 3; x += 22) ctx.fillRect(x, platform.y + 9, 5, 3);
    }
    state.obstacles.forEach((block) => {
      ctx.fillStyle = "#b91c1c";
      ctx.fillRect(block.x, block.y, block.w, block.h);
      ctx.strokeStyle = "#7f1d1d";
      ctx.lineWidth = 2;
      ctx.strokeRect(block.x, block.y, block.w, block.h);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 18px system-ui";
      ctx.fillText("!", block.x + 7, block.y + 17);
    });
    ctx.font = "26px system-ui";
    state.stars.forEach((star) => ctx.fillText("⭐", star.x - 13, star.y + 9));
    ctx.fillText("🚩", state.goal.x, state.goal.y + state.goal.h - 2);
    if (showPlatformWave(state) && state.waveFront > 0) {
      ctx.fillStyle = "#be123c";
      ctx.fillRect(0, 0, Math.max(0, state.waveFront - 14), 320);
      for (let y = 0; y < 320; y += 20) {
        ctx.beginPath();
        ctx.moveTo(state.waveFront - 14, y);
        ctx.lineTo(state.waveFront, y + 10);
        ctx.lineTo(state.waveFront - 14, y + 20);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.fillText(character.value, state.x, state.y + 26);
  }
  function stop(message) {
    if (!running) return;
    running = false;
    cancelAnimationFrame(frame);
    controls.left = controls.right = controls.jump = false;
    start.disabled = false;
    pause.disabled = true;
    start.textContent = state.won ? "Play again" : "Resume";
    status.textContent = message;
  }
  pausePlatform = () => stop("Paused. Press Resume to continue.");
  function tick(time) {
    if (!running) return;
    const dt = last === undefined ? 0 : Math.min((time - last) / 1000, 0.05);
    last = time;
    const old = state.collected;
    const outcome = stepPlatform(state, controls, dt);
    controls.jump = false;
    if (outcome === "obstacle" || outcome === "wave") {
      controls.left = controls.right = false;
      status.textContent = outcome === "wave"
        ? `The spike wave caught you! Back to the start of level ${state.level}. Collect the stars again.`
        : `Oops! Back to the start of level ${state.level}. Collect all three stars again.`;
    } else if (state.collected !== old) {
      status.textContent = `Level ${state.level} / 300 · Stars: ${state.collected} / 3. ${state.collected === 3 ? "Reach the flag!" : "Keep exploring!"}`;
    }
    if (state.won) {
      if (state.level === 300) {
        draw();
        return stop("Level 300 complete! You finished the adventure! 🎉");
      }
      const completed = state.level;
      level.value = String(completed + 1);
      state = newPlatformGame(completed + 1);
      if (player !== null) localStorage.setItem(preference("level"), level.value);
      controls.left = controls.right = controls.jump = false;
      status.textContent = `Level ${completed} complete! Level ${state.level} / 300 is ready. Collect the stars!`;
    }
    draw();
    frame = requestAnimationFrame(tick);
  }
  start.addEventListener("click", () => {
    if (running) return;
    if (state.won) {
      state = newPlatformGame(Number(level.value));
    }
    running = true;
    last = undefined;
    start.textContent = "Playing";
    start.disabled = true;
    pause.disabled = false;
    status.textContent = `Level ${state.level} / 300 · Stars: ${state.collected} / 3. Collect the stars and reach the flag!`;
    canvas.focus();
    frame = requestAnimationFrame(tick);
  });
  pause.addEventListener("click", pausePlatform);
  function resetLevel() {
    pausePlatform();
    state = newPlatformGame(Number(level.value));
    if (player !== null) localStorage.setItem(preference("level"), level.value);
    start.textContent = "Start";
    status.textContent = `Level ${state.level} / 300. Press Start to play.`;
    draw();
  }
  level.replaceChildren(...Array.from({ length: 300 }, (_, i) => new Option(`Level ${i + 1}`, String(i + 1))));
  level.addEventListener("change", resetLevel);
  character.addEventListener("change", () => {
    if (player !== null) localStorage.setItem(preference("character"), character.value);
    draw();
  });
  $("#platform-reset").addEventListener("click", resetLevel);
  preparePlatform = (name) => {
    if (name === player) return;
    leaveGames();
    player = name;
    const savedLevel = localStorage.getItem(preference("level"));
    const savedCharacter = localStorage.getItem(preference("character"));
    level.value = [...level.options].some((option) => option.value === savedLevel) ? savedLevel : "1";
    character.value = [...character.options].some((option) => option.value === savedCharacter) ? savedCharacter : character.options[0].value;
    resetLevel();
  };
  const keys = { ArrowLeft: "left", ArrowRight: "right", " ": "jump", ArrowUp: "jump" };
  canvas.addEventListener("keydown", (event) => {
    const action = keys[event.key];
    if (!running || !action) return;
    event.preventDefault();
    if (action !== "jump" || !event.repeat) controls[action] = true;
  });
  canvas.addEventListener("keyup", (event) => {
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    if (action !== "jump") controls[action] = false;
  });
  canvas.addEventListener("blur", () => { controls.left = controls.right = false; });
  document.querySelectorAll("[data-platform]").forEach((button) => {
    const action = button.dataset.platform;
    button.addEventListener("pointerdown", (event) => {
      if (!running) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      controls[action] = true;
    });
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
      button.addEventListener(event, () => { if (action !== "jump") controls[action] = false; });
    }
    button.addEventListener("keydown", (event) => {
      if (!running || ![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      if (action !== "jump" || !event.repeat) controls[action] = true;
    });
    button.addEventListener("keyup", (event) => {
      if (![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      if (action !== "jump") controls[action] = false;
    });
  });
  draw();
}

function initCar() {
  const canvas = $("#car-canvas");
  const ctx = canvas.getContext("2d");
  const status = $("#car-status");
  const start = $("#car-start");
  const pause = $("#car-pause");
  let state = newCarGame();
  let running = false;
  let frame;
  let last;
  function draw() {
    ctx.fillStyle = "#bbf7d0";
    ctx.fillRect(0, 0, 640, 320);
    ctx.fillStyle = "#475569";
    ctx.fillRect(175, 0, 290, 320);
    ctx.strokeStyle = "#f8fafc";
    ctx.setLineDash([16, 16]);
    for (const x of [271, 369]) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 320); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = "30px system-ui";
    ctx.fillText("🚗", state.x - 16, 286);
    state.obstacles.forEach((obstacle) => ctx.fillText("🚧", laneX(obstacle.lane) - 16, obstacle.y + 14));
  }
  function stop(message) {
    if (!running) return;
    running = false;
    cancelAnimationFrame(frame);
    pause.disabled = true;
    start.disabled = false;
    start.textContent = "Resume";
    status.textContent = message;
  }
  pauseCar = () => stop("Paused. Press Resume to continue.");
  function tick(time) {
    if (!running) return;
    const dt = last === undefined ? 0 : Math.min((time - last) / 1000, 0.05);
    last = time;
    const old = state.passed;
    const outcome = stepCar(state, dt);
    draw();
    if (outcome === "collision") {
      stop(`Game over! Score: ${state.passed} barricades dodged.`);
      start.textContent = "Play again";
      return;
    }
    if (old !== state.passed) status.textContent = `Barricades dodged: ${state.passed}. Keep going!`;
    frame = requestAnimationFrame(tick);
  }
  start.addEventListener("click", () => {
    if (running) return;
    if (state.over) state = newCarGame();
    running = true;
    last = undefined;
    start.textContent = "Playing";
    start.disabled = true;
    pause.disabled = false;
    status.textContent = `Barricades dodged: ${state.passed}. Keep going!`;
    canvas.focus();
    frame = requestAnimationFrame(tick);
  });
  pause.addEventListener("click", pauseCar);
  $("#car-reset").addEventListener("click", () => {
    pauseCar();
    state = newCarGame();
    start.textContent = "Start";
    status.textContent = "Press Start to play.";
    draw();
  });
  function move(direction) {
    if (!running) return;
    state.lane = Math.max(0, Math.min(2, state.lane + direction));
    draw();
  }
  canvas.addEventListener("keydown", (event) => {
    if (!running || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat) move(event.key === "ArrowLeft" ? -1 : 1);
  });
  document.querySelectorAll("[data-car]").forEach((button) => {
    button.addEventListener("click", () => move(button.dataset.car === "left" ? -1 : 1));
  });
  draw();
}

function initStars() {
  const board = $("#stars-board");
  let target;
  let turns;
  let score;
  const buttons = Array.from({ length: 9 }, (_, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.addEventListener("click", () => {
      if (i === target) score++;
      turns++;
      $("#stars-status").textContent = i === target ? "You found it! Keep going!" : "Try the star next time!";
      target = Math.floor(Math.random() * 9);
      render();
    });
    return button;
  });
  board.replaceChildren(...buttons);
  function render() {
    $("#stars-score").textContent = `Stars: ${score} · Tries: ${turns}`;
    buttons.forEach((button, i) => {
      button.textContent = i === target ? "⭐" : "☁️";
      button.setAttribute("aria-label", i === target ? `Star at square ${i + 1}` : `Cloud at square ${i + 1}`);
    });
  }
  function reset() {
    score = 0;
    turns = 0;
    target = Math.floor(Math.random() * 9);
    $("#stars-status").textContent = "Tap the star!";
    render();
  }
  $("#stars-reset").addEventListener("click", reset);
  reset();
}

function initNoughts() {
  const board = $("#noughts-board");
  const wins = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  let cells;
  let ended;
  const winner = () => wins.find(([a, b, c]) => cells[a] && cells[a] === cells[b] && cells[a] === cells[c]);
  function render() {
    board.replaceChildren(...cells.map((value, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = value || "·";
      button.setAttribute("aria-label", `Square ${i + 1}: ${value || "empty"}`);
      button.disabled = ended || Boolean(value);
      button.addEventListener("click", () => {
        cells[i] = "X";
        if (winner()) { ended = true; $("#noughts-status").textContent = "You won! 🎉"; }
        else if (!cells.includes("")) { ended = true; $("#noughts-status").textContent = "It's a draw!"; }
        else {
          const empty = cells.map((cell, index) => cell ? -1 : index).filter((index) => index >= 0);
          cells[empty[Math.floor(Math.random() * empty.length)]] = "O";
          if (winner()) { ended = true; $("#noughts-status").textContent = "Buddy won. Try again!"; }
          else if (!cells.includes("")) { ended = true; $("#noughts-status").textContent = "It's a draw!"; }
          else $("#noughts-status").textContent = "Your turn!";
        }
        render();
      });
      return button;
    }));
  }
  function reset() {
    cells = Array(9).fill("");
    ended = false;
    $("#noughts-status").textContent = "Your turn!";
    render();
  }
  $("#noughts-reset").addEventListener("click", reset);
  reset();
}

export function initArcade() {
  initPlatform();
  initCar();
  initStars();
  initNoughts();
  $("#game-picker").addEventListener("click", (event) => {
    const selected = event.target.closest("button[data-game]");
    if (!selected) return;
    leaveGames();
    document.querySelectorAll("#game-picker button").forEach((button) =>
      button.setAttribute("aria-pressed", String(button === selected)));
    document.querySelectorAll("[data-game-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.gamePanel !== selected.dataset.game;
    });
  });
  window.addEventListener("blur", leaveGames);
  document.addEventListener("visibilitychange", () => { if (document.hidden) leaveGames(); });
}
