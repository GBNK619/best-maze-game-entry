/**
 * main.js — game loop and state for The Lantern Cartographer.
 *
 * You carry a lantern through a dark stone labyrinth. Fog hides uncharted
 * corridors; the side map fills in as you explore. Collect 3 brass seals on
 * each of 3 depths to unseal the glowing exit gate. Lantern oil drains and
 * braziers refill it; patrolling wardens send you back to the start with a
 * +10s penalty. The run is timed (tenths shown) and every step is counted.
 *
 * Controls: WASD/arrows or click-to-pathfind, M/Tab map, H/P/Esc pause,
 * R restart seed, N new seed, 0 mute, Enter/Space start.
 *
 * Deterministic screenshot poses: ?shot=start|play|map|end&seed=N renders a
 * frozen, fully-posed frame immediately on load. Plain ?seed=N is normal play.
 */

import {
  generateMaze,
  createExplored,
  revealAround,
  findPath,
  bfsDistances,
  isFloor,
  sameCell,
  exploredPercent,
  stepWarden,
  indexOf,
} from './maze.js';
import { renderGame, computeLayout, formatTime } from './render.js';
import { createAudio } from './audio.js';

const canvas = document.getElementById('game');
const statusEl = document.getElementById('status');
const ctx = canvas.getContext('2d');
const audio = createAudio();

const PLAYER_SPEED = 6.2; // tiles per second
const REVEAL_RADIUS = 3;
const CATCH_PENALTY_MS = 10000;
const SHOT_RENDER_NOW = 1234; // frozen clock: poses never depend on animation

const params = new URLSearchParams(window.location.search);
const shotParam = params.get('shot');
const shot = ['start', 'play', 'map', 'end'].includes(shotParam) ? shotParam : null;
const seedParam = Number.parseInt(params.get('seed'), 10);
const initialSeed = Number.isFinite(seedParam)
  ? Math.abs(seedParam)
  : (shot ? 7 : 1 + Math.floor(Math.random() * 999999));

const DIRECTION_KEYS = {
  KeyW: { dx: 0, dy: -1, name: 'up' },
  ArrowUp: { dx: 0, dy: -1, name: 'up' },
  KeyS: { dx: 0, dy: 1, name: 'down' },
  ArrowDown: { dx: 0, dy: 1, name: 'down' },
  KeyA: { dx: -1, dy: 0, name: 'left' },
  ArrowLeft: { dx: -1, dy: 0, name: 'left' },
  KeyD: { dx: 1, dy: 0, name: 'right' },
  ArrowRight: { dx: 1, dy: 0, name: 'right' },
};

const state = {
  mode: 'title',
  seed: initialSeed,
  depth: 1,
  maze: null,
  explored: null,
  player: { x: 1, y: 1, px: 1, py: 1, facing: 'down', moving: false },
  wardens: [],
  sealsCollected: 0,
  totalSeals: 0,
  gateOpen: false,
  oil: 100,
  timeMs: 0,
  steps: 0,
  catches: 0,
  message: '',
  messageUntil: 0,
  flashUntil: 0,
  finalStats: null,
  // Internal (not read by render.js):
  pathQueue: [],
  heldDirections: [],
  targetCell: null,
  depthMapPercents: [],
  transitionAt: 0,
  graceUntil: 0,
  stunUntil: 0,
  lowOilWarned: false,
  bumpAt: 0,
};

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

function showMessage(text, durationMs = 3400) {
  state.message = text;
  state.messageUntil = shot ? Infinity : performance.now() + durationMs;
  setStatus(text);
}

function loadDepth(depth) {
  const maze = generateMaze(state.seed, depth);
  state.depth = depth;
  state.maze = maze;
  state.explored = createExplored(maze);
  state.player = {
    x: maze.start.x, y: maze.start.y,
    px: maze.start.x, py: maze.start.y,
    facing: 'down', moving: false,
  };
  state.wardens = maze.wardens.map((warden) => ({
    ...warden,
    path: warden.path.map((cell) => ({ ...cell })),
    timer: warden.id * 0.13, // stagger patrol steps
  }));
  state.sealsCollected = 0;
  state.gateOpen = false;
  state.oil = 100;
  state.lowOilWarned = false;
  state.pathQueue = [];
  state.targetCell = null;
  state.heldDirections = [];
  revealAround(maze, state.explored, maze.start, REVEAL_RADIUS);
}

function setupRun(seed, mode) {
  state.seed = seed;
  state.timeMs = 0;
  state.steps = 0;
  state.catches = 0;
  state.totalSeals = 0;
  state.finalStats = null;
  state.depthMapPercents = [];
  state.message = '';
  state.messageUntil = 0;
  state.flashUntil = 0;
  loadDepth(1);
  state.mode = mode;
}

function startGame() {
  if (state.mode !== 'title') return;
  state.mode = 'playing';
  audio.unlock();
  audio.click();
  showMessage('Find 3 brass seals to unseal the gate. Mind the wardens.');
  canvas.focus();
}

function restartRun(newSeed) {
  const wasTitle = state.mode === 'title';
  setupRun(newSeed, wasTitle ? 'title' : 'playing');
  if (!wasTitle) {
    showMessage(`${state.maze.config.label} — find 3 brass seals.`);
  } else {
    setStatus('The Lantern Cartographer. Click or press Enter to begin.');
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(newSeed));
    url.searchParams.delete('shot');
    window.history.replaceState(null, '', url);
  } catch {
    // URL rewriting is a nicety; never let it break the game.
  }
}

/* ------------------------------------------------------------------ */
/* Movement                                                            */
/* ------------------------------------------------------------------ */

/**
 * Try to begin stepping in a direction. Returns true if a step started.
 * Walls bump; a sealed gate explains itself instead of opening.
 */
function tryStep(dx, dy, now) {
  if (state.targetCell || now < state.stunUntil) return false;
  const { player, maze } = state;
  if (dx > 0) player.facing = 'right';
  else if (dx < 0) player.facing = 'left';
  else if (dy > 0) player.facing = 'down';
  else if (dy < 0) player.facing = 'up';

  const nx = player.x + dx;
  const ny = player.y + dy;
  if (!isFloor(maze, nx, ny)) {
    if (now - state.bumpAt > 220) {
      state.bumpAt = now;
      audio.click();
    }
    return false;
  }
  if (sameCell({ x: nx, y: ny }, maze.exit) && !state.gateOpen) {
    const remaining = 3 - state.sealsCollected;
    showMessage(`The gate is sealed — ${remaining} brass seal${remaining === 1 ? '' : 's'} still to find.`);
    audio.warning();
    state.pathQueue = [];
    return false;
  }
  state.targetCell = { x: nx, y: ny };
  player.moving = true;
  return true;
}

/** Start the next queued/held step, if any. */
function startNextStep(now) {
  if (state.pathQueue.length > 0) {
    const next = state.pathQueue[0];
    const dx = Math.sign(next.x - state.player.x);
    const dy = Math.sign(next.y - state.player.y);
    if (tryStep(dx, dy, now)) {
      state.pathQueue.shift();
      return true;
    }
    state.pathQueue = []; // route blocked (e.g. sealed gate): stop cleanly
    return false;
  }
  const held = state.heldDirections[state.heldDirections.length - 1];
  if (held) return tryStep(held.dx, held.dy, now);
  return false;
}

function updateMovement(dt, now) {
  let remaining = PLAYER_SPEED * dt;
  while (remaining > 0 && state.mode === 'playing') {
    if (!state.targetCell) {
      if (!startNextStep(now)) break;
    }
    const { player, targetCell } = state;
    const dx = targetCell.x - player.px;
    const dy = targetCell.y - player.py;
    const distance = Math.hypot(dx, dy);
    if (distance <= remaining) {
      player.px = targetCell.x;
      player.py = targetCell.y;
      player.x = targetCell.x;
      player.y = targetCell.y;
      state.targetCell = null;
      player.moving = false;
      remaining -= distance;
      state.steps += 1;
      audio.step();
      onEnterCell(now);
    } else {
      player.px += (dx / distance) * remaining;
      player.py += (dy / distance) * remaining;
      remaining = 0;
    }
  }
  state.player.moving = Boolean(state.targetCell);
}

function onEnterCell(now) {
  const { maze, player } = state;
  revealAround(maze, state.explored, player, REVEAL_RADIUS);

  const seal = maze.seals.find((s) => !s.collected && sameCell(s, player));
  if (seal) {
    seal.collected = true;
    state.sealsCollected += 1;
    state.totalSeals += 1;
    audio.seal();
    if (state.sealsCollected >= 3) {
      state.gateOpen = true;
      audio.gate();
      showMessage('The third seal turns — the exit gate stands OPEN!');
    } else {
      showMessage(`Brass seal gathered (${state.sealsCollected}/3). The gate loosens…`);
    }
    return;
  }

  const brazier = maze.braziers.find((b) => !b.used && sameCell(b, player));
  if (brazier) {
    if (state.oil < 88) {
      brazier.used = true;
      state.oil = 100;
      state.lowOilWarned = false;
      audio.brazier();
      showMessage('You refill the lantern at the brazier. Oil full.');
    } else {
      showMessage('A brazier — your oil is nearly full, so you save it for later.');
    }
    return;
  }

  if (sameCell(player, maze.exit) && state.gateOpen) {
    completeDepth(now);
  }
}

function ratingFor(timeMs, catches, mapPercent) {
  if (timeMs <= 6 * 60 * 1000 && catches === 0) return 'Master Cartographer';
  if (timeMs <= 9 * 60 * 1000 && catches <= 2) return 'Lantern Cartographer';
  if (timeMs <= 13 * 60 * 1000) return 'Journeyman Mapmaker';
  if (mapPercent >= 85) return 'Thorough Scribe';
  return 'Wandering Scribe';
}

function completeDepth(now) {
  state.depthMapPercents.push(exploredPercent(state.maze, state.explored));
  state.pathQueue = [];
  state.targetCell = null;
  state.heldDirections = [];
  state.player.moving = false;

  if (state.depth < 3) {
    state.mode = 'depthComplete';
    state.transitionAt = now + 1900;
    audio.descend();
    setStatus(`Depth ${state.depth} charted. Descending…`);
  } else {
    state.mode = 'victory';
    const mapPercent = state.depthMapPercents.reduce((a, b) => a + b, 0)
      / state.depthMapPercents.length;
    state.finalStats = {
      timeMs: state.timeMs,
      steps: state.steps,
      mapPercent,
      totalSeals: state.totalSeals,
      catches: state.catches,
      rating: ratingFor(state.timeMs, state.catches, mapPercent),
    };
    audio.win();
    setStatus(`Victory! ${state.finalStats.rating}. Final time ${formatTime(state.timeMs)}, ${state.steps} steps.`);
  }
}

/* ------------------------------------------------------------------ */
/* Wardens, oil, timer                                                 */
/* ------------------------------------------------------------------ */

function updateWardens(dt, now) {
  for (const warden of state.wardens) {
    warden.timer += dt;
    const interval = 1 / warden.speed;
    while (warden.timer >= interval) {
      warden.timer -= interval;
      stepWarden(warden);
    }
    // Glide the rendered position toward the patrol cell.
    const dx = warden.x - warden.px;
    const dy = warden.y - warden.py;
    const distance = Math.hypot(dx, dy);
    const travel = warden.speed * dt;
    if (distance <= travel) {
      warden.px = warden.x;
      warden.py = warden.y;
    } else if (distance > 0) {
      warden.px += (dx / distance) * travel;
      warden.py += (dy / distance) * travel;
    }
  }

  // Proximity warning, then the catch itself.
  let nearest = Infinity;
  for (const warden of state.wardens) {
    const d = Math.hypot(warden.px - state.player.px, warden.py - state.player.py);
    nearest = Math.min(nearest, d);
  }
  if (nearest < 3 && now >= state.graceUntil) audio.warning();
  if (nearest < 0.55 && now >= state.graceUntil) caughtByWarden(now);
}

function caughtByWarden(now) {
  const { maze } = state;
  state.catches += 1;
  state.timeMs += CATCH_PENALTY_MS;
  state.flashUntil = now + 450;
  state.stunUntil = now + 700;
  state.graceUntil = now + 2500;
  state.pathQueue = [];
  state.targetCell = null;
  state.heldDirections = [];
  state.player = {
    x: maze.start.x, y: maze.start.y,
    px: maze.start.x, py: maze.start.y,
    facing: 'down', moving: false,
  };
  revealAround(maze, state.explored, maze.start, REVEAL_RADIUS);
  audio.caught();
  showMessage('A warden caught you! Back to the start — +10s. Seals kept.');
}

function updateOil(dt) {
  const drain = state.maze.config.oilDrainPerSecond;
  state.oil = Math.max(0, state.oil - drain * dt);
  if (state.oil <= 25 && !state.lowOilWarned) {
    state.lowOilWarned = true;
    audio.warning();
    showMessage('Lantern oil is low — find a brazier to refill!');
  }
  if (state.oil > 30) state.lowOilWarned = false;
}

function update(dt, now) {
  if (state.mode === 'depthComplete') {
    if (now >= state.transitionAt) {
      loadDepth(state.depth + 1);
      state.mode = 'playing';
      showMessage(`${state.maze.config.label} — find 3 brass seals.`);
    }
    return;
  }
  if (state.mode !== 'playing') return;

  state.timeMs += dt * 1000;
  updateMovement(dt, now);
  if (state.mode !== 'playing') return; // depth may have completed mid-step
  updateWardens(dt, now);
  updateOil(dt);
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

function toggleMap() {
  if (state.mode === 'playing') {
    state.mode = 'map';
    audio.click();
    setStatus(`Map open. ${Math.round(exploredPercent(state.maze, state.explored))}% charted.`);
  } else if (state.mode === 'map') {
    state.mode = 'playing';
    audio.click();
  }
}

function togglePause() {
  if (state.mode === 'playing') {
    state.mode = 'paused';
    state.heldDirections = [];
    audio.click();
    setStatus('Paused. Press H to resume.');
  } else if (state.mode === 'paused') {
    state.mode = 'playing';
    audio.click();
  }
}

window.addEventListener('keydown', (event) => {
  if (shot) return; // screenshot poses are frozen
  const code = event.code;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) {
    event.preventDefault();
  }
  audio.unlock();

  const direction = DIRECTION_KEYS[code];
  if (direction) {
    if (state.mode === 'playing' && !event.repeat) {
      state.pathQueue = []; // manual control cancels click-pathfinding
      if (!state.heldDirections.some((d) => d.name === direction.name)) {
        state.heldDirections.push(direction);
      }
    }
    return;
  }
  if (event.repeat) return;

  switch (code) {
    case 'Enter':
    case 'Space':
      if (state.mode === 'title') startGame();
      else if (state.mode === 'victory') restartRun(state.seed);
      break;
    case 'KeyM':
    case 'Tab':
      toggleMap();
      break;
    case 'KeyH':
    case 'KeyP':
      togglePause();
      break;
    case 'Escape':
      if (state.mode === 'map') toggleMap();
      else togglePause();
      break;
    case 'KeyR':
      restartRun(state.seed);
      break;
    case 'KeyN':
      restartRun(1 + Math.floor(Math.random() * 999999));
      break;
    case 'Digit0': {
      const muted = audio.toggleMute();
      showMessage(muted ? 'Sound muted. Press 0 to unmute.' : 'Sound on.');
      break;
    }
    default:
      break;
  }
});

window.addEventListener('keyup', (event) => {
  const direction = DIRECTION_KEYS[event.code];
  if (!direction) return;
  state.heldDirections = state.heldDirections.filter((d) => d.name !== direction.name);
});

window.addEventListener('blur', () => {
  state.heldDirections = [];
  if (!shot && state.mode === 'playing') togglePause();
});

canvas.addEventListener('pointerdown', (event) => {
  if (shot) return;
  audio.unlock();
  canvas.focus();

  if (state.mode === 'title') {
    startGame();
    return;
  }
  if (state.mode === 'paused') {
    togglePause();
    return;
  }
  if (state.mode === 'map') {
    toggleMap();
    return;
  }
  if (state.mode === 'victory') {
    restartRun(state.seed);
    return;
  }
  if (state.mode !== 'playing') return;

  // Click-to-pathfind: convert the click to a tile via the render layout.
  const rect = canvas.getBoundingClientRect();
  const clickX = event.clientX - rect.left;
  const clickY = event.clientY - rect.top;
  const layout = computeLayout(rect.width, rect.height, state.maze);
  const cellX = Math.floor((clickX - layout.board.x) / layout.tile);
  const cellY = Math.floor((clickY - layout.board.y) / layout.tile);
  if (!isFloor(state.maze, cellX, cellY)) return;

  let target = { x: cellX, y: cellY };
  if (sameCell(target, state.maze.exit) && !state.gateOpen) {
    // Walk to the gate's threshold and explain the seal requirement.
    const remaining = 3 - state.sealsCollected;
    showMessage(`The gate is sealed — ${remaining} brass seal${remaining === 1 ? '' : 's'} still to find.`);
    audio.warning();
    const neighbours = [
      { x: target.x + 1, y: target.y }, { x: target.x - 1, y: target.y },
      { x: target.x, y: target.y + 1 }, { x: target.x, y: target.y - 1 },
    ].filter((c) => isFloor(state.maze, c.x, c.y) && !sameCell(c, state.maze.exit));
    if (neighbours.length === 0) return;
    target = neighbours[0];
  }

  const origin = state.targetCell || { x: state.player.x, y: state.player.y };
  if (sameCell(origin, target)) {
    state.pathQueue = [];
    return;
  }
  const path = findPath(state.maze, origin, target);
  if (!path || path.length < 2) {
    showMessage('No corridor leads there from here.');
    return;
  }
  state.pathQueue = path.slice(1);
  audio.click();
});

/* ------------------------------------------------------------------ */
/* Screenshot poses (deterministic, rendered immediately)              */
/* ------------------------------------------------------------------ */

/** Reveal along the solution route until roughly `targetPercent` is charted. */
function preExplore(targetPercent) {
  const route = state.maze.solutionPath;
  let stopIndex = 0;
  for (let i = 0; i < route.length; i += 1) {
    revealAround(state.maze, state.explored, route[i], REVEAL_RADIUS);
    stopIndex = i;
    if (exploredPercent(state.maze, state.explored) >= targetPercent) break;
  }
  const cell = route[stopIndex];
  const next = route[Math.min(route.length - 1, stopIndex + 1)];
  state.player = {
    x: cell.x, y: cell.y, px: cell.x, py: cell.y,
    facing: next.x > cell.x ? 'right' : next.x < cell.x ? 'left' : next.y > cell.y ? 'down' : 'up',
    moving: false,
  };
  return stopIndex;
}

function collectSealsForPose(count) {
  state.maze.seals.forEach((seal, i) => {
    seal.collected = i < count;
  });
  state.sealsCollected = count;
  state.totalSeals = count;
  state.gateOpen = count >= 3;
}

/** Park a warden on a charted cell a few steps from the player, for the pose. */
function poseWardenNear(wardenIndex, desiredDistance) {
  const distances = bfsDistances(state.maze, state.player);
  const candidates = [];
  for (let y = 0; y < state.maze.height; y += 1) {
    for (let x = 0; x < state.maze.width; x += 1) {
      if (distances[indexOf(state.maze.width, x, y)] !== desiredDistance) continue;
      if (!state.explored[indexOf(state.maze.width, x, y)]) continue;
      if (sameCell({ x, y }, state.maze.exit)) continue;
      candidates.push({ x, y });
    }
  }
  if (candidates.length === 0 || !state.wardens[wardenIndex]) return;
  const cell = candidates[Math.floor(candidates.length / 2)];
  const warden = state.wardens[wardenIndex];
  warden.x = cell.x;
  warden.y = cell.y;
  warden.px = cell.x;
  warden.py = cell.y;
  warden.path = [cell, { x: state.player.x, y: state.player.y }];
  warden.pathIndex = 0;
  warden.facing = cell.x > state.player.x ? 'left' : 'right';
}

function applyShotPose() {
  setupRun(initialSeed, 'title');

  if (shot === 'start') {
    preExplore(46);
    collectSealsForPose(2);
    poseWardenNear(0, 5);
    poseWardenNear(1, 8);
    state.mode = 'title';
    state.timeMs = 83400; // 01:23.4
    state.steps = 148;
    state.oil = 68;
    setStatus('The Lantern Cartographer. Find 3 brass seals. Unseal the gate. Map the dark.');
  } else if (shot === 'play') {
    preExplore(54);
    collectSealsForPose(2);
    poseWardenNear(0, 4);
    poseWardenNear(1, 9);
    state.mode = 'playing';
    state.timeMs = 107200; // 01:47.2
    state.steps = 176;
    state.oil = 54;
    showMessage('Two seals gathered — one remains. A warden patrols nearby…');
  } else if (shot === 'map') {
    preExplore(60);
    collectSealsForPose(2);
    poseWardenNear(0, 6);
    state.mode = 'map';
    state.timeMs = 125800; // 02:05.8
    state.steps = 203;
    state.oil = 61;
    setStatus("Cartographer's map open.");
  } else if (shot === 'end') {
    loadDepth(3);
    preExplore(78);
    collectSealsForPose(3);
    state.totalSeals = 9;
    state.player = {
      x: state.maze.exit.x, y: state.maze.exit.y,
      px: state.maze.exit.x, py: state.maze.exit.y,
      facing: 'down', moving: false,
    };
    revealAround(state.maze, state.explored, state.maze.exit, REVEAL_RADIUS);
    state.mode = 'victory';
    state.timeMs = 358300; // 05:58.3
    state.steps = 612;
    state.catches = 0;
    state.oil = 43;
    state.depthMapPercents = [68, 71, 78];
    state.finalStats = {
      timeMs: state.timeMs,
      steps: state.steps,
      mapPercent: 72,
      totalSeals: 9,
      catches: 0,
      rating: 'Master Cartographer',
    };
    setStatus('Victory! Master Cartographer.');
  }
}

/* ------------------------------------------------------------------ */
/* Canvas sizing and the frame loop                                    */
/* ------------------------------------------------------------------ */

let cssWidth = window.innerWidth;
let cssHeight = window.innerHeight;
let pixelRatio = 1;

function resize() {
  cssWidth = window.innerWidth;
  cssHeight = window.innerHeight;
  pixelRatio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cssWidth * pixelRatio);
  canvas.height = Math.round(cssHeight * pixelRatio);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
}

function draw(now) {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  renderGame(ctx, cssWidth, cssHeight, state, shot ? SHOT_RENDER_NOW : now);
}

window.addEventListener('resize', () => {
  resize();
  draw(performance.now());
});

if (shot) {
  applyShotPose();
} else {
  setupRun(initialSeed, 'title');
  setStatus('The Lantern Cartographer. Click or press Enter to begin.');
}
resize();
draw(performance.now()); // first frame immediately, no interaction needed
canvas.focus();

let lastFrameAt = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
  lastFrameAt = now;
  if (!shot) update(dt, now);
  draw(now);
  window.requestAnimationFrame(frame);
}
window.requestAnimationFrame(frame);
