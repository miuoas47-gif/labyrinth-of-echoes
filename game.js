"use strict";
/* ============================================================
   Labyrinth of Echoes — a torchlit maze game
   Procedurally generated labyrinths (seeded), golden keys and
   bronze doors, echo-gems, a hunting Minotaur, torch fog-of-war,
   an explored minimap, an echo pulse, timer, lives and score.
   No dependencies: plain canvas + WebAudio.
   ============================================================ */

/* ---------- seeded RNG (mulberry32) ---------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ---------- maze generation ----------
   Grid of cells; walls stored per cell [N,E,S,W].
   Recursive-backtracker for a perfect maze, then a few extra
   walls are knocked down to create loops (escape routes).     */
const DIRS = [
  { dx: 0, dy: -1, wall: 0, opp: 2, name: "up" },
  { dx: 1, dy: 0, wall: 1, opp: 3, name: "right" },
  { dx: 0, dy: 1, wall: 2, opp: 0, name: "down" },
  { dx: -1, dy: 0, wall: 3, opp: 1, name: "left" },
];

function generateMaze(cols, rows, rng, loopChance) {
  const cells = [];
  for (let y = 0; y < rows; y++) {
    const row = [];
    for (let x = 0; x < cols; x++) row.push({ x, y, walls: [true, true, true, true], seen: false });
    cells.push(row);
  }
  const stack = [cells[0][0]];
  cells[0][0].seen = true;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options = [];
    for (const d of DIRS) {
      const nx = cur.x + d.dx, ny = cur.y + d.dy;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !cells[ny][nx].seen) options.push({ d, n: cells[ny][nx] });
    }
    if (!options.length) { stack.pop(); continue; }
    const pick = options[Math.floor(rng() * options.length)];
    cur.walls[pick.d.wall] = false;
    pick.n.walls[pick.d.opp] = false;
    pick.n.seen = true;
    stack.push(pick.n);
  }
  // Knock down a few interior walls so the Minotaur can be dodged.
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      for (const d of [DIRS[1], DIRS[2]]) { // east, south — each shared wall once
        const nx = x + d.dx, ny = y + d.dy;
        if (nx < cols && ny < rows && cells[y][x].walls[d.wall] && rng() < loopChance) {
          cells[y][x].walls[d.wall] = false;
          cells[ny][nx].walls[d.opp] = false;
        }
      }
    }
  }
  return cells;
}

/* BFS distances / path. `blocked` is a Set of "x,y" door cells the
   traveller may not enter (the player without a key). */
function bfs(cells, cols, rows, sx, sy, blocked) {
  const dist = new Map(), prev = new Map();
  const key = (x, y) => x + "," + y;
  const queue = [[sx, sy]];
  dist.set(key(sx, sy), 0);
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    const d0 = dist.get(key(x, y));
    for (const d of DIRS) {
      if (cells[y][x].walls[d.wall]) continue;
      const nx = x + d.dx, ny = y + d.dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      if (blocked && blocked.has(key(nx, ny))) continue;
      if (dist.has(key(nx, ny))) continue;
      dist.set(key(nx, ny), d0 + 1);
      prev.set(key(nx, ny), [x, y]);
      queue.push([nx, ny]);
    }
  }
  return { dist, prev, key };
}
function pathTo(b, tx, ty) {
  if (!b.dist.has(b.key(tx, ty))) return null;
  const path = [];
  let cur = [tx, ty];
  while (cur) { path.push(cur); cur = b.prev.get(b.key(cur[0], cur[1])); }
  return path.reverse();
}

/* ---------- difficulty & level shape ---------- */
const DIFFICULTY = {
  wanderer: { label: "Wanderer", minoSpeed: 1.55, torch: 4.6, timeScale: 1.35, lives: 4, pulseCd: 6 },
  hero:     { label: "Hero",     minoSpeed: 2.05, torch: 3.9, timeScale: 1.0,  lives: 3, pulseCd: 8 },
  legend:   { label: "Legend",   minoSpeed: 2.6,  torch: 3.2, timeScale: 0.8,  lives: 3, pulseCd: 10 },
};
function levelSpec(level) {
  const size = Math.min(15 + (level - 1) * 4, 35);           // 15,19,23,27,31,35…
  const keys = Math.min(1 + Math.floor((level - 1) / 1), 4); // 1,2,3,4,4…
  const gems = 6 + level * 3;
  const loopChance = Math.max(0.02, 0.09 - level * 0.008);
  return { size, keys, gems, loopChance };
}

/* ---------- audio: tiny WebAudio synth, no assets ---------- */
const Sound = {
  ctx: null, muted: false, unlocked: false,
  ensure() {
    // Only ever create/resume the context from a real user gesture,
    // otherwise browsers log autoplay warnings on every sound.
    if (!this.unlocked) return;
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { this.ctx = null; }
    }
    if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
  },
  unlock() { this.unlocked = true; this.ensure(); },
  tone(freq, dur, type, gain, slideTo, delay) {
    if (this.muted || !this.unlocked) return;
    if (!this.ctx || this.ctx.state !== "running") return;
    const t0 = this.ctx.currentTime + (delay || 0);
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(gain || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  },
  step()   { this.tone(140 + Math.random() * 40, 0.05, "triangle", 0.015); },
  gem()    { this.tone(1320, 0.12, "sine", 0.06, 1980); },
  key()    { [880, 1174, 1568].forEach((f, i) => this.tone(f, 0.16, "triangle", 0.07, null, i * 0.07)); },
  door()   { this.tone(180, 0.5, "sawtooth", 0.05, 90); this.tone(523, 0.3, "triangle", 0.06, null, 0.25); },
  pulse()  { this.tone(660, 0.7, "sine", 0.07, 330); this.tone(990, 0.5, "sine", 0.03, 495, 0.08); },
  caught() { this.tone(220, 0.6, "sawtooth", 0.09, 55); },
  heartbeat() { this.tone(58, 0.14, "sine", 0.11); this.tone(52, 0.12, "sine", 0.08, null, 0.16); },
  win()    { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.28, "triangle", 0.08, null, i * 0.12)); },
  lose()   { [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.34, "triangle", 0.08, null, i * 0.16)); },
  bump()   { this.tone(90, 0.07, "square", 0.03); },
};

/* ---------- game state ---------- */
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

const G = {
  mode: "title",            // title | playing | paused | caught | levelwin | gameover | victory
  difficulty: params.get("difficulty") || "hero",
  baseSeed: params.get("seed") ? hashSeed(params.get("seed")) : (Math.random() * 1e9) >>> 0,
  level: Math.max(1, parseInt(params.get("level") || "1", 10) || 1),
  score: 0, lives: 3, gemsGot: 0,
  cells: null, cols: 0, rows: 0, cell: 40,
  start: { x: 0, y: 0 }, exit: { x: 0, y: 0 },
  keys: [], doors: [], gems: [],
  keysHeld: 0, keysNeeded: 0,
  player: { px: 0, py: 0, dir: "right", moving: false, stepT: 0 },
  mino: { px: 0, py: 0, path: [], repath: 0, stun: 0 },
  explored: new Set(),
  timeLeft: 0, timeTotal: 0, elapsed: 0,
  pulseReadyAt: 0, pulseFx: null, rings: [],
  showMap: false, toastUntil: 0, shake: 0, caughtAt: 0,
  revealAll: params.get("reveal") === "1",
  stats: { levelsCleared: 0, keysFound: 0, gemsFound: 0, pulses: 0, caught: 0 },
};
if (!DIFFICULTY[G.difficulty]) G.difficulty = "hero";
$("difficulty").value = G.difficulty;

function diff() { return DIFFICULTY[G.difficulty]; }
function cellKey(x, y) { return x + "," + y; }
function doorAt(x, y) { return G.doors.find((d) => d.x === x && d.y === y && !d.open); }
function blockedDoors() { return new Set(G.doors.filter((d) => !d.open).map((d) => cellKey(d.x, d.y))); }

/* Build one level: maze, exit at the farthest cell, doors on the
   solution path, keys in far branches, gems scattered, Minotaur
   spawning far from the entrance. All from the level seed. */
function buildLevel(level) {
  const spec = levelSpec(level);
  const seed = (G.baseSeed ^ Math.imul(level, 2654435761)) >>> 0;
  const rng = mulberry32(seed);
  G.cols = G.rows = spec.size;
  // Perfect maze first; loops are added later, once doors exist,
  // so a loop can never become a way around a locked door.
  G.cells = generateMaze(G.cols, G.rows, rng, 0);
  G.cell = canvas.width / G.cols;
  G.start = { x: 0, y: 0 };

  const fromStart = bfs(G.cells, G.cols, G.rows, 0, 0, null);
  let far = { x: G.cols - 1, y: G.rows - 1 }, farD = -1;
  for (const [k, d] of fromStart.dist) {
    if (d > farD) { farD = d; const [x, y] = k.split(",").map(Number); far = { x, y }; }
  }
  G.exit = far;
  const solution = pathTo(fromStart, far.x, far.y) || [[0, 0], [far.x, far.y]];

  // Doors sit on the solution path, spread along its last two thirds.
  G.doors = [];
  const used = new Set([cellKey(0, 0), cellKey(far.x, far.y)]);
  for (let i = 0; i < spec.keys; i++) {
    const frac = 0.45 + (0.5 * (i + 1)) / (spec.keys + 1);
    let idx = Math.min(solution.length - 2, Math.max(2, Math.floor(solution.length * frac)));
    while (idx < solution.length - 1 && used.has(cellKey(solution[idx][0], solution[idx][1]))) idx++;
    if (idx >= solution.length - 1) break;
    const [dx, dy] = solution[idx];
    G.doors.push({ x: dx, y: dy, open: false });
    used.add(cellKey(dx, dy));
  }
  G.keysNeeded = G.doors.length;
  G.keysHeld = 0;

  // Keys: far from the start, reachable without passing a locked
  // door where possible, and spread apart from each other.
  const noDoors = bfs(G.cells, G.cols, G.rows, 0, 0, blockedDoors());
  const candidates = [];
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    const k = cellKey(x, y);
    if (used.has(k)) continue;
    const d = noDoors.dist.get(k);
    if (d !== undefined && d >= 6) candidates.push({ x, y, d, jitter: rng() });
  }
  candidates.sort((a, b) => (b.d + b.jitter * 8) - (a.d + a.jitter * 8));
  G.keys = [];
  for (const c of candidates) {
    if (G.keys.length >= G.keysNeeded) break;
    if (G.keys.some((k) => Math.abs(k.x - c.x) + Math.abs(k.y - c.y) < 5)) continue;
    G.keys.push({ x: c.x, y: c.y, taken: false });
    used.add(cellKey(c.x, c.y));
  }
  // Fallback (tiny/odd mazes): any reachable cell will do.
  for (const c of candidates) {
    if (G.keys.length >= G.keysNeeded) break;
    if (!used.has(cellKey(c.x, c.y))) { G.keys.push({ x: c.x, y: c.y, taken: false }); used.add(cellKey(c.x, c.y)); }
  }

  // Add loop corridors (Minotaur escape routes) one wall at a time,
  // keeping a knock-down only if the exit stays unreachable while
  // the doors are locked and every key stays reachable without one.
  const loopWalls = [];
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    for (const d of [DIRS[1], DIRS[2]]) {
      const nx = x + d.dx, ny = y + d.dy;
      if (nx < G.cols && ny < G.rows && G.cells[y][x].walls[d.wall]) {
        loopWalls.push({ x, y, nx, ny, d, roll: rng() });
      }
    }
  }
  loopWalls.sort((a, b) => a.roll - b.roll);
  for (const w of loopWalls) {
    if (rng() >= spec.loopChance * 2.2) continue;
    G.cells[w.y][w.x].walls[w.d.wall] = false;
    G.cells[w.ny][w.nx].walls[w.d.opp] = false;
    const probe = bfs(G.cells, G.cols, G.rows, 0, 0, blockedDoors());
    const exitSealed = !probe.dist.has(cellKey(G.exit.x, G.exit.y));
    const keysOk = G.keys.every((k) => probe.dist.has(cellKey(k.x, k.y)));
    if (!exitSealed || !keysOk) {
      G.cells[w.y][w.x].walls[w.d.wall] = true;
      G.cells[w.ny][w.nx].walls[w.d.opp] = true;
    }
  }

  // Gems in dead-ends and quiet corners.
  G.gems = [];
  const gemSpots = [];
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    if (used.has(cellKey(x, y))) continue;
    const open = G.cells[y][x].walls.filter((w) => !w).length;
    gemSpots.push({ x, y, w: (open === 1 ? 3 : 1) * (0.4 + rng()) });
  }
  gemSpots.sort((a, b) => b.w - a.w);
  for (const s of gemSpots.slice(0, spec.gems)) G.gems.push({ x: s.x, y: s.y, taken: false });

  // Minotaur spawns at a far cell that is not the exit.
  let spawn = { x: G.cols - 1, y: 0 }, spawnD = -1;
  for (const [k, d] of fromStart.dist) {
    const [x, y] = k.split(",").map(Number);
    if ((x === far.x && y === far.y) || used.has(k)) continue;
    if (d > spawnD && d < farD) { spawnD = d; spawn = { x, y }; }
  }
  resetActors(spawn);
  G.explored = new Set();
  markExplored();
  G.timeTotal = Math.round((30 + solution.length * 0.8 + spec.keys * 15) * diff().timeScale);
  G.timeLeft = G.timeTotal;
  G.elapsed = 0;
  G.pulseReadyAt = 0;
  G.rings = [];
  G.showMap = false;
}

function resetActors(minoSpawn) {
  G.player.px = G.start.x + 0.5; G.player.py = G.start.y + 0.5;
  G.player.dir = "right"; G.player.moving = false;
  const s = minoSpawn || G.mino.spawn || { x: G.cols - 1, y: 0 };
  G.mino.spawn = s;
  G.mino.px = s.x + 0.5; G.mino.py = s.y + 0.5;
  G.mino.path = []; G.mino.repath = 0; G.mino.stun = 1.2; // head start
}
function markExplored() {
  const cx = Math.floor(G.player.px), cy = Math.floor(G.player.py);
  const r = Math.ceil(diff().torch);
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
    if (x >= 0 && y >= 0 && x < G.cols && y < G.rows &&
        Math.hypot(x + 0.5 - G.player.px, y + 0.5 - G.player.py) <= diff().torch + 0.4) {
      G.explored.add(cellKey(x, y));
    }
  }
}

/* ---------- flow ---------- */
function toast(msg, ms) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  G.toastUntil = performance.now() + (ms || 2200);
}
function showOverlay(title, html, mainLabel, secondaryLabel, extraHtml, showDifficulty) {
  $("ov-title").textContent = title;
  $("ov-text").innerHTML = html;
  $("ov-extra").innerHTML = extraHtml || "";
  $("btn-main").textContent = mainLabel;
  const sec = $("btn-secondary");
  sec.hidden = !secondaryLabel;
  if (secondaryLabel) sec.textContent = secondaryLabel;
  $("difficulty-row").style.display = showDifficulty ? "" : "none";
  $("overlay").hidden = false;
}
function hideOverlay() { $("overlay").hidden = true; }

function startRun() {
  G.difficulty = $("difficulty").value;
  G.level = Math.max(1, parseInt(params.get("level") || "1", 10) || 1);
  G.score = 0; G.gemsGot = 0; G.lives = diff().lives;
  G.stats = { levelsCleared: 0, keysFound: 0, gemsFound: 0, pulses: 0, caught: 0 };
  buildLevel(G.level);
  G.mode = "playing";
  hideOverlay();
  toast("Level " + G.level + " — find " + G.keysNeeded + (G.keysNeeded === 1 ? " key" : " keys") + " 🗝️");
  updateHud();
}
function nextLevel() {
  G.level += 1;
  buildLevel(G.level);
  G.mode = "playing";
  hideOverlay();
  toast("Level " + G.level + " — the labyrinth grows…");
  updateHud();
}
function levelWon() {
  const timeBonus = Math.ceil(G.timeLeft) * 10;
  const levelBonus = 250 * G.level;
  G.score += timeBonus + levelBonus;
  G.stats.levelsCleared += 1;
  G.mode = "levelwin";
  Sound.win();
  showOverlay("✨ You escaped level " + G.level + "!",
    "The portal spits you out under a sky full of stars — and drops you at the mouth of a deeper labyrinth.",
    "▶ Descend to level " + (G.level + 1), "↻ Replay level " + G.level,
    "<table><tr><td>Level bonus</td><td>+" + levelBonus + "</td></tr>" +
    "<tr><td>Time bonus (" + Math.ceil(G.timeLeft) + "s left)</td><td>+" + timeBonus + "</td></tr>" +
    "<tr><td>Score</td><td>" + G.score + "</td></tr>" +
    "<tr><td>Lives</td><td>" + "♥".repeat(G.lives) + "</td></tr></table>", false);
  updateHud();
}
function caught(reason) {
  G.lives -= 1;
  G.stats.caught += 1;
  G.shake = 14;
  Sound.caught();
  if (G.lives <= 0) { gameOver(reason); return; }
  G.mode = "caught";
  G.caughtAt = performance.now();
  showOverlay(reason === "time" ? "⏳ The torch gutters out…" : "🐂 The Minotaur found you!",
    (reason === "time"
      ? "Darkness swallows the corridors. You wake at the entrance, torch relit, keys still in hand."
      : "Hot breath, bronze horns, darkness. You wake at the entrance — keys still in hand, dignity dented."),
    "▶ Try again (" + G.lives + (G.lives === 1 ? " life" : " lives") + " left)", null, "", false);
  updateHud();
}
function gameOver(reason) {
  G.mode = "gameover";
  Sound.lose();
  const s = G.stats;
  showOverlay("💀 The labyrinth keeps you",
    reason === "time" ? "Your last torch died on level " + G.level + "." :
      "The Minotaur drags another hero into legend on level " + G.level + ".",
    "▶ New run", null,
    "<table><tr><td>Final score</td><td>" + G.score + "</td></tr>" +
    "<tr><td>Levels cleared</td><td>" + s.levelsCleared + "</td></tr>" +
    "<tr><td>Keys found</td><td>" + s.keysFound + "</td></tr>" +
    "<tr><td>Echo-gems</td><td>" + s.gemsFound + "</td></tr>" +
    "<tr><td>Echo pulses</td><td>" + s.pulses + "</td></tr></table>", true);
  updateHud();
}
function resumeAfterCaught() {
  resetActors(G.mino.spawn);
  G.timeLeft = Math.max(G.timeLeft, Math.round(G.timeTotal * 0.55));
  G.mode = "playing";
  hideOverlay();
  toast("Back at the entrance — go!");
}

/* ---------- input ---------- */
const held = new Set();
const KEYMAP = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
};
window.addEventListener("keydown", (e) => {
  Sound.unlock();
  if (KEYMAP[e.code]) { held.add(KEYMAP[e.code]); e.preventDefault(); }
  else if (e.code === "Space") { e.preventDefault(); firePulse(); }
  else if (e.code === "KeyM") toggleMap();
  else if (e.code === "KeyP" || e.code === "Escape") togglePause();
  else if (e.code === "KeyR") { if (G.mode === "playing" || G.mode === "paused") restartLevel(); }
  else if (e.code === "KeyN") toggleMute();
  else if (e.code === "Enter") {
    if (G.mode === "title" || G.mode === "gameover") startRun();
    else if (G.mode === "levelwin") nextLevel();
    else if (G.mode === "caught") resumeAfterCaught();
    else if (G.mode === "paused") togglePause();
  }
});
window.addEventListener("keyup", (e) => { if (KEYMAP[e.code]) held.delete(KEYMAP[e.code]); });

document.querySelectorAll("#pad button").forEach((btn) => {
  const dir = btn.dataset.dir;
  const on = (e) => { e.preventDefault(); held.add(dir); Sound.unlock(); };
  const off = (e) => { e.preventDefault(); held.delete(dir); };
  btn.addEventListener("pointerdown", on);
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointerleave", off);
  btn.addEventListener("pointercancel", off);
});
let swipeStart = null;
canvas.addEventListener("pointerdown", (e) => { swipeStart = { x: e.clientX, y: e.clientY }; Sound.unlock(); });
canvas.addEventListener("pointermove", (e) => {
  if (!swipeStart) return;
  const dx = e.clientX - swipeStart.x, dy = e.clientY - swipeStart.y;
  if (Math.hypot(dx, dy) < 24) return;
  held.clear();
  held.add(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
  swipeStart = { x: e.clientX, y: e.clientY };
});
const endSwipe = () => { swipeStart = null; };
canvas.addEventListener("pointerup", endSwipe);
canvas.addEventListener("pointercancel", endSwipe);

function toggleMap() { G.showMap = !G.showMap; toast(G.showMap ? "🗺 Minimap on" : "🗺 Minimap off", 900); }
function toggleMute() {
  Sound.muted = !Sound.muted;
  $("btn-mute").textContent = Sound.muted ? "🔇 Muted" : "🔊 Sound";
  if (!Sound.muted) Sound.gem();
}
function togglePause() {
  if (G.mode === "playing") {
    G.mode = "paused";
    showOverlay("⏸ Paused", "The Minotaur waits. It is very good at waiting.",
      "▶ Resume", "↻ Restart level", "", false);
  } else if (G.mode === "paused") {
    G.mode = "playing"; hideOverlay();
  }
}
function restartLevel() {
  buildLevel(G.level);
  G.mode = "playing";
  hideOverlay();
  toast("Level " + G.level + " rebuilt — same seed, same maze");
  updateHud();
}

$("btn-main").addEventListener("click", () => {
  Sound.unlock();
  if (G.mode === "title" || G.mode === "gameover") startRun();
  else if (G.mode === "levelwin") nextLevel();
  else if (G.mode === "caught") resumeAfterCaught();
  else if (G.mode === "paused") togglePause();
});
$("btn-secondary").addEventListener("click", () => {
  Sound.unlock();
  if (G.mode === "levelwin" || G.mode === "paused") restartLevel();
});
$("btn-pause").addEventListener("click", togglePause);
$("btn-restart").addEventListener("click", () => { if (G.mode !== "title") restartLevel(); });
$("btn-map").addEventListener("click", toggleMap);
$("btn-pulse").addEventListener("click", firePulse);
$("btn-mute").addEventListener("click", toggleMute);

/* ---------- echo pulse ---------- */
function firePulse() {
  if (G.mode !== "playing") return;
  const now = G.elapsed;
  if (now < G.pulseReadyAt) { toast("◎ Echo still recharging…", 800); return; }
  G.pulseReadyAt = now + diff().pulseCd;
  G.stats.pulses += 1;
  Sound.pulse();
  const marks = [];
  const nearest = (list) => list.filter((i) => !i.taken)
    .sort((a, b) => Math.hypot(a.x + .5 - G.player.px, a.y + .5 - G.player.py) -
                    Math.hypot(b.x + .5 - G.player.px, b.y + .5 - G.player.py))[0];
  const k = nearest(G.keys);
  if (k) marks.push({ x: k.x, y: k.y, label: "🗝️", color: "#f2c14e" });
  marks.push({ x: G.exit.x, y: G.exit.y, label: "✦", color: "#57d9c5" });
  marks.push({ x: Math.floor(G.mino.px), y: Math.floor(G.mino.py), label: "🐂", color: "#e4574d" });
  G.pulseFx = { started: now, marks };
  G.rings.push({ x: G.player.px, y: G.player.py, r: 0.2, alpha: 0.85 });
  toast(k ? "◎ Echo rings: key, exit & Minotaur marked" : "◎ Echo rings: exit & Minotaur marked", 1600);
}

/* ---------- simulation ---------- */
function canStand(px, py, radius) {
  // Circle vs maze walls: check the cell and its neighbours' walls.
  const cx = Math.floor(px), cy = Math.floor(py);
  if (cx < 0 || cy < 0 || cx >= G.cols || cy >= G.rows) return false;
  const cell = G.cells[cy][cx];
  const lx = px - cx, ly = py - cy;
  if (cell.walls[0] && ly < radius) return false;
  if (cell.walls[2] && ly > 1 - radius) return false;
  if (cell.walls[3] && lx < radius) return false;
  if (cell.walls[1] && lx > 1 - radius) return false;
  // Locked doors are solid until opened with a key.
  for (const d of G.doors) {
    if (d.open) continue;
    if (Math.abs(px - (d.x + 0.5)) < 0.5 + radius * 0.4 &&
        Math.abs(py - (d.y + 0.5)) < 0.5 + radius * 0.4) return false;
  }
  return true;
}

function tryOpenDoorNear() {
  const cx = Math.floor(G.player.px), cy = Math.floor(G.player.py);
  for (const d of DIRS) {
    const door = doorAt(cx + d.dx, cy + d.dy);
    if (!door) continue;
    if (G.cells[cy][cx].walls[d.wall]) continue;
    if (G.keysHeld > 0) {
      G.keysHeld -= 1;
      door.open = true;
      G.score += 150;
      Sound.door();
      toast("🗝️ Bronze door unlocked! (+150)");
      updateHud();
    } else if (!door.warnedAt || G.elapsed - door.warnedAt > 2.5) {
      door.warnedAt = G.elapsed;
      Sound.bump();
      toast("🔒 Locked — find a golden key first");
    }
  }
}

function update(dt) {
  if (G.mode !== "playing") return;
  G.elapsed += dt;
  G.timeLeft -= dt;
  if (G.timeLeft <= 0) { G.timeLeft = 0; updateHud(); caught("time"); return; }

  /* player movement (continuous, wall-sliding) */
  const speed = 4.6; // cells per second
  let vx = 0, vy = 0;
  if (held.has("left")) vx -= 1;
  if (held.has("right")) vx += 1;
  if (held.has("up")) vy -= 1;
  if (held.has("down")) vy += 1;
  G.player.moving = !!(vx || vy);
  if (G.player.moving) {
    const len = Math.hypot(vx, vy); vx /= len; vy /= len;
    G.player.dir = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? "right" : "left") : (vy > 0 ? "down" : "up");
    const r = 0.30;
    const nx = G.player.px + vx * speed * dt;
    const ny = G.player.py + vy * speed * dt;
    if (canStand(nx, G.player.py, r)) G.player.px = nx;
    if (canStand(G.player.px, ny, r)) G.player.py = ny;
    // Corner assist: drift toward corridor centre on the cross axis.
    const assist = 2.2 * dt;
    if (vx && !vy) {
      const cy = Math.floor(G.player.py) + 0.5;
      const step = Math.max(-assist, Math.min(assist, cy - G.player.py));
      if (canStand(G.player.px, G.player.py + step, r)) G.player.py += step;
    }
    if (vy && !vx) {
      const cx = Math.floor(G.player.px) + 0.5;
      const step = Math.max(-assist, Math.min(assist, cx - G.player.px));
      if (canStand(G.player.px + step, G.player.py, r)) G.player.px += step;
    }
    G.player.stepT += dt;
    if (G.player.stepT > 0.27) { G.player.stepT = 0; Sound.step(); }
    markExplored();
    tryOpenDoorNear();
  }

  /* pickups & exit */
  const pcx = Math.floor(G.player.px), pcy = Math.floor(G.player.py);
  for (const k of G.keys) {
    if (!k.taken && k.x === pcx && k.y === pcy) {
      k.taken = true; G.keysHeld += 1; G.stats.keysFound += 1; G.score += 200;
      Sound.key();
      toast("🗝️ Golden key! (" + G.keysHeld + " held) +200");
      updateHud();
    }
  }
  for (const g of G.gems) {
    if (!g.taken && g.x === pcx && g.y === pcy) {
      g.taken = true; G.gemsGot += 1; G.stats.gemsFound += 1; G.score += 50;
      Sound.gem();
      updateHud();
    }
  }
  if (pcx === G.exit.x && pcy === G.exit.y) { levelWon(); return; }

  /* Minotaur: BFS shortest-path hunt, repathing twice a second.
     It can shoulder through locked doors (they slow it briefly). */
  const m = G.mino;
  if (m.stun > 0) m.stun -= dt;
  else {
    m.repath -= dt;
    if (m.repath <= 0) {
      m.repath = 0.45;
      const b = bfs(G.cells, G.cols, G.rows, Math.floor(m.px), Math.floor(m.py), null);
      m.path = (pathTo(b, pcx, pcy) || []).slice(1);
    }
    if (m.path.length) {
      const [tx, ty] = m.path[0];
      const gx = tx + 0.5, gy = ty + 0.5;
      const dx = gx - m.px, dy = gy - m.py;
      const dist = Math.hypot(dx, dy);
      let ms = diff().minoSpeed * (1 + (G.level - 1) * 0.06);
      const door = doorAt(tx, ty);
      if (door) ms *= 0.45; // forcing a bronze door takes effort
      if (dist < 0.06) m.path.shift();
      else {
        const step = Math.min(dist, ms * dt);
        m.px += (dx / dist) * step;
        m.py += (dy / dist) * step;
      }
    }
    if (Math.hypot(m.px - G.player.px, m.py - G.player.py) < 0.52) { caught("mino"); return; }
  }

  /* dread: heartbeat quickens as the Minotaur closes in */
  const minoDist = Math.hypot(m.px - G.player.px, m.py - G.player.py);
  G.dread = Math.max(0, Math.min(1, 1 - minoDist / 7));
  if (G.dread > 0.25) {
    G.heartT = (G.heartT || 0) - dt;
    if (G.heartT <= 0) { G.heartT = 1.15 - G.dread * 0.65; Sound.heartbeat(); }
  }

  /* pulse rings */
  for (const ring of G.rings) { ring.r += dt * 7; ring.alpha -= dt * 0.55; }
  G.rings = G.rings.filter((r) => r.alpha > 0);
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 30);
  updateHud();
}

function updateHud() {
  $("h-level").textContent = G.level;
  $("h-score").textContent = G.score;
  const found = G.keys.filter((k) => k.taken).length;
  $("h-keys").textContent = "🗝️ " + found + "/" + G.keysNeeded + (G.keysHeld ? " (" + G.keysHeld + " held)" : "");
  $("h-gems").textContent = "◆ " + G.gemsGot;
  const t = Math.max(0, Math.ceil(G.timeLeft));
  const timeEl = $("h-time");
  timeEl.textContent = Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
  timeEl.className = "v" + (t <= 15 && G.mode === "playing" ? " danger" : "");
  $("h-lives").textContent = "♥".repeat(Math.max(0, G.lives)) || "—";
  const cd = diff().pulseCd;
  const frac = G.mode === "playing" ? Math.min(1, Math.max(0, 1 - (G.pulseReadyAt - G.elapsed) / cd)) : 1;
  $("h-pulse").style.width = (frac * 100).toFixed(0) + "%";
}

/* ---------- rendering ---------- */
function draw(now) {
  const W = canvas.width, cs = G.cell;
  ctx.save();
  ctx.clearRect(0, 0, W, W);
  if (G.shake > 0) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  if (!G.cells) { ctx.restore(); return; }

  /* stone floor with per-cell tint variation (seeded by position) */
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    const h = ((x * 73856093) ^ (y * 19349663) ^ G.level * 83492791) >>> 0;
    const v = (h % 14) - 7;
    ctx.fillStyle = "rgb(" + (66 + v) + "," + (53 + v) + "," + (38 + v) + ")";
    ctx.fillRect(x * cs, y * cs, cs + 1, cs + 1);
    if (h % 5 === 0) { // a crack / pebble detail
      ctx.fillStyle = "rgba(0,0,0,.22)";
      ctx.fillRect(x * cs + cs * 0.2, y * cs + cs * 0.65, cs * 0.34, Math.max(1, cs * 0.045));
    }
  }
  /* entrance & exit */
  ctx.fillStyle = "rgba(87,217,197,.16)";
  ctx.fillRect(G.start.x * cs, G.start.y * cs, cs, cs);
  drawExit(now, cs);
  /* gems, keys, doors */
  for (const g of G.gems) if (!g.taken) drawGem(g, now, cs);
  for (const k of G.keys) if (!k.taken) drawKey(k, now, cs);
  for (const d of G.doors) drawDoor(d, cs);
  /* breadcrumbs: faint dots where the hero has walked */
  ctx.fillStyle = "rgba(243,231,207,.13)";
  for (const k of G.explored) {
    const [x, y] = k.split(",").map(Number);
    ctx.beginPath(); ctx.arc((x + 0.5) * cs, (y + 0.5) * cs, Math.max(1.2, cs * 0.05), 0, 7); ctx.fill();
  }
  /* walls: thick bronze-edged stone */
  ctx.lineCap = "square";
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    const c = G.cells[y][x];
    ctx.strokeStyle = "#171008";
    ctx.lineWidth = Math.max(3, cs * 0.20);
    ctx.beginPath();
    if (c.walls[0]) { ctx.moveTo(x * cs, y * cs); ctx.lineTo((x + 1) * cs, y * cs); }
    if (c.walls[3]) { ctx.moveTo(x * cs, y * cs); ctx.lineTo(x * cs, (y + 1) * cs); }
    if (y === G.rows - 1 && c.walls[2]) { ctx.moveTo(x * cs, (y + 1) * cs); ctx.lineTo((x + 1) * cs, (y + 1) * cs); }
    if (x === G.cols - 1 && c.walls[1]) { ctx.moveTo((x + 1) * cs, y * cs); ctx.lineTo((x + 1) * cs, (y + 1) * cs); }
    ctx.stroke();
    ctx.strokeStyle = "rgba(201,138,61,.5)";
    ctx.lineWidth = Math.max(1, cs * 0.045);
    ctx.beginPath();
    if (c.walls[0]) { ctx.moveTo(x * cs, y * cs - cs * 0.07); ctx.lineTo((x + 1) * cs, y * cs - cs * 0.07); }
    if (c.walls[3]) { ctx.moveTo(x * cs - cs * 0.07, y * cs); ctx.lineTo(x * cs - cs * 0.07, (y + 1) * cs); }
    ctx.stroke();
  }
  /* actors */
  drawMinotaur(now, cs);
  drawHero(now, cs);
  /* echo rings + marks */
  for (const ring of G.rings) {
    ctx.strokeStyle = "rgba(87,217,197," + Math.max(0, ring.alpha).toFixed(3) + ")";
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(ring.x * cs, ring.y * cs, ring.r * cs, 0, 7); ctx.stroke();
  }
  if (G.pulseFx && G.elapsed - G.pulseFx.started < 3.2) {
    const a = 1 - (G.elapsed - G.pulseFx.started) / 3.2;
    for (const mk of G.pulseFx.marks) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, a);
      ctx.strokeStyle = mk.color; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc((mk.x + 0.5) * cs, (mk.y + 0.5) * cs, cs * 0.62, 0, 7); ctx.stroke();
      ctx.font = Math.round(cs * 0.72) + "px serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(mk.label, (mk.x + 0.5) * cs, (mk.y + 0.5) * cs);
      ctx.restore();
    }
  }
  /* torch fog-of-war */
  if (!G.revealAll) {
    const px = G.player.px * cs, py = G.player.py * cs;
    const flicker = 1 + Math.sin(now / 130) * 0.03 + Math.sin(now / 47) * 0.02;
    /* the torch shrinks as the clock dies — hurry */
    const timeFrac = G.timeTotal ? Math.max(0, Math.min(1, G.timeLeft / G.timeTotal)) : 1;
    const torchScale = 0.72 + 0.28 * Math.min(1, timeFrac * 3);
    const radius = diff().torch * cs * flicker * torchScale;
    const grad = ctx.createRadialGradient(px, py, radius * 0.25, px, py, radius);
    grad.addColorStop(0, "rgba(5,3,1,0)");
    grad.addColorStop(0.55, "rgba(5,3,1,.10)");
    grad.addColorStop(0.85, "rgba(5,3,1,.66)");
    grad.addColorStop(1, "rgba(3,2,1,.93)");
    ctx.fillStyle = grad;
    ctx.fillRect(-20, -20, W + 40, W + 40);
    /* warm torch glow */
    const glow = ctx.createRadialGradient(px, py, 0, px, py, radius * 0.8);
    glow.addColorStop(0, "rgba(255,170,70,.20)");
    glow.addColorStop(1, "rgba(255,170,70,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
  }
  /* dread vignette: red edges pulse when the Minotaur is near */
  if (G.mode === "playing" && (G.dread || 0) > 0.15) {
    const a = (G.dread - 0.15) * (0.22 + 0.12 * Math.sin(now / 180));
    const vg = ctx.createRadialGradient(W / 2, W / 2, W * 0.32, W / 2, W / 2, W * 0.72);
    vg.addColorStop(0, "rgba(180,30,20,0)");
    vg.addColorStop(1, "rgba(180,30,20," + Math.max(0, a).toFixed(3) + ")");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, W);
  }
  ctx.restore();
  if (G.showMap) drawMinimap();
  if (G.toastUntil && performance.now() > G.toastUntil) { $("toast").hidden = true; G.toastUntil = 0; }
}

function drawExit(now, cs) {
  const cx = (G.exit.x + 0.5) * cs, cy = (G.exit.y + 0.5) * cs;
  const pulse = 1 + Math.sin(now / 300) * 0.12;
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cs * 0.55 * pulse);
  grad.addColorStop(0, "rgba(184,255,242,.95)");
  grad.addColorStop(0.5, "rgba(87,217,197,.55)");
  grad.addColorStop(1, "rgba(87,217,197,0)");
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(cx, cy, cs * 0.55 * pulse, 0, 7); ctx.fill();
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(now / 900);
  ctx.strokeStyle = "rgba(184,255,242,.9)"; ctx.lineWidth = Math.max(1.5, cs * 0.06);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath(); ctx.arc(0, 0, cs * 0.30, i * 2.1, i * 2.1 + 1.4); ctx.stroke();
  }
  ctx.restore();
  ctx.font = Math.round(cs * 0.5) + "px serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("✦", cx, cy);
}
function drawGem(g, now, cs) {
  const cx = (g.x + 0.5) * cs, cy = (g.y + 0.5) * cs + Math.sin(now / 400 + g.x + g.y) * cs * 0.05;
  const r = cs * 0.20;
  ctx.save();
  ctx.shadowColor = "rgba(87,217,197,.9)"; ctx.shadowBlur = cs * 0.35;
  ctx.fillStyle = "#57d9c5";
  ctx.beginPath();
  ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.72, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.72, cy);
  ctx.closePath(); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(255,255,255,.75)";
  ctx.beginPath(); ctx.arc(cx - r * 0.25, cy - r * 0.3, r * 0.22, 0, 7); ctx.fill();
  ctx.restore();
}
function drawKey(k, now, cs) {
  const cx = (k.x + 0.5) * cs, cy = (k.y + 0.5) * cs + Math.sin(now / 350 + k.x * 2) * cs * 0.06;
  ctx.save();
  ctx.shadowColor = "rgba(242,193,78,.95)"; ctx.shadowBlur = cs * 0.5;
  ctx.font = Math.round(cs * 0.78) + "px serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("🗝️", cx, cy);
  ctx.restore();
}
function drawDoor(d, cs) {
  const x = d.x * cs, y = d.y * cs;
  if (d.open) {
    ctx.fillStyle = "rgba(201,138,61,.18)";
    ctx.fillRect(x + cs * 0.08, y + cs * 0.08, cs * 0.84, cs * 0.84);
    ctx.strokeStyle = "rgba(201,138,61,.45)"; ctx.lineWidth = 1.5;
    ctx.strokeRect(x + cs * 0.08, y + cs * 0.08, cs * 0.84, cs * 0.84);
    return;
  }
  const grad = ctx.createLinearGradient(x, y, x + cs, y + cs);
  grad.addColorStop(0, "#8a5a22"); grad.addColorStop(0.5, "#c98a3d"); grad.addColorStop(1, "#7a4d1a");
  ctx.fillStyle = grad;
  ctx.fillRect(x + cs * 0.06, y + cs * 0.06, cs * 0.88, cs * 0.88);
  ctx.strokeStyle = "#3d2708"; ctx.lineWidth = Math.max(2, cs * 0.07);
  ctx.strokeRect(x + cs * 0.06, y + cs * 0.06, cs * 0.88, cs * 0.88);
  ctx.strokeStyle = "rgba(61,39,8,.65)"; ctx.lineWidth = Math.max(1, cs * 0.04);
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(x + (cs * i) / 4, y + cs * 0.08);
    ctx.lineTo(x + (cs * i) / 4, y + cs * 0.92);
    ctx.stroke();
  }
  ctx.font = Math.round(cs * 0.52) + "px serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText("🔒", x + cs / 2, y + cs / 2);
}
function drawHero(now, cs) {
  const x = G.player.px * cs, y = G.player.py * cs;
  const bob = G.player.moving ? Math.sin(now / 90) * cs * 0.045 : Math.sin(now / 500) * cs * 0.02;
  ctx.save();
  ctx.translate(x, y + bob);
  /* cloak */
  ctx.fillStyle = "#7a2e35";
  ctx.beginPath(); ctx.arc(0, cs * 0.10, cs * 0.30, 0, 7); ctx.fill();
  ctx.fillStyle = "#93383f";
  ctx.beginPath(); ctx.arc(0, cs * 0.02, cs * 0.27, 0, 7); ctx.fill();
  /* face */
  ctx.fillStyle = "#f2c99a";
  ctx.beginPath(); ctx.arc(0, -cs * 0.06, cs * 0.19, 0, 7); ctx.fill();
  /* hood */
  ctx.strokeStyle = "#5e2129"; ctx.lineWidth = Math.max(2, cs * 0.09);
  ctx.beginPath(); ctx.arc(0, -cs * 0.06, cs * 0.20, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
  /* eyes look toward movement */
  const look = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[G.player.dir] || [1, 0];
  ctx.fillStyle = "#241505";
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(look[0] * cs * 0.05 + s * cs * 0.07, -cs * 0.06 + look[1] * cs * 0.04, Math.max(1.2, cs * 0.028), 0, 7);
    ctx.fill();
  }
  /* torch in hand */
  const tx = cs * 0.30, ty = -cs * 0.02 + Math.sin(now / 110) * cs * 0.02;
  ctx.strokeStyle = "#6b4514"; ctx.lineWidth = Math.max(2, cs * 0.07);
  ctx.beginPath(); ctx.moveTo(tx - cs * 0.06, ty + cs * 0.18); ctx.lineTo(tx, ty); ctx.stroke();
  const flame = 1 + Math.sin(now / 70) * 0.18;
  const fg = ctx.createRadialGradient(tx, ty - cs * 0.10, 0, tx, ty - cs * 0.10, cs * 0.22 * flame);
  fg.addColorStop(0, "rgba(255,240,180,1)");
  fg.addColorStop(0.45, "rgba(255,150,50,.9)");
  fg.addColorStop(1, "rgba(255,90,20,0)");
  ctx.fillStyle = fg;
  ctx.beginPath(); ctx.arc(tx, ty - cs * 0.10, cs * 0.22 * flame, 0, 7); ctx.fill();
  ctx.restore();
}
function drawMinotaur(now, cs) {
  const x = G.mino.px * cs, y = G.mino.py * cs;
  const stomp = Math.sin(now / 160) * cs * 0.03;
  ctx.save();
  ctx.translate(x, y + stomp);
  /* shadow + body */
  ctx.fillStyle = "rgba(0,0,0,.4)";
  ctx.beginPath(); ctx.ellipse(0, cs * 0.34, cs * 0.34, cs * 0.12, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "#4a3220";
  ctx.beginPath(); ctx.arc(0, cs * 0.10, cs * 0.34, 0, 7); ctx.fill();
  ctx.fillStyle = "#5d4028";
  ctx.beginPath(); ctx.arc(0, cs * 0.02, cs * 0.30, 0, 7); ctx.fill();
  /* horns */
  ctx.strokeStyle = "#e8dcc0"; ctx.lineWidth = Math.max(2, cs * 0.08); ctx.lineCap = "round";
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * cs * 0.20, -cs * 0.22);
    ctx.quadraticCurveTo(s * cs * 0.44, -cs * 0.30, s * cs * 0.42, -cs * 0.52);
    ctx.stroke();
  }
  /* head + muzzle */
  ctx.fillStyle = "#6e4b2c";
  ctx.beginPath(); ctx.arc(0, -cs * 0.10, cs * 0.23, 0, 7); ctx.fill();
  ctx.fillStyle = "#8a6240";
  ctx.beginPath(); ctx.ellipse(0, cs * 0.04, cs * 0.15, cs * 0.11, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "#2b1a0c";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * cs * 0.06, cs * 0.03, Math.max(1.2, cs * 0.03), 0, 7); ctx.fill(); }
  /* glowing eyes — visible in the dark, fair warning */
  const near = Math.hypot(G.mino.px - G.player.px, G.mino.py - G.player.py) < diff().torch + 1.5;
  ctx.save();
  ctx.shadowColor = "rgba(255,60,40,.95)"; ctx.shadowBlur = near ? cs * 0.4 : cs * 0.15;
  ctx.fillStyle = "#ff4a38";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * cs * 0.09, -cs * 0.14, Math.max(1.6, cs * 0.04), 0, 7); ctx.fill(); }
  ctx.restore();
  if (G.mino.stun > 0) {
    ctx.font = Math.round(cs * 0.5) + "px serif";
    ctx.textAlign = "center";
    ctx.fillText("💤", cs * 0.34, -cs * 0.42);
  }
  ctx.restore();
}
function drawMinimap() {
  const size = Math.min(240, canvas.width * 0.34);
  const ox = canvas.width - size - 12, oy = 12;
  const mcs = size / G.cols;
  ctx.save();
  ctx.fillStyle = "rgba(16,11,6,.88)";
  ctx.strokeStyle = "rgba(201,138,61,.8)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(ox - 6, oy - 6, size + 12, size + 12, 10); ctx.fill(); ctx.stroke();
  for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
    if (!G.explored.has(cellKey(x, y)) && !G.revealAll) continue;
    ctx.fillStyle = "rgba(201,180,140,.30)";
    ctx.fillRect(ox + x * mcs, oy + y * mcs, mcs, mcs);
    const c = G.cells[y][x];
    ctx.strokeStyle = "rgba(20,14,8,.9)"; ctx.lineWidth = 1;
    ctx.beginPath();
    if (c.walls[0]) { ctx.moveTo(ox + x * mcs, oy + y * mcs); ctx.lineTo(ox + (x + 1) * mcs, oy + y * mcs); }
    if (c.walls[3]) { ctx.moveTo(ox + x * mcs, oy + y * mcs); ctx.lineTo(ox + x * mcs, oy + (y + 1) * mcs); }
    ctx.stroke();
  }
  const dot = (x, y, color, r) => {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(ox + (x + 0.5) * mcs, oy + (y + 0.5) * mcs, r, 0, 7); ctx.fill();
  };
  if (G.explored.has(cellKey(G.exit.x, G.exit.y))) dot(G.exit.x, G.exit.y, "#57d9c5", 3.5);
  for (const k of G.keys) if (!k.taken && G.explored.has(cellKey(k.x, k.y))) dot(k.x, k.y, "#f2c14e", 3);
  for (const d of G.doors) if (!d.open && G.explored.has(cellKey(d.x, d.y))) dot(d.x, d.y, "#c98a3d", 3);
  dot(Math.floor(G.player.px), Math.floor(G.player.py), "#ffffff", 3.5);
  ctx.fillStyle = "#c9b48c"; ctx.font = "11px Georgia,serif"; ctx.textAlign = "left";
  ctx.fillText("explored", ox, oy + size + 4);
  ctx.restore();
}

/* ---------- main loop ---------- */
let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  update(dt);
  draw(now);
  requestAnimationFrame(frame);
}

/* ---------- boot / title ---------- */
buildLevel(G.level);
G.lives = diff().lives;
updateHud();
showOverlay("🏺 Labyrinth of Echoes",
  "You are the torch-bearer in a labyrinth that rebuilds itself every level. " +
  "Find the <b>golden keys</b>, unlock the <b>bronze doors</b>, gather <b>echo-gems</b>, " +
  "and reach the glowing portal — before the clock dies, and before the <b>Minotaur</b> finds you.",
  "▶ Enter the labyrinth", null,
  "🗝️ keys open doors &nbsp;·&nbsp; ◎ Space = echo pulse &nbsp;·&nbsp; 🗺 M = minimap<br>" +
  "Each level: a bigger maze, more keys, a faster Minotaur.", true);
if (params.get("autostart") === "1") startRun();
if (params.get("map") === "1") G.showMap = true;
/* Small handle for automated play-testing / screenshots. */
window.__maze = { G, startRun, nextLevel, firePulse, buildLevel, held, bfs, pathTo };
requestAnimationFrame(frame);
