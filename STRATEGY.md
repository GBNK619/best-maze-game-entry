# Strategy — The Lantern Cartographer

Entry for make.fun's "Make the best maze game" bounty
(`best-maze-game-20261212-1200`).

## Concept

A maze game where exploration itself is the reward: you are a cartographer
with a lantern in a dark stone labyrinth. Unexplored corridors are fog, the
side-panel map fills in as you walk, three brass seals per depth unseal a
glowing exit gate, lantern oil drains and braziers refill it, and patrolling
wardens add pressure without combat. Three depths of growing size give a
complete run with a beginning, escalation, and a rated victory screen.

The theme was chosen because it makes every required maze-game element
diegetic: fog explains why the map fills in, seals explain why you cannot
just run to the exit, oil explains why you cannot dawdle, and wardens explain
why loops in the maze matter.

## Cover-first design

The entry is judged from screenshots, so the 1280×800 frame is designed as a
cover first and a HUD second:

- **Left ~880px: the maze.** Stone walls with per-tile shade variation,
  slate floors, a warm radial lantern glow around a readable hooded
  cartographer, fog silhouettes over uncharted corridors, a teal exit gate
  that glows through the fog with chains and seal pips, glowing brass seals,
  flaming braziers, and pale-masked wardens. The maze is always visible,
  even on the title screen — the title is a banner over the top, never a
  full-screen menu hiding the game.
- **Right ~400px: parchment panel.** Giant two-line title, Depth 1/3, a big
  MM:SS.t timer, steps, seal icons with 2/3 count, map percentage, an oil
  bar, an EXIT: SEALED/OPEN pill, the filling minimap, and the controls —
  all in large, high-contrast type that survives thumbnail size.
- **Four deterministic poses** (`?shot=start|play|map|end&seed=7`) pose the
  real game state — pre-explored map, two seals collected, a warden nearby,
  the full parchment map overlay, and the victory card — so every screenshot
  shows dense, representative gameplay instead of an empty first frame.

## How each bounty requirement is met

- **Visible maze** — the labyrinth fills the left of the screen in every
  state, including title, pause, and victory (dimmed behind cards, never
  replaced by a menu).
- **Marked exit worth finding** — the teal gate glows through fog, is marked
  with a diamond on both maps, shows chains plus three seal pips while
  sealed, and opens in a burst of light once the seals are gathered. Seals
  are placed in distant dead ends so reaching the exit requires real
  exploration, not a straight dash.
- **Map that fills as you go** — fog-of-war reveal around the lantern charts
  floor and bordering walls; the panel minimap and the full-screen
  cartographer's map (M/Tab) draw charted corridors in, track map
  percentage, and reveal seals, braziers, and wardens once charted.
- **Timed and counted run** — the timer runs during play with tenths shown,
  steps are counted per tile, catches add a visible +10s penalty, and the
  victory card reports final time, steps, average map charted, seals,
  catches, seed, and a rating (Master Cartographer down to Wandering
  Scribe).
- **Keyboard and mouse** — WASD/arrows with smooth interpolated tile-step
  movement (hold to keep walking); clicking any reachable corridor BFS-
  pathfinds and walks there; a key press cancels the route. M/Tab map,
  H/P/Esc pause/help, R restart seed, N new seed, 0 mute.
- **Offline static files** — plain HTML/CSS/JS modules under `game/`, canvas
  rendering, WebAudio-synthesized sound, system fonts only. No network
  calls, no external assets, no build step.

## Gameplay tuning choices

- **Braided mazes** (some dead-end walls knocked through) create loops, so a
  warden in your corridor can be dodged instead of guaranteeing a catch.
- **Wardens patrol fixed corridor routes** away from the start, warn with a
  low pulse when near, and on a catch return you to the start keeping your
  seals — pressure with a time cost, never a run-ender.
- **Oil is pressure, not a fail state**: it drains slowly, braziers refill
  it once each, low oil shrinks the light and warns, and an empty lantern
  still leaves a small playable pool of light.
- **Deterministic seeds** make runs replayable and races fair, and make the
  screenshot poses reproducible.

## Technical notes

- `game/src/maze.js` is pure and deterministic: recursive-backtracker
  carving, braiding, BFS distances/pathfinding, and placement of the exit
  (farthest from start), three seals (distant dead ends, spaced), two
  braziers (near the solution route), and three warden patrols.
- `game/src/render.js` owns all drawing and the layout geometry, which
  `main.js` reuses for mouse hit-testing so clicks match pixels.
- `game/src/audio.js` synthesizes every sound with oscillators and filtered
  noise; the AudioContext is created lazily on the first user gesture.
- Accessibility: an `aria-live` status line narrates objectives, pickups,
  warnings, and results; the canvas is focusable with control instructions
  in its label.
Validation: dossier builds locally (MAKEFUN_OUTPUT_DIR), 4 screenshots 1280x800 under 256KiB, poses start/play/map/end seed 7.
