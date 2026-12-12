/**
 * render.js — all canvas drawing for The Lantern Cartographer.
 *
 * Layout is cover-first: at 1280x800 the maze viewport takes the left
 * ~880px and a parchment side panel (~400px) carries the giant title, timer,
 * steps, seals, oil, exit state, the filling minimap, and controls — all
 * legible at thumbnail size.
 *
 * This module only reads state; main.js owns and mutates it.
 * State shape consumed here:
 * {
 *   mode: 'title'|'playing'|'map'|'paused'|'depthComplete'|'victory',
 *   seed, depth, maze, explored: Uint8Array,
 *   player: {x,y,px,py,facing}, wardens: [...],
 *   sealsCollected, totalSeals, gateOpen, oil (0..100),
 *   timeMs, steps, catches, message, messageUntil, flashUntil,
 *   finalStats: null | {timeMs, steps, mapPercent, totalSeals, catches, rating},
 * }
 */

import { TILE, indexOf, exploredPercent } from './maze.js';
import { hashSeed } from './rng.js';

const SERIF = 'Georgia, "Iowan Old Style", "Times New Roman", serif';
const SANS = 'Arial, Helvetica, sans-serif';
const MONO = '"Courier New", Courier, monospace';

const COLORS = {
  bg: '#07090d',
  ink: '#2a2013',
  inkDim: '#5d4c2e',
  parchment: '#e7d3a4',
  parchmentDeep: '#cdb37e',
  gold: '#d8b26a',
  brass: '#e0a83c',
  teal: '#2fd8c4',
  tealDeep: '#0f766e',
  danger: '#e5484d',
  cream: '#f4ead2',
};

/** Format milliseconds as MM:SS.t (tenths, as the HUD promises). */
export function formatTime(ms) {
  const totalTenths = Math.max(0, Math.floor(ms / 100));
  const minutes = Math.floor(totalTenths / 600);
  const seconds = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return `${mm}:${ss}.${tenths}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute viewport/panel/board geometry. main.js uses the same layout for
 * mouse hit-testing, so clicks always land on the tile the player sees.
 */
export function computeLayout(width, height, maze) {
  const side = width >= 900;
  const panelWidth = side ? Math.round(clamp(width * 0.3125, 320, 420)) : width;
  const panelHeight = side ? height : Math.round(Math.min(260, height * 0.36));
  const viewport = side
    ? { x: 0, y: 0, w: width - panelWidth, h: height }
    : { x: 0, y: 0, w: width, h: height - panelHeight };
  const panel = side
    ? { x: width - panelWidth, y: 0, w: panelWidth, h: height }
    : { x: 0, y: height - panelHeight, w: width, h: panelHeight };

  const pad = 20;
  const tile = Math.max(8, Math.floor(Math.min(
    (viewport.w - pad * 2) / maze.width,
    (viewport.h - pad * 2) / maze.height,
  )));
  const boardW = tile * maze.width;
  const boardH = tile * maze.height;
  const board = {
    x: Math.round(viewport.x + (viewport.w - boardW) / 2),
    y: Math.round(viewport.y + (viewport.h - boardH) / 2),
    w: boardW,
    h: boardH,
  };
  return { width, height, side, viewport, panel, board, tile };
}

/** Pixel centre of a tile (accepts fractional px/py for smooth motion). */
function tileCenter(layout, tx, ty) {
  return {
    x: layout.board.x + (tx + 0.5) * layout.tile,
    y: layout.board.y + (ty + 0.5) * layout.tile,
  };
}

/* Small drawing helpers -------------------------------------------------- */

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function fillRoundRect(ctx, x, y, w, h, r, fill) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(ctx, x, y, w, h, r, stroke, lineWidth = 1) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function circle(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawText(ctx, text, x, y, {
  font, color, align = 'left', baseline = 'alphabetic',
} = {}) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, x, y);
}

/** Deterministic per-tile variation so stonework is stable between frames. */
function tileHash(seed, x, y, salt = '') {
  return hashSeed(`${seed}:${salt}:${x},${y}`);
}

/* Main entry -------------------------------------------------------------- */

/**
 * Draw one frame.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width CSS pixel width
 * @param {number} height CSS pixel height
 * @param {object} state game state owned by main.js
 * @param {number} now millisecond clock for flicker/pulse animation
 */
export function renderGame(ctx, width, height, state, now) {
  const layout = computeLayout(width, height, state.maze);
  ctx.save();
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);

  drawViewport(ctx, layout, state, now);
  drawPanel(ctx, layout, state, now);

  if (state.flashUntil > now) {
    const alpha = clamp((state.flashUntil - now) / 450, 0, 1) * 0.4;
    ctx.fillStyle = `rgba(180, 30, 40, ${alpha})`;
    ctx.fillRect(layout.viewport.x, layout.viewport.y, layout.viewport.w, layout.viewport.h);
  }

  if (state.mode === 'title') drawTitleOverlay(ctx, layout, state, now);
  if (state.mode === 'map') drawMapOverlay(ctx, layout, state);
  if (state.mode === 'paused') drawPauseOverlay(ctx, layout, state);
  if (state.mode === 'depthComplete') drawDepthOverlay(ctx, layout, state);
  if (state.mode === 'victory') drawVictoryOverlay(ctx, layout, state);

  ctx.restore();
  return layout;
}

/* Maze viewport ----------------------------------------------------------- */

function drawViewport(ctx, layout, state, now) {
  const { viewport, board, tile } = layout;
  const { maze } = state;

  // Backdrop: deep blue-black stone with a soft centre light.
  const backdrop = ctx.createRadialGradient(
    viewport.x + viewport.w / 2, viewport.y + viewport.h / 2, 60,
    viewport.x + viewport.w / 2, viewport.y + viewport.h / 2, viewport.w * 0.75,
  );
  backdrop.addColorStop(0, '#141a26');
  backdrop.addColorStop(0.6, '#0b0f18');
  backdrop.addColorStop(1, '#05070b');
  ctx.fillStyle = backdrop;
  ctx.fillRect(viewport.x, viewport.y, viewport.w, viewport.h);

  // Header / footer captions fill the letterbox around the board.
  if (state.mode !== 'title') {
    drawText(ctx, maze.config.label.toUpperCase(), viewport.x + viewport.w / 2, board.y - 34, {
      font: `700 21px ${SERIF}`, color: '#cbbd93', align: 'center',
    });
    drawText(ctx, `SEED ${state.seed}`, viewport.x + viewport.w / 2, board.y - 12, {
      font: `700 12px ${SANS}`, color: '#6f7a8c', align: 'center',
    });
  }
  // Hidden on the title pose: the start pill sits in this exact spot.
  if (state.mode !== 'title') {
    drawText(
      ctx,
      'WASD / Arrows or click a corridor  ·  M map  ·  H help  ·  0 mute',
      viewport.x + viewport.w / 2,
      board.y + board.h + 34,
      { font: `600 15px ${SANS}`, color: '#8b94a7', align: 'center' },
    );
  }

  // Board shadow and stone frame.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.75)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#0a0d13';
  ctx.fillRect(board.x - 6, board.y - 6, board.w + 12, board.h + 12);
  ctx.restore();
  strokeRoundRect(ctx, board.x - 6, board.y - 6, board.w + 12, board.h + 12, 8, '#3d4658', 2);
  strokeRoundRect(ctx, board.x - 11, board.y - 11, board.w + 22, board.h + 22, 10, 'rgba(216,178,106,0.4)', 1.5);

  ctx.save();
  ctx.beginPath();
  ctx.rect(board.x, board.y, board.w, board.h);
  ctx.clip();

  drawTiles(ctx, layout, state);
  drawStartMarker(ctx, layout, state);
  for (const brazier of maze.braziers) drawBrazier(ctx, layout, state, brazier, now);
  for (const seal of maze.seals) {
    if (!seal.collected) drawSeal(ctx, layout, state, seal, now);
  }
  drawGate(ctx, layout, state, now);
  for (const warden of state.wardens) {
    if (isVisibleToPlayer(state, warden.x, warden.y)) {
      drawWarden(ctx, layout, warden, now);
    }
  }
  drawPlayer(ctx, layout, state, now);
  drawDarknessAndGlow(ctx, layout, state, now);

  ctx.restore();

  // Message toast.
  if (state.message && now < state.messageUntil && state.mode !== 'title') {
    drawToast(ctx, layout, state.message);
  }
  void tile;
}

function isExplored(state, x, y) {
  return state.explored[indexOf(state.maze.width, x, y)] === 1;
}

/** Wardens hide in uncharted dark unless they are close to the lantern. */
function isVisibleToPlayer(state, x, y) {
  if (isExplored(state, x, y)) return true;
  const dx = x - state.player.x;
  const dy = y - state.player.y;
  return dx * dx + dy * dy <= 16;
}

function drawTiles(ctx, layout, state) {
  const { board, tile } = layout;
  const { maze } = state;
  // Explored: warm parchment floor vs dark brown walls, so corridors pop
  // at thumbnail size like the minimap. Unexplored: near-black silhouette.
  const wallShades = ['#54453a', '#4a3b30', '#3a2f28', '#5d4c3e', '#44362c'];
  const floorShades = ['#e6d29c', '#dcc38c', '#cbb27a', '#e0c992', '#d3ba82'];

  for (let y = 0; y < maze.height; y += 1) {
    for (let x = 0; x < maze.width; x += 1) {
      const px = board.x + x * tile;
      const py = board.y + y * tile;
      const hash = tileHash(state.seed, x, y, `d${state.depth}`);
      const explored = isExplored(state, x, y);

      const isWall = maze.tiles[indexOf(maze.width, x, y)] === TILE.WALL;
      if (!explored) {
        // Uncharted: near-black, walls only a faint silhouette above floor.
        ctx.fillStyle = isWall ? '#151a26' : '#0a0d14';
        ctx.fillRect(px, py, tile, tile);
        if (isWall) {
          ctx.fillStyle = 'rgba(120,135,165,0.10)';
          ctx.fillRect(px, py, tile, Math.max(2, tile * 0.12));
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, tile - 1, tile - 1);
      } else if (isWall) {
        // Dark brown stone block: body, pale lit top edge, mortar, crack.
        ctx.fillStyle = wallShades[hash % wallShades.length];
        ctx.fillRect(px, py, tile, tile);
        ctx.fillStyle = 'rgba(230,210,156,0.42)';
        ctx.fillRect(px, py, tile, Math.max(3, tile * 0.18));
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        ctx.fillRect(px, py + tile - Math.max(3, tile * 0.14), tile, Math.max(3, tile * 0.14));
        ctx.strokeStyle = 'rgba(20,14,8,0.65)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, tile - 1, tile - 1);
        if (hash % 5 === 0) {
          ctx.strokeStyle = 'rgba(15,10,6,0.55)';
          ctx.beginPath();
          ctx.moveTo(px + tile * 0.25, py + tile * 0.3);
          ctx.lineTo(px + tile * 0.45, py + tile * 0.55);
          ctx.lineTo(px + tile * 0.38, py + tile * 0.8);
          ctx.stroke();
        }
        if (hash % 7 === 0) {
          // A hint of moss in the joints.
          circle(ctx, px + tile * 0.78, py + tile * 0.82, tile * 0.09, 'rgba(74,124,84,0.55)');
        }
      } else {
        // Warm light stone/parchment floor, checker rhythm, brown speckles.
        ctx.fillStyle = floorShades[(hash + x + y) % floorShades.length];
        ctx.fillRect(px, py, tile, tile);
        ctx.strokeStyle = 'rgba(122,90,48,0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, tile - 1, tile - 1);
        if (hash % 3 === 0) {
          circle(ctx, px + tile * (0.25 + (hash % 40) / 100), py + tile * 0.65, 1.6, 'rgba(122,90,48,0.35)');
        }
        if (hash % 4 === 0) {
          circle(ctx, px + tile * 0.72, py + tile * 0.3, 1.3, 'rgba(255,248,220,0.5)');
        }
      }
    }
  }
}

function drawStartMarker(ctx, layout, state) {
  const { maze } = state;
  if (!isExplored(state, maze.start.x, maze.start.y)) return;
  const c = tileCenter(layout, maze.start.x, maze.start.y);
  const r = layout.tile * 0.3;
  ctx.strokeStyle = 'rgba(122,82,16,0.85)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.stroke();
  // Compass needle.
  ctx.fillStyle = 'rgba(122,82,16,0.9)';
  ctx.beginPath();
  ctx.moveTo(c.x, c.y - r * 0.85);
  ctx.lineTo(c.x + r * 0.28, c.y);
  ctx.lineTo(c.x, c.y + r * 0.85);
  ctx.lineTo(c.x - r * 0.28, c.y);
  ctx.closePath();
  ctx.fill();
}

function drawGate(ctx, layout, state, now) {
  const { maze } = state;
  const tile = layout.tile;
  const c = tileCenter(layout, maze.exit.x, maze.exit.y);
  const w = tile * 0.96;
  const h = tile * 1.04;
  const x = c.x - w / 2;
  const y = c.y - h / 2;
  const pulse = 0.75 + 0.25 * Math.sin(now / 420);

  // Teal glow spills through the fog: the exit is always worth finding.
  const glow = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, tile * 2.0);
  glow.addColorStop(0, `rgba(47,216,196,${0.65 * pulse})`);
  glow.addColorStop(1, 'rgba(47,216,196,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(c.x - tile * 2.0, c.y - tile * 2.0, tile * 4.0, tile * 4.0);

  // Arched doorway.
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + h * 0.34);
  ctx.arc(c.x, y + h * 0.34, w / 2, Math.PI, 0);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  const door = ctx.createLinearGradient(x, y, x, y + h);
  if (state.gateOpen) {
    door.addColorStop(0, '#b8fff2');
    door.addColorStop(0.55, '#2fd8c4');
    door.addColorStop(1, '#0f766e');
  } else {
    door.addColorStop(0, '#1f8a7c');
    door.addColorStop(0.55, '#14665c');
    door.addColorStop(1, '#0a3f3a');
  }
  ctx.fillStyle = door;
  ctx.fill();
  ctx.strokeStyle = state.gateOpen ? '#d9fff7' : '#7ff5e2';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Door planks.
  ctx.strokeStyle = 'rgba(0,0,0,0.4)';
  ctx.lineWidth = 1.5;
  for (const fraction of [0.33, 0.66]) {
    ctx.beginPath();
    ctx.moveTo(x + w * fraction, y + h * 0.22);
    ctx.lineTo(x + w * fraction, y + h);
    ctx.stroke();
  }

  if (!state.gateOpen) {
    // Chains across the sealed gate.
    ctx.strokeStyle = '#c9cfda';
    ctx.lineWidth = Math.max(2, tile * 0.07);
    for (const flip of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(x + w * 0.06, flip > 0 ? y + h * 0.3 : y + h * 0.86);
      ctx.lineTo(x + w * 0.94, flip > 0 ? y + h * 0.86 : y + h * 0.3);
      ctx.stroke();
    }
    circle(ctx, c.x, c.y + h * 0.08, tile * 0.13, '#39465c');
    circle(ctx, c.x, c.y + h * 0.08, tile * 0.07, COLORS.brass);
  }

  // Seal pips above the arch: filled gold per seal gathered.
  for (let i = 0; i < 3; i += 1) {
    const pipX = c.x + (i - 1) * tile * 0.3;
    const pipY = y - tile * 0.08;
    circle(ctx, pipX, pipY, tile * 0.11, i < state.sealsCollected ? COLORS.brass : '#1c2432');
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pipX, pipY, tile * 0.11, 0, Math.PI * 2);
    ctx.stroke();
  }

  // EXIT label pill above the pips, clamped inside the board.
  const labelFont = `700 ${Math.max(11, Math.round(tile * 0.36))}px ${SANS}`;
  ctx.font = labelFont;
  const labelW = ctx.measureText('EXIT').width + 14;
  const labelH = Math.max(16, tile * 0.5);
  const labelY = Math.max(layout.board.y + 2, y - tile * 0.78);
  fillRoundRect(ctx, c.x - labelW / 2, labelY, labelW, labelH, labelH / 2, 'rgba(6,40,37,0.92)');
  strokeRoundRect(ctx, c.x - labelW / 2, labelY, labelW, labelH, labelH / 2, COLORS.teal, 1.5);
  drawText(ctx, 'EXIT', c.x, labelY + labelH / 2 + 1, {
    font: labelFont, color: '#b8fff2', align: 'center', baseline: 'middle',
  });
}

function drawSeal(ctx, layout, state, seal, now) {
  const tile = layout.tile;
  const c = tileCenter(layout, seal.x, seal.y);
  const bob = Math.sin(now / 380 + seal.id * 1.7) * tile * 0.05;
  const cy = c.y + bob;
  const seen = isExplored(state, seal.x, seal.y);

  const glow = ctx.createRadialGradient(c.x, cy, 1, c.x, cy, tile * 1.05);
  glow.addColorStop(0, seen ? 'rgba(255,196,80,0.85)' : 'rgba(255,196,80,0.45)');
  glow.addColorStop(1, 'rgba(255,196,80,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(c.x - tile * 1.05, cy - tile * 1.05, tile * 2.1, tile * 2.1);

  const r = tile * 0.37;
  circle(ctx, c.x, cy, r, COLORS.brass);
  ctx.strokeStyle = '#7a5210';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c.x, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#fff0c4';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(c.x, cy, r * 0.68, 0, Math.PI * 2);
  ctx.stroke();
  // Compass star stamped into the brass.
  ctx.fillStyle = '#7a5210';
  ctx.beginPath();
  ctx.moveTo(c.x, cy - r * 0.55);
  ctx.lineTo(c.x + r * 0.16, cy);
  ctx.lineTo(c.x, cy + r * 0.55);
  ctx.lineTo(c.x - r * 0.16, cy);
  ctx.closePath();
  ctx.fill();
  circle(ctx, c.x - r * 0.35, cy - r * 0.4, r * 0.16, 'rgba(255,255,255,0.75)');
}

function drawBrazier(ctx, layout, state, brazier, now) {
  const tile = layout.tile;
  const c = tileCenter(layout, brazier.x, brazier.y);
  const seen = isExplored(state, brazier.x, brazier.y);
  if (!seen) {
    // A faint ember glimmer in the fog hints at oil nearby.
    circle(ctx, c.x, c.y, tile * 0.07, 'rgba(255,150,60,0.5)');
    return;
  }

  if (!brazier.used) {
    const flicker = 0.85 + 0.15 * Math.sin(now / 90 + brazier.id * 2.4)
      + 0.07 * Math.sin(now / 37 + brazier.id);
    const glow = ctx.createRadialGradient(c.x, c.y, 1, c.x, c.y, tile * 1.25);
    glow.addColorStop(0, `rgba(255,160,60,${0.5 * flicker})`);
    glow.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(c.x - tile * 1.25, c.y - tile * 1.25, tile * 2.5, tile * 2.5);

    // Flame: layered teardrops.
    const flameH = tile * 0.52 * flicker;
    const flame = (scale, color) => {
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - flameH * scale);
      ctx.quadraticCurveTo(c.x + tile * 0.2 * scale, c.y - flameH * 0.35 * scale, c.x, c.y + tile * 0.05);
      ctx.quadraticCurveTo(c.x - tile * 0.2 * scale, c.y - flameH * 0.35 * scale, c.x, c.y - flameH * scale);
      ctx.fillStyle = color;
      ctx.fill();
    };
    flame(1, 'rgba(240,110,30,0.9)');
    flame(0.66, 'rgba(255,180,60,0.95)');
    flame(0.36, '#fff3c4');
  }

  // Iron bowl on a tripod stand.
  ctx.fillStyle = brazier.used ? '#4a4f58' : '#5b4632';
  ctx.beginPath();
  ctx.moveTo(c.x - tile * 0.32, c.y + tile * 0.02);
  ctx.lineTo(c.x + tile * 0.32, c.y + tile * 0.02);
  ctx.lineTo(c.x + tile * 0.18, c.y + tile * 0.24);
  ctx.lineTo(c.x - tile * 0.18, c.y + tile * 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#2c2118';
  ctx.lineWidth = Math.max(2, tile * 0.06);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(c.x + side * tile * 0.1, c.y + tile * 0.24);
    ctx.lineTo(c.x + side * tile * 0.24, c.y + tile * 0.44);
    ctx.stroke();
  }
  if (brazier.used) {
    circle(ctx, c.x, c.y, tile * 0.09, '#33373f');
  }
}

function drawPlayer(ctx, layout, state, now) {
  const tile = layout.tile;
  const c = tileCenter(layout, state.player.px, state.player.py);
  const facing = state.player.facing || 'down';
  const side = facing === 'left' ? -1 : 1;
  const bob = state.player.moving ? Math.abs(Math.sin(now / 110)) * tile * 0.04 : 0;
  const cy = c.y - bob;

  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.ellipse(c.x, c.y + tile * 0.4, tile * 0.3, tile * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();

  // Cloak.
  ctx.beginPath();
  ctx.moveTo(c.x, cy - tile * 0.34);
  ctx.quadraticCurveTo(c.x + tile * 0.34, cy - tile * 0.1, c.x + tile * 0.3, cy + tile * 0.42);
  ctx.lineTo(c.x - tile * 0.3, cy + tile * 0.42);
  ctx.quadraticCurveTo(c.x - tile * 0.34, cy - tile * 0.1, c.x, cy - tile * 0.34);
  ctx.fillStyle = '#12877d';
  ctx.fill();
  ctx.strokeStyle = '#062e2b';
  ctx.lineWidth = 3;
  ctx.stroke();
  // Cloak trim and belt.
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = Math.max(2, tile * 0.05);
  ctx.beginPath();
  ctx.moveTo(c.x - tile * 0.28, cy + tile * 0.36);
  ctx.lineTo(c.x + tile * 0.28, cy + tile * 0.36);
  ctx.stroke();
  ctx.fillStyle = '#6b4a26';
  ctx.fillRect(c.x - tile * 0.22, cy + tile * 0.08, tile * 0.44, tile * 0.1);

  // Rolled map scroll on the back.
  ctx.save();
  ctx.translate(c.x - side * tile * 0.26, cy - tile * 0.02);
  ctx.rotate(side * 0.5);
  fillRoundRect(ctx, -tile * 0.07, -tile * 0.26, tile * 0.14, tile * 0.52, tile * 0.07, '#efe0b8');
  ctx.restore();

  // Head and wide-brim hat (dark outline + warm hat read on pale floor).
  circle(ctx, c.x, cy - tile * 0.3, tile * 0.19, '#f0c49c');
  ctx.strokeStyle = '#5d3d16';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c.x, cy - tile * 0.3, tile * 0.19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#8a4d16';
  ctx.beginPath();
  ctx.ellipse(c.x, cy - tile * 0.42, tile * 0.37, tile * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#4a2c0c';
  ctx.lineWidth = 2;
  ctx.stroke();
  fillRoundRect(ctx, c.x - tile * 0.19, cy - tile * 0.64, tile * 0.38, tile * 0.26, tile * 0.08, '#a86a1f');
  strokeRoundRect(ctx, c.x - tile * 0.19, cy - tile * 0.64, tile * 0.38, tile * 0.26, tile * 0.08, '#4a2c0c', 2);
  ctx.fillStyle = '#c93a3a';
  ctx.fillRect(c.x - tile * 0.19, cy - tile * 0.47, tile * 0.38, tile * 0.08);

  // Arm reaching toward the lantern.
  const lanternX = c.x + side * tile * 0.44;
  const lanternY = cy + tile * 0.08 + (facing === 'up' ? -tile * 0.16 : facing === 'down' ? tile * 0.1 : 0);
  ctx.strokeStyle = '#17524e';
  ctx.lineWidth = Math.max(3, tile * 0.11);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(c.x + side * tile * 0.16, cy - tile * 0.02);
  ctx.lineTo(lanternX, lanternY - tile * 0.14);
  ctx.stroke();
  ctx.lineCap = 'butt';

  // Lantern: brass frame, bright core, warm halo.
  const halo = ctx.createRadialGradient(lanternX, lanternY, 1, lanternX, lanternY, tile * 0.55);
  halo.addColorStop(0, 'rgba(255,209,102,0.75)');
  halo.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(lanternX - tile * 0.55, lanternY - tile * 0.55, tile * 1.1, tile * 1.1);
  const lw = tile * 0.3;
  const lh = tile * 0.4;
  fillRoundRect(ctx, lanternX - lw / 2, lanternY - lh / 2, lw, lh, 3, '#3a2c14');
  const core = ctx.createRadialGradient(lanternX, lanternY, 1, lanternX, lanternY, lw * 0.7);
  core.addColorStop(0, '#fff8d6');
  core.addColorStop(0.55, '#ffd166');
  core.addColorStop(1, '#e08a1e');
  fillRoundRect(ctx, lanternX - lw * 0.34, lanternY - lh * 0.36, lw * 0.68, lh * 0.72, 2, core);
  ctx.strokeStyle = COLORS.brass;
  ctx.lineWidth = 1.5;
  strokeRoundRect(ctx, lanternX - lw / 2, lanternY - lh / 2, lw, lh, 3, COLORS.brass, 1.5);
  ctx.beginPath();
  ctx.arc(lanternX, lanternY - lh / 2, lw * 0.3, Math.PI, 0);
  ctx.stroke();
}

function drawWarden(ctx, layout, warden, now) {
  const tile = layout.tile;
  const c = tileCenter(layout, warden.px, warden.py);
  const side = warden.facing === 'left' ? -1 : 1;
  const sway = Math.sin(now / 300 + warden.id * 2.1) * tile * 0.03;

  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.ellipse(c.x, c.y + tile * 0.42, tile * 0.32, tile * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tattered cloak.
  ctx.beginPath();
  ctx.moveTo(c.x + sway, c.y - tile * 0.44);
  ctx.quadraticCurveTo(c.x + tile * 0.38, c.y - tile * 0.12, c.x + tile * 0.34, c.y + tile * 0.34);
  for (let i = 0; i < 4; i += 1) {
    const tx = c.x + tile * 0.34 - (i + 0.5) * tile * 0.17;
    ctx.lineTo(tx, c.y + tile * 0.46);
    ctx.lineTo(tx - tile * 0.085, c.y + tile * 0.34);
  }
  ctx.quadraticCurveTo(c.x - tile * 0.38, c.y - tile * 0.12, c.x + sway, c.y - tile * 0.44);
  ctx.fillStyle = '#23202e';
  ctx.fill();
  ctx.strokeStyle = '#0d0b14';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Cloak sheen.
  ctx.strokeStyle = 'rgba(150,140,190,0.35)';
  ctx.lineWidth = Math.max(2, tile * 0.05);
  ctx.beginPath();
  ctx.moveTo(c.x + sway - tile * 0.12, c.y - tile * 0.3);
  ctx.quadraticCurveTo(c.x - tile * 0.2, c.y, c.x - tile * 0.16, c.y + tile * 0.3);
  ctx.stroke();

  // Hood and pale mask.
  circle(ctx, c.x + sway, c.y - tile * 0.32, tile * 0.24, '#17141f');
  ctx.fillStyle = '#e6e0d0';
  ctx.beginPath();
  ctx.ellipse(c.x + sway, c.y - tile * 0.29, tile * 0.14, tile * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  // Glowing eyes.
  const eyeGlow = 0.7 + 0.3 * Math.sin(now / 260 + warden.id);
  circle(ctx, c.x + sway - tile * 0.06, c.y - tile * 0.32, tile * 0.035, `rgba(255,70,70,${eyeGlow})`);
  circle(ctx, c.x + sway + tile * 0.06, c.y - tile * 0.32, tile * 0.035, `rgba(255,70,70,${eyeGlow})`);
  // Mask mouth slit.
  ctx.strokeStyle = '#8a8272';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(c.x + sway - tile * 0.05, c.y - tile * 0.17);
  ctx.lineTo(c.x + sway + tile * 0.05, c.y - tile * 0.17);
  ctx.stroke();

  // Staff with a hooked top.
  const staffX = c.x + side * tile * 0.4;
  ctx.strokeStyle = '#4a3826';
  ctx.lineWidth = Math.max(2.5, tile * 0.07);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(staffX, c.y - tile * 0.52);
  ctx.lineTo(staffX + side * tile * 0.05, c.y + tile * 0.44);
  ctx.stroke();
  ctx.lineCap = 'butt';
  ctx.strokeStyle = '#9aa3b5';
  ctx.lineWidth = Math.max(2, tile * 0.05);
  ctx.beginPath();
  ctx.arc(staffX + side * tile * 0.08, c.y - tile * 0.52, tile * 0.1, Math.PI * 0.9, Math.PI * 2.1);
  ctx.stroke();
}

/** Lantern light: warm glow near the player, darkness pooling beyond it. */
function drawDarknessAndGlow(ctx, layout, state, now) {
  const { board, tile } = layout;
  const c = tileCenter(layout, state.player.px, state.player.py);
  const oilFraction = clamp(state.oil / 100, 0, 1);
  const flicker = 1 + 0.03 * Math.sin(now / 130) + 0.02 * Math.sin(now / 47);
  // Oil empty still leaves a small playable pool of light — never hard-stuck.
  const lightTiles = (1.5 + oilFraction * 3.1) * flicker;
  const lightRadius = lightTiles * tile;

  // Gentle vignette only: explored tiles stay fully legible without the
  // lantern; the fog boundary itself carries the dark/uncharted read.
  const dark = ctx.createRadialGradient(c.x, c.y, lightRadius * 0.45, c.x, c.y, lightRadius * 2.1);
  dark.addColorStop(0, 'rgba(2,4,9,0)');
  dark.addColorStop(0.55, 'rgba(2,4,9,0.07)');
  dark.addColorStop(1, state.mode === 'title' ? 'rgba(2,4,9,0.14)' : 'rgba(2,4,9,0.20)');
  ctx.fillStyle = dark;
  ctx.fillRect(board.x, board.y, board.w, board.h);

  // Warm lantern glow.
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, lightRadius);
  glow.addColorStop(0, 'rgba(255,196,96,0.34)');
  glow.addColorStop(0.5, 'rgba(255,170,70,0.16)');
  glow.addColorStop(1, 'rgba(255,150,50,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(c.x - lightRadius, c.y - lightRadius, lightRadius * 2, lightRadius * 2);
  ctx.restore();

  // Low-oil warning pulse at the board edge.
  if (state.oil <= 25 && state.mode === 'playing') {
    const alpha = 0.25 + 0.2 * Math.sin(now / 220);
    strokeRoundRect(ctx, board.x + 2, board.y + 2, board.w - 4, board.h - 4, 6, `rgba(229,72,77,${alpha})`, 3);
  }
}

function drawToast(ctx, layout, message) {
  const { viewport, board } = layout;
  ctx.font = `600 17px ${SANS}`;
  const textWidth = ctx.measureText(message).width;
  const w = Math.min(viewport.w - 32, textWidth + 40);
  const x = viewport.x + (viewport.w - w) / 2;
  const y = board.y + 14;
  fillRoundRect(ctx, x, y, w, 38, 19, 'rgba(10,13,20,0.88)');
  strokeRoundRect(ctx, x, y, w, 38, 19, 'rgba(216,178,106,0.7)', 1.5);
  drawText(ctx, message, viewport.x + viewport.w / 2, y + 25, {
    font: `600 17px ${SANS}`, color: COLORS.cream, align: 'center',
  });
}

/* Side panel -------------------------------------------------------------- */

function drawPanel(ctx, layout, state, now) {
  const { panel } = layout;
  if (!layout.side) {
    drawCompactPanel(ctx, layout, state);
    return;
  }
  const pad = 24;
  const x = panel.x + pad;
  const w = panel.w - pad * 2;
  const centerX = panel.x + panel.w / 2;

  // Parchment.
  const parchment = ctx.createLinearGradient(panel.x, 0, panel.x + panel.w, panel.h);
  parchment.addColorStop(0, '#efdcb0');
  parchment.addColorStop(0.55, COLORS.parchment);
  parchment.addColorStop(1, COLORS.parchmentDeep);
  ctx.fillStyle = parchment;
  ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
  // Aged blotches, deterministic.
  for (let i = 0; i < 26; i += 1) {
    const hash = tileHash(state.seed, i, 7, 'parchment');
    const bx = panel.x + (hash % 1000) / 1000 * panel.w;
    const by = panel.y + ((hash >> 10) % 1000) / 1000 * panel.h;
    circle(ctx, bx, by, 14 + (hash % 42), 'rgba(160,120,60,0.07)');
  }
  // Spine edge and inner rule.
  ctx.fillStyle = '#8a6a34';
  ctx.fillRect(panel.x, panel.y, 5, panel.h);
  strokeRoundRect(ctx, panel.x + 12, panel.y + 12, panel.w - 24, panel.h - 24, 10, 'rgba(122,84,38,0.55)', 1.5);

  let y = panel.y + 58;
  drawText(ctx, 'THE LANTERN', centerX, y, {
    font: `700 40px ${SERIF}`, color: COLORS.ink, align: 'center',
  });
  y += 44;
  drawText(ctx, 'CARTOGRAPHER', centerX, y, {
    font: `700 40px ${SERIF}`, color: COLORS.ink, align: 'center',
  });
  y += 28;
  drawText(ctx, 'Chart the dark. Unseal the gate.', centerX, y, {
    font: `italic 600 17px ${SERIF}`, color: COLORS.inkDim, align: 'center',
  });

  y += 18;
  ctx.strokeStyle = 'rgba(122,84,38,0.6)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();

  // Depth + exit state.
  y += 34;
  drawText(ctx, `DEPTH ${state.depth} / 3`, x, y, {
    font: `700 21px ${SANS}`, color: COLORS.ink,
  });
  const exitLabel = state.gateOpen ? 'EXIT: OPEN' : 'EXIT: SEALED';
  ctx.font = `700 16px ${SANS}`;
  const pillW = ctx.measureText(exitLabel).width + 26;
  const pillX = x + w - pillW;
  fillRoundRect(ctx, pillX, y - 22, pillW, 30, 15, state.gateOpen ? COLORS.tealDeep : '#4a3826');
  drawText(ctx, exitLabel, pillX + pillW / 2, y, {
    font: `700 16px ${SANS}`, color: '#ffffff', align: 'center',
  });

  // Timer.
  y += 30;
  drawText(ctx, 'TIME', x, y, { font: `700 13px ${SANS}`, color: COLORS.inkDim });
  if (state.catches > 0) {
    drawText(ctx, `caught ×${state.catches} (+10s each)`, x + w, y, {
      font: `600 14px ${SANS}`, color: '#9c3a3a', align: 'right',
    });
  }
  y += 48;
  drawText(ctx, formatTime(state.timeMs), x, y, {
    font: `700 52px ${MONO}`, color: COLORS.ink,
  });

  // Steps / seals / map row.
  y += 34;
  const colW = w / 3;
  const statLabel = (label, col) => drawText(ctx, label, x + col * colW, y, {
    font: `700 13px ${SANS}`, color: COLORS.inkDim,
  });
  statLabel('STEPS', 0);
  statLabel('SEALS', 1);
  statLabel('MAP', 2);
  y += 34;
  drawText(ctx, String(state.steps), x, y, {
    font: `700 32px ${SERIF}`, color: COLORS.ink,
  });
  // Seal icons.
  for (let i = 0; i < 3; i += 1) {
    const sx = x + colW + 11 + i * 25;
    const sy = y - 11;
    circle(ctx, sx, sy, 11, i < state.sealsCollected ? COLORS.brass : 'rgba(90,70,40,0.25)');
    ctx.strokeStyle = '#7a5210';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, 11, 0, Math.PI * 2);
    ctx.stroke();
    if (i < state.sealsCollected) {
      ctx.fillStyle = '#7a5210';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 6);
      ctx.lineTo(sx + 3, sy);
      ctx.lineTo(sx, sy + 6);
      ctx.lineTo(sx - 3, sy);
      ctx.closePath();
      ctx.fill();
    }
  }
  drawText(ctx, `${state.sealsCollected}/3`, x + colW + 82, y, {
    font: `700 22px ${SERIF}`, color: COLORS.ink,
  });
  const mapPercent = Math.round(exploredPercent(state.maze, state.explored));
  drawText(ctx, `${mapPercent}%`, x + colW * 2, y, {
    font: `700 32px ${SERIF}`, color: COLORS.ink,
  });

  // Oil bar.
  y += 30;
  const lowOil = state.oil <= 25;
  drawText(ctx, lowOil ? 'LANTERN OIL — LOW!' : 'LANTERN OIL', x, y, {
    font: `700 13px ${SANS}`, color: lowOil ? '#9c2b2e' : COLORS.inkDim,
  });
  drawText(ctx, `${Math.ceil(state.oil)}%`, x + w, y, {
    font: `700 14px ${SANS}`, color: lowOil ? '#9c2b2e' : COLORS.inkDim, align: 'right',
  });
  y += 8;
  fillRoundRect(ctx, x, y, w, 18, 9, 'rgba(74,56,38,0.35)');
  const oilW = Math.max(0, w * clamp(state.oil / 100, 0, 1));
  if (oilW > 4) {
    const oilGradient = ctx.createLinearGradient(x, y, x + w, y);
    if (lowOil) {
      oilGradient.addColorStop(0, '#c93a3a');
      oilGradient.addColorStop(1, '#e5484d');
    } else {
      oilGradient.addColorStop(0, '#e08a1e');
      oilGradient.addColorStop(1, '#ffc44d');
    }
    fillRoundRect(ctx, x, y, oilW, 18, 9, oilGradient);
  }
  strokeRoundRect(ctx, x, y, w, 18, 9, 'rgba(74,56,38,0.7)', 1.5);
  y += 18;

  // Minimap: the map that fills in as you explore.
  y += 30;
  drawText(ctx, "CARTOGRAPHER'S MAP", x, y, {
    font: `700 13px ${SANS}`, color: COLORS.inkDim,
  });
  drawText(ctx, `${mapPercent}% charted`, x + w, y, {
    font: `600 13px ${SANS}`, color: COLORS.inkDim, align: 'right',
  });
  y += 10;
  const mapH = Math.min(w * state.maze.height / state.maze.width, panel.y + panel.h - y - 118);
  if (mapH > 60) {
    drawMinimap(ctx, state, x, y, w, mapH, 'panel');
    y += mapH;
  }

  // Controls.
  y += 30;
  if (y < panel.y + panel.h - 70) {
    drawText(ctx, 'CONTROLS', x, y, { font: `700 13px ${SANS}`, color: COLORS.inkDim });
    const lines = [
      'WASD / Arrows — walk      Click — pathfind',
      'M / Tab — full map          H — help / pause',
      'R — restart seed            N — new seed',
      '0 — mute sound',
    ];
    ctx.font = `600 15px ${SANS}`;
    lines.forEach((line, i) => {
      drawText(ctx, line, x, y + 24 + i * 22, {
        font: `600 15px ${SANS}`, color: COLORS.ink,
      });
    });
  }
  void now;
}

/** Compact bottom panel for narrow windows. */
function drawCompactPanel(ctx, layout, state) {
  const { panel } = layout;
  ctx.fillStyle = COLORS.parchment;
  ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
  ctx.fillStyle = '#8a6a34';
  ctx.fillRect(panel.x, panel.y, panel.w, 5);

  const pad = 18;
  drawText(ctx, 'THE LANTERN CARTOGRAPHER', pad, panel.y + 36, {
    font: `700 24px ${SERIF}`, color: COLORS.ink,
  });
  drawText(ctx, `Depth ${state.depth}/3 · ${state.gateOpen ? 'EXIT OPEN' : 'EXIT SEALED'}`, pad, panel.y + 62, {
    font: `700 16px ${SANS}`, color: COLORS.inkDim,
  });
  drawText(ctx, formatTime(state.timeMs), pad, panel.y + 112, {
    font: `700 40px ${MONO}`, color: COLORS.ink,
  });
  const mapPercent = Math.round(exploredPercent(state.maze, state.explored));
  drawText(
    ctx,
    `Steps ${state.steps}   Seals ${state.sealsCollected}/3   Map ${mapPercent}%   Oil ${Math.ceil(state.oil)}%`,
    pad,
    panel.y + 142,
    { font: `700 17px ${SANS}`, color: COLORS.ink },
  );
  drawText(ctx, 'WASD / Arrows or click · M map · H help · R restart · N new seed · 0 mute', pad, panel.y + 170, {
    font: `600 15px ${SANS}`, color: COLORS.inkDim,
  });

  const mapW = Math.min(300, panel.w * 0.36);
  const mapH = Math.min(panel.h - 36, mapW * state.maze.height / state.maze.width);
  if (panel.w > 640) {
    drawMinimap(ctx, state, panel.x + panel.w - mapW - pad, panel.y + 20, mapW, mapH, 'panel');
  }
}

/**
 * The filling map. Explored corridors are drawn in; unexplored stays dark
 * (panel style) or blank parchment (full-map style). Player is a gold dot,
 * the exit a teal diamond (its glow is known), seals/braziers appear once
 * charted, wardens only while charted.
 */
function drawMinimap(ctx, state, x, y, w, h, style) {
  const { maze } = state;
  const parchmentStyle = style === 'parchment';

  fillRoundRect(ctx, x, y, w, h, 8, parchmentStyle ? '#e2cd9c' : '#10141d');
  const tile = Math.min(w / maze.width, h / maze.height);
  const originX = x + (w - tile * maze.width) / 2;
  const originY = y + (h - tile * maze.height) / 2;

  for (let ty = 0; ty < maze.height; ty += 1) {
    for (let tx = 0; tx < maze.width; tx += 1) {
      const explored = isExplored(state, tx, ty);
      const isWallTile = maze.tiles[indexOf(maze.width, tx, ty)] === TILE.WALL;
      let fill;
      if (!explored) fill = parchmentStyle ? '#d3ba87' : '#0a0e15';
      else if (isWallTile) fill = parchmentStyle ? '#4a3826' : '#44362c';
      else fill = parchmentStyle ? '#f6e8c2' : '#e0c992';
      ctx.fillStyle = fill;
      ctx.fillRect(originX + tx * tile, originY + ty * tile, Math.ceil(tile), Math.ceil(tile));
    }
  }

  const marker = (cell, draw) => {
    draw(originX + (cell.x + 0.5) * tile, originY + (cell.y + 0.5) * tile);
  };

  // Braziers and seals once charted.
  for (const brazier of maze.braziers) {
    if (!isExplored(state, brazier.x, brazier.y) || brazier.used) continue;
    marker(brazier, (mx, my) => circle(ctx, mx, my, Math.max(2.5, tile * 0.28), '#f08c28'));
  }
  for (const seal of maze.seals) {
    if (seal.collected || !isExplored(state, seal.x, seal.y)) continue;
    marker(seal, (mx, my) => {
      circle(ctx, mx, my, Math.max(3, tile * 0.34), COLORS.brass);
      ctx.strokeStyle = '#7a5210';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(mx, my, Math.max(3, tile * 0.34), 0, Math.PI * 2);
      ctx.stroke();
    });
  }
  // Wardens while charted.
  for (const warden of state.wardens) {
    if (!isExplored(state, warden.x, warden.y)) continue;
    marker(warden, (mx, my) => circle(ctx, mx, my, Math.max(2.5, tile * 0.3), COLORS.danger));
  }
  // Exit: always marked — its teal glow is visible through the dark.
  marker(maze.exit, (mx, my) => {
    const r = Math.max(5, tile * 0.55);
    ctx.beginPath();
    ctx.moveTo(mx, my - r);
    ctx.lineTo(mx + r, my);
    ctx.lineTo(mx, my + r);
    ctx.lineTo(mx - r, my);
    ctx.closePath();
    ctx.fillStyle = COLORS.teal;
    ctx.fill();
    ctx.strokeStyle = parchmentStyle ? '#0b4f47' : '#d9fff7';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });
  // Player.
  marker({ x: state.player.px, y: state.player.py }, (mx, my) => {
    circle(ctx, mx, my, Math.max(4, tile * 0.42), '#ffd166');
    ctx.strokeStyle = '#7a5210';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(mx, my, Math.max(4, tile * 0.42), 0, Math.PI * 2);
    ctx.stroke();
    circle(ctx, mx, my, Math.max(1.5, tile * 0.16), '#2a2013');
  });

  strokeRoundRect(ctx, x, y, w, h, 8, parchmentStyle ? 'rgba(74,56,38,0.7)' : 'rgba(122,84,38,0.8)', 2);
}

/* Overlays ---------------------------------------------------------------- */

function drawTitleOverlay(ctx, layout, state, now) {
  const { viewport, board } = layout;
  const centerX = viewport.x + viewport.w / 2;

  // Title banner across the top — the maze stays fully visible beneath it.
  const bannerW = Math.min(viewport.w - 48, 720);
  const bannerX = centerX - bannerW / 2;
  const bannerY = Math.max(16, board.y - 118);
  fillRoundRect(ctx, bannerX, bannerY, bannerW, 104, 14, 'rgba(8,11,18,0.82)');
  strokeRoundRect(ctx, bannerX, bannerY, bannerW, 104, 14, 'rgba(216,178,106,0.65)', 1.5);
  drawText(ctx, 'THE LANTERN CARTOGRAPHER', centerX, bannerY + 42, {
    font: `700 34px ${SERIF}`, color: COLORS.cream, align: 'center',
  });
  drawText(ctx, 'Find 3 brass seals. Unseal the gate. Map the dark.', centerX, bannerY + 76, {
    font: `600 19px ${SANS}`, color: '#ffd166', align: 'center',
  });

  // Start prompt pill below the board.
  const pulse = 0.88 + 0.12 * Math.sin(now / 380);
  ctx.save();
  ctx.globalAlpha = pulse;
  const label = 'CLICK OR PRESS ENTER TO BEGIN';
  ctx.font = `700 19px ${SANS}`;
  const pillW = ctx.measureText(label).width + 52;
  const pillX = centerX - pillW / 2;
  const pillY = Math.min(viewport.y + viewport.h - 64, board.y + board.h + 22);
  fillRoundRect(ctx, pillX, pillY, pillW, 46, 23, COLORS.brass);
  drawText(ctx, label, centerX, pillY + 30, {
    font: `700 19px ${SANS}`, color: '#2a2013', align: 'center',
  });
  ctx.restore();
  void state;
}

function drawMapOverlay(ctx, layout, state) {
  const { width, height } = layout;
  const parchment = ctx.createLinearGradient(0, 0, width, height);
  parchment.addColorStop(0, '#efdcb0');
  parchment.addColorStop(1, '#d9bf8a');
  ctx.fillStyle = parchment;
  ctx.fillRect(0, 0, width, height);
  strokeRoundRect(ctx, 14, 14, width - 28, height - 28, 12, 'rgba(74,56,38,0.7)', 2);

  const mapPercent = Math.round(exploredPercent(state.maze, state.explored));
  drawText(ctx, "CARTOGRAPHER'S MAP", 44, 68, {
    font: `700 40px ${SERIF}`, color: COLORS.ink,
  });
  drawText(ctx, `${state.maze.config.label} · seed ${state.seed}`, 46, 98, {
    font: `600 17px ${SANS}`, color: COLORS.inkDim,
  });
  drawText(ctx, `${mapPercent}%`, width - 44, 72, {
    font: `700 52px ${SERIF}`, color: COLORS.ink, align: 'right',
  });
  drawText(ctx, 'CHARTED', width - 44, 98, {
    font: `700 14px ${SANS}`, color: COLORS.inkDim, align: 'right',
  });

  // Big map, legend on the right.
  const legendW = 230;
  const mapX = 44;
  const mapY = 122;
  const mapW = width - legendW - 110;
  const mapH = height - mapY - 84;
  drawMinimap(ctx, state, mapX, mapY, mapW, mapH, 'parchment');

  const legendX = mapX + mapW + 34;
  let ly = mapY + 26;
  drawText(ctx, 'LEGEND', legendX, ly, { font: `700 15px ${SANS}`, color: COLORS.inkDim });
  const items = [
    ['#ffd166', 'You and your lantern'],
    ['#2fd8c4', state.gateOpen ? 'Exit gate — OPEN' : 'Exit gate — sealed'],
    ['#e0a83c', 'Brass seal (charted)'],
    ['#f08c28', 'Oil brazier (charted)'],
    ['#e5484d', 'Warden (charted)'],
    ['#d3ba87', 'Uncharted dark'],
  ];
  items.forEach(([color, label], i) => {
    const iy = ly + 34 + i * 36;
    circle(ctx, legendX + 10, iy - 6, 9, color);
    ctx.strokeStyle = 'rgba(74,56,38,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(legendX + 10, iy - 6, 9, 0, Math.PI * 2);
    ctx.stroke();
    drawText(ctx, label, legendX + 30, iy, {
      font: `600 16px ${SANS}`, color: COLORS.ink,
    });
  });
  ly += 34 + items.length * 36 + 18;
  drawText(ctx, `Seals ${state.sealsCollected}/3 · Oil ${Math.ceil(state.oil)}%`, legendX, ly, {
    font: `700 17px ${SANS}`, color: COLORS.ink,
  });
  drawText(ctx, `Time ${formatTime(state.timeMs)} · Steps ${state.steps}`, legendX, ly + 28, {
    font: `700 17px ${SANS}`, color: COLORS.ink,
  });

  drawText(ctx, 'Press M, Tab, or Esc to return to the labyrinth', width / 2, height - 50, {
    font: `600 17px ${SANS}`, color: COLORS.inkDim, align: 'center',
  });
}

function drawPauseOverlay(ctx, layout, state) {
  const { width, height } = layout;
  ctx.fillStyle = 'rgba(4,6,11,0.72)';
  ctx.fillRect(0, 0, width, height);

  const cardW = Math.min(620, width - 48);
  const cardH = Math.min(540, height - 48);
  const x = (width - cardW) / 2;
  const y = (height - cardH) / 2;
  fillRoundRect(ctx, x, y, cardW, cardH, 16, 'rgba(13,17,26,0.96)');
  strokeRoundRect(ctx, x, y, cardW, cardH, 16, 'rgba(216,178,106,0.7)', 2);

  const centerX = width / 2;
  drawText(ctx, 'PAUSED — HOW TO PLAY', centerX, y + 58, {
    font: `700 32px ${SERIF}`, color: COLORS.cream, align: 'center',
  });
  drawText(ctx, 'Find 3 brass seals on each depth to unseal the teal exit gate.', centerX, y + 96, {
    font: `600 17px ${SANS}`, color: '#ffd166', align: 'center',
  });
  drawText(ctx, 'Your lantern oil drains — braziers refill it. Wardens send you', centerX, y + 122, {
    font: `600 17px ${SANS}`, color: '#c9cfda', align: 'center',
  });
  drawText(ctx, 'back to the start with a +10s penalty. Chart all 3 depths!', centerX, y + 146, {
    font: `600 17px ${SANS}`, color: '#c9cfda', align: 'center',
  });

  const rows = [
    ['WASD / Arrow keys', 'Walk (hold to keep moving)'],
    ['Mouse click', 'Pathfind to a corridor'],
    ['M / Tab', 'Full cartographer’s map'],
    ['H / P / Esc', 'Pause / help'],
    ['R', 'Restart this seed'],
    ['N', 'New random seed'],
    ['0', 'Mute / unmute sound'],
  ];
  rows.forEach(([key, action], i) => {
    const ry = y + 196 + i * 38;
    drawText(ctx, key, x + 52, ry, { font: `700 17px ${SANS}`, color: COLORS.gold });
    drawText(ctx, action, x + 250, ry, { font: `600 17px ${SANS}`, color: COLORS.cream });
  });

  drawText(ctx, 'Press H, P, Esc, or click to resume', centerX, y + cardH - 30, {
    font: `700 17px ${SANS}`, color: '#ffd166', align: 'center',
  });
  void state;
}

function drawDepthOverlay(ctx, layout, state) {
  const { viewport } = layout;
  const centerX = viewport.x + viewport.w / 2;
  const centerY = viewport.y + viewport.h / 2;
  const cardW = Math.min(560, viewport.w - 48);
  fillRoundRect(ctx, centerX - cardW / 2, centerY - 86, cardW, 172, 16, 'rgba(8,11,18,0.9)');
  strokeRoundRect(ctx, centerX - cardW / 2, centerY - 86, cardW, 172, 16, COLORS.teal, 2);
  drawText(ctx, `DEPTH ${state.depth} CHARTED`, centerX, centerY - 24, {
    font: `700 40px ${SERIF}`, color: COLORS.cream, align: 'center',
  });
  drawText(ctx, `Time ${formatTime(state.timeMs)} · Steps ${state.steps} · Seals ${state.totalSeals}`, centerX, centerY + 16, {
    font: `600 19px ${SANS}`, color: '#ffd166', align: 'center',
  });
  drawText(ctx, 'Descending into the dark…', centerX, centerY + 52, {
    font: `italic 600 19px ${SERIF}`, color: '#9fd8cf', align: 'center',
  });
}

function drawVictoryOverlay(ctx, layout, state) {
  const { width, height } = layout;
  ctx.fillStyle = 'rgba(4,6,11,0.68)';
  ctx.fillRect(0, 0, width, height);

  const stats = state.finalStats || {
    timeMs: state.timeMs,
    steps: state.steps,
    mapPercent: Math.round(exploredPercent(state.maze, state.explored)),
    totalSeals: state.totalSeals,
    catches: state.catches,
    rating: 'Lantern Cartographer',
  };

  const cardW = Math.min(680, width - 48);
  const cardH = Math.min(560, height - 48);
  const x = (width - cardW) / 2;
  const y = (height - cardH) / 2;
  const parchment = ctx.createLinearGradient(x, y, x + cardW, y + cardH);
  parchment.addColorStop(0, '#f2e0b4');
  parchment.addColorStop(1, '#d9bf8a');
  fillRoundRect(ctx, x, y, cardW, cardH, 18, parchment);
  strokeRoundRect(ctx, x, y, cardW, cardH, 18, '#8a6a34', 3);
  strokeRoundRect(ctx, x + 12, y + 12, cardW - 24, cardH - 24, 12, 'rgba(122,84,38,0.55)', 1.5);

  const centerX = width / 2;
  drawText(ctx, 'THE GATE STANDS OPEN', centerX, y + 70, {
    font: `700 40px ${SERIF}`, color: COLORS.ink, align: 'center',
  });
  drawText(ctx, 'All three depths charted. The labyrinth is yours.', centerX, y + 104, {
    font: `italic 600 18px ${SERIF}`, color: COLORS.inkDim, align: 'center',
  });

  // Rating seal.
  const sealY = y + 168;
  circle(ctx, centerX, sealY, 38, COLORS.brass);
  ctx.strokeStyle = '#7a5210';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(centerX, sealY, 38, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#7a5210';
  ctx.beginPath();
  ctx.moveTo(centerX, sealY - 24);
  ctx.lineTo(centerX + 8, sealY);
  ctx.lineTo(centerX, sealY + 24);
  ctx.lineTo(centerX - 8, sealY);
  ctx.closePath();
  ctx.fill();
  drawText(ctx, stats.rating, centerX, y + 244, {
    font: `700 34px ${SERIF}`, color: COLORS.ink, align: 'center',
  });

  const cells = [
    ['FINAL TIME', formatTime(stats.timeMs)],
    ['STEPS', String(stats.steps)],
    ['MAP CHARTED', `${Math.round(stats.mapPercent)}%`],
    ['BRASS SEALS', `${stats.totalSeals} / 9`],
    ['CAUGHT', `${stats.catches}×`],
    ['SEED', String(state.seed)],
  ];
  const gridX = x + 56;
  const gridY = y + 282;
  const colW = (cardW - 112) / 3;
  cells.forEach(([label, value], i) => {
    const cx = gridX + (i % 3) * colW;
    const cy = gridY + Math.floor(i / 3) * 84;
    drawText(ctx, label, cx, cy, { font: `700 13px ${SANS}`, color: COLORS.inkDim });
    drawText(ctx, value, cx, cy + 38, { font: `700 32px ${SERIF}`, color: COLORS.ink });
  });

  drawText(ctx, 'Press R or Enter to play this seed again · N for a new labyrinth', centerX, y + cardH - 34, {
    font: `700 17px ${SANS}`, color: '#7a5210', align: 'center',
  });
}
