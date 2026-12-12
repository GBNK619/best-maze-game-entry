# best-maze-game-entry

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/GBNK619/best-maze-game-entry/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/GBNK619/best-maze-game-entry/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

## The Lantern Cartographer

You carry a lantern through a dark stone labyrinth, charting corridors as you
go. Fog hides everything you have not visited, and the cartographer's map in
the side panel fills in with every corridor you explore. On each of the three
depths, three brass seals are hidden in the dark — gather all three to unseal
the glowing teal exit gate, then step through to descend. Your lantern oil
drains as you walk (braziers refill it), and hooded wardens patrol the
corridors: if one catches you, you are sent back to the depth's start with a
+10 second penalty, keeping any seals you already found.

Every run is timed to the tenth of a second and every step is counted, so a
clean, well-charted descent earns the title of Master Cartographer. Mazes are
generated procedurally from a seed — the same seed always builds the same
labyrinth, so runs can be replayed and raced.

### Features

- **Procedural labyrinths** — recursive-backtracker generation with braided
  loops, three growing depths (23×15, 27×17, 31×19), deterministic per seed.
- **Fog and a filling map** — a lantern-lit viewport, a live minimap in the
  side panel, and a full-screen cartographer's map (M / Tab) showing charted
  corridors, seals, braziers, wardens, and the exit.
- **A marked exit worth finding** — the teal gate glows through the fog with
  chains and three seal pips that fill as you gather seals.
- **Timed, counted runs** — big MM:SS.t timer, step counter, map percentage,
  oil gauge, catch penalties, and a final rating.
- **Keyboard and mouse** — WASD/arrows with smooth tile-step movement, or
  click any corridor to pathfind there.
- **Synthesized sound** — footsteps, seal chimes, gate unsealing, warden
  warnings, and a victory arpeggio, all generated with WebAudio. No audio
  files.
- **Fully offline static game** — plain HTML/CSS/JavaScript modules, no
  network calls, no external assets or fonts.

### How to play

| Input | Action |
| --- | --- |
| Enter / Space / click | Start |
| WASD / Arrow keys | Walk (hold to keep moving) |
| Mouse click | Pathfind to a corridor |
| M / Tab | Open/close the full map |
| H / P / Esc | Pause / help |
| R | Restart the same seed |
| N | New random seed |
| 0 | Mute / unmute sound |

Collect 3 brass seals per depth, step through the unsealed gate, and chart
all three depths. Watch your oil — when it runs low the lantern light
shrinks, and braziers are the only refill. Oil never fully strands you: an
empty lantern still leaves a small pool of light to find your way.

Add `?seed=N` to the URL to play a specific labyrinth. The screenshot poses
used for this entry are `?shot=start|play|map|end&seed=7`.

### How to run

Serve the `game/` folder with any static file server and open it in a
browser, for example:

```sh
cd game
python3 -m http.server 8000
# then open http://localhost:8000/
```

The repository root also contains `main.ts`, the make.fun entry point, which
can be run with Node to build the submission dossier:

```sh
node main.ts
```

### Source layout

- `game/index.html` — page shell: full-viewport canvas and status line.
- `game/src/main.js` — game loop, state, input, wardens, oil, screenshot poses.
- `game/src/render.js` — all canvas drawing: maze, lantern glow, fog, side
  panel HUD, minimap, and overlays.
- `game/src/maze.js` — deterministic maze generation, placement, BFS
  pathfinding, and fog-of-war helpers.
- `game/src/rng.js` — seeded RNG (mulberry32) and shuffle helpers.
- `game/src/audio.js` — tiny WebAudio synth; no audio files.
- `main.ts`, `vendor/makefun-game.ts` — make.fun kit entry point.
- `screenshots/` — entry screenshots; `shots.json` lists the poses.
- `STRATEGY.md` — design rationale for this entry.

## License

MIT — see [LICENSE](LICENSE).

<sub>Entered on [make.fun](https://make.fun/?ref=7f0qee22&utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
