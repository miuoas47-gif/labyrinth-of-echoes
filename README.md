# labyrinth-of-echoes

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/miuoas47-gif/labyrinth-of-echoes/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/miuoas47-gif/labyrinth-of-echoes/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

**Labyrinth of Echoes** — a torchlit maze game. You are the torch-bearer in a
labyrinth that rebuilds itself every level: find the golden keys, unlock the
bronze doors barring the way to the glowing exit portal, gather echo-gems,
and outrun the Minotaur, who knows the maze and hunts by the shortest path.

![Title screen](screenshots/title.png)

## Run it

```sh
node main.ts        # materialises the game into $MAKEFUN_OUTPUT_DIR or ./out
# then open index.html in that directory in any modern browser
```

Or simply open `index.html` from this repository — the game is a single-page
canvas app with no dependencies and works offline.

## How to play

- **Move** with WASD / arrow keys, swipe on touch screens, or the on-screen pad.
- **Find every golden key 🗝️.** Each key unlocks one bronze door on the way
  to the exit. Doors are placed on the solution path and loop corridors are
  generated so they can never bypass a locked door — the keys are mandatory.
- **Stay in the light.** Your torch reveals only nearby corridors, and it
  shrinks as the clock dies. Press **M** for a minimap of explored ground.
- **Listen for echoes.** Press **Space** to fire an echo pulse: it rings the
  nearest key, the exit portal and the Minotaur, then recharges.
- **Outrun the Minotaur 🐂.** It repaths twice a second along the shortest
  route, shoulders through locked doors (slowly), and its glowing eyes and
  your quickening heartbeat warn you when it is close. Three lives per run.
- **Beat the clock.** Echo-gems ◆, unlocked doors, leftover seconds and level
  bonuses feed your score. Each level is a larger maze (15×15 growing to
  35×35) with more keys and a faster Minotaur.

![Torchlit gameplay](screenshots/gameplay.png)

## Features

- Seeded procedural mazes (recursive backtracker + validated loop corridors);
  the same seed always builds the same labyrinth — share one with
  `?seed=1234&level=3`.
- Keys & locked bronze doors, collectible echo-gems, exit portal, timer,
  lives, score, level progression, win / caught / game-over screens.
- Fog-of-war torch with flicker, explored-area minimap, echo pulse with
  target markers, dread vignette + heartbeat as the Minotaur closes in.
- Three difficulties (Wanderer / Hero / Legend), pause (**P**), restart
  (**R**), mute (**N**), WebAudio sound effects synthesised in code — no
  audio assets.
- Smooth continuous movement with wall-sliding and corner assist, animated
  canvas rendering (hero, torch flame, Minotaur, portal, gems, keys).
- `main.ts` runs on Node 22 with no arguments, exits 0, and produces
  byte-identical output across runs, including from a read-only repo dir.

![Echo pulse and minimap](screenshots/keys.png)

![Escaped a level](screenshots/win.png)

## Files

| File | What it is |
| --- | --- |
| `main.ts` | Node 22 entrypoint: writes the game to the output dir, prints how to play + a seeded sample maze |
| `index.html` | Page shell: HUD, overlay screens, controls, how-to-play |
| `game.js` | The whole game: generation, AI, input, audio, rendering |
| `style.css` | Torchlit stone-and-bronze theme |
| `screenshots/` | Real captures of the game running in headless Chromium |

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
