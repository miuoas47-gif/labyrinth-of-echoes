// Labyrinth of Echoes — Node entrypoint (Node 22+, no dependencies).
//
// Run with no arguments:  node main.ts
// It deterministically materialises the browser game (index.html,
// game.js, style.css) into $MAKEFUN_OUTPUT_DIR when that variable is
// set, otherwise into ./out next to the current working directory,
// and prints how to play plus a seeded sample labyrinth. Output is
// byte-identical across runs: no clocks, no unseeded randomness,
// no network. Works with a read-only repository directory.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here: string = dirname(fileURLToPath(import.meta.url));
const outDir: string = resolve(process.env.MAKEFUN_OUTPUT_DIR || join(process.cwd(), "out"));
mkdirSync(outDir, { recursive: true });

const GAME_FILES: string[] = ["index.html", "game.js", "style.css"];
const written: string[] = [];
for (const name of GAME_FILES) {
  const src: string = join(here, name);
  const dst: string = join(outDir, name);
  if (existsSync(src)) {
    // Copy bytes verbatim so the materialised game matches the repo.
    writeFileSync(dst, readFileSync(src));
  } else {
    // Fallback if only main.ts was shipped: a self-contained notice
    // page (still deterministic) pointing at the full game files.
    writeFileSync(dst, fallbackFile(name), "utf8");
  }
  written.push(name);
}

function fallbackFile(name: string): string {
  if (name === "index.html") {
    return [
      "<!DOCTYPE html>",
      '<html lang="en"><head><meta charset="utf-8">',
      "<title>Labyrinth of Echoes</title></head><body>",
      "<h1>Labyrinth of Echoes</h1>",
      "<p>The full game ships as index.html + game.js + style.css in the",
      "repository; run <code>node main.ts</code> from the repository root",
      "to materialise all three files, then open index.html.</p>",
      "</body></html>",
      "",
    ].join("\n");
  }
  return "/* Labyrinth of Echoes: see the repository copy of " + name + ". */\n";
}

/* ---- seeded sample labyrinth (same algorithm family as game.js) ---- */
function mulberry32(seed: number): () => number {
  let a: number = seed >>> 0;
  return function (): number {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t: number = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Cell { walls: boolean[]; seen: boolean }

function sampleMaze(cols: number, rows: number, seed: number): string {
  const rng: () => number = mulberry32(seed);
  const cells: Cell[][] = [];
  for (let y = 0; y < rows; y++) {
    const row: Cell[] = [];
    for (let x = 0; x < cols; x++) row.push({ walls: [true, true, true, true], seen: false });
    cells.push(row);
  }
  const dirs: { dx: number; dy: number; wall: number; opp: number }[] = [
    { dx: 0, dy: -1, wall: 0, opp: 2 },
    { dx: 1, dy: 0, wall: 1, opp: 3 },
    { dx: 0, dy: 1, wall: 2, opp: 0 },
    { dx: -1, dy: 0, wall: 3, opp: 1 },
  ];
  const stack: { x: number; y: number }[] = [{ x: 0, y: 0 }];
  cells[0][0].seen = true;
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options: { d: (typeof dirs)[number]; x: number; y: number }[] = [];
    for (const d of dirs) {
      const nx = cur.x + d.dx, ny = cur.y + d.dy;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !cells[ny][nx].seen) {
        options.push({ d, x: nx, y: ny });
      }
    }
    if (!options.length) { stack.pop(); continue; }
    const pick = options[Math.floor(rng() * options.length)];
    cells[cur.y][cur.x].walls[pick.d.wall] = false;
    cells[pick.y][pick.x].walls[pick.d.opp] = false;
    cells[pick.y][pick.x].seen = true;
    stack.push({ x: pick.x, y: pick.y });
  }
  // ASCII rendering: S = entrance, X = far corner exit.
  const lines: string[] = [];
  for (let y = 0; y < rows; y++) {
    let top = "", mid = "";
    for (let x = 0; x < cols; x++) {
      top += "+" + (cells[y][x].walls[0] ? "---" : "   ");
      const mark: string = x === 0 && y === 0 ? " S " : x === cols - 1 && y === rows - 1 ? " X " : "   ";
      mid += (cells[y][x].walls[3] ? "|" : " ") + mark;
    }
    lines.push(top + "+");
    lines.push(mid + "|");
  }
  lines.push("+" + "---+".repeat(cols));
  return lines.join("\n");
}

const lines: string[] = [
  "Labyrinth of Echoes — a torchlit maze game",
  "==========================================",
  "",
  "Wrote the game to the output directory:",
  ...written.map((n) => "  " + n),
  "",
  "Play it: open index.html in that directory in any modern browser",
  "(or serve the directory, e.g. `python3 -m http.server`).",
  "",
  "How to play",
  "-----------",
  "- Move with WASD / arrow keys, swipe, or the on-screen pad.",
  "- Find every golden key; each key unlocks one bronze door on the",
  "  way to the glowing exit portal.",
  "- Your torch reveals only nearby corridors. Press M for a minimap",
  "  of explored ground, Space for an echo pulse that rings the",
  "  nearest key, the exit and the Minotaur.",
  "- The Minotaur hunts by the shortest path. Three lives, one clock,",
  "  echo-gems for score; every level is a larger, darker labyrinth.",
  "- Mazes are seeded: ?seed=1234&level=3 replays a known labyrinth.",
  "",
  "Seeded sample labyrinth (seed 20261212, S = entrance, X = exit):",
  "",
  sampleMaze(15, 11, 20261212),
  "",
  "Good luck, torch-bearer. Mind the horns.",
];
console.log(lines.join("\n"));
