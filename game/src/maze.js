/**
 * maze.js — procedural labyrinth generation for The Lantern Cartographer.
 *
 * Pure and deterministic: generateMaze(seed, depth) always returns the same
 * layout, placements, and warden patrols for the same inputs. No DOM, no
 * timers, no Math.random — all randomness flows from rng.js.
 *
 * Grid model: tiles is a Uint8Array of width*height, row-major.
 * Dimensions are odd and include the outer wall ring, e.g. 23x15 means
 * 11x7 carved "rooms" at odd coordinates joined by corridors.
 */

import { createRng } from './rng.js';

export const TILE = Object.freeze({ FLOOR: 0, WALL: 1 });

/** The three depths. Sizes include the outer wall ring. */
export const DEPTH_CONFIGS = Object.freeze([
  Object.freeze({
    depth: 1, width: 23, height: 15, braid: 0.14,
    wardenSpeed: 1.9, oilDrainPerSecond: 0.5, label: 'Depth I — The Shallows',
  }),
  Object.freeze({
    depth: 2, width: 27, height: 17, braid: 0.12,
    wardenSpeed: 2.15, oilDrainPerSecond: 0.58, label: 'Depth II — The Galleries',
  }),
  Object.freeze({
    depth: 3, width: 31, height: 19, braid: 0.1,
    wardenSpeed: 2.4, oilDrainPerSecond: 0.66, label: 'Depth III — The Deep Archive',
  }),
]);

export const SEALS_PER_DEPTH = 3;
export const BRAZIERS_PER_DEPTH = 2;
export const WARDENS_PER_DEPTH = 3;

const DIRECTIONS = Object.freeze([
  Object.freeze({ dx: 1, dy: 0, name: 'right' }),
  Object.freeze({ dx: -1, dy: 0, name: 'left' }),
  Object.freeze({ dx: 0, dy: 1, name: 'down' }),
  Object.freeze({ dx: 0, dy: -1, name: 'up' }),
]);

/** Config for a 1-based depth, clamped into range. */
export function configForDepth(depth) {
  const index = Math.min(DEPTH_CONFIGS.length, Math.max(1, depth | 0)) - 1;
  return DEPTH_CONFIGS[index];
}

/** Flat index of (x, y) in a grid of the given width. */
export function indexOf(width, x, y) {
  return y * width + x;
}

export function inBounds(maze, x, y) {
  return x >= 0 && y >= 0 && x < maze.width && y < maze.height;
}

export function isWall(maze, x, y) {
  if (!inBounds(maze, x, y)) return true;
  return maze.tiles[indexOf(maze.width, x, y)] === TILE.WALL;
}

export function isFloor(maze, x, y) {
  return inBounds(maze, x, y) && !isWall(maze, x, y);
}

export function sameCell(a, b) {
  return a.x === b.x && a.y === b.y;
}

export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** All floor cells, row-major. */
export function floorCells(maze) {
  const cells = [];
  for (let y = 0; y < maze.height; y += 1) {
    for (let x = 0; x < maze.width; x += 1) {
      if (isFloor(maze, x, y)) cells.push({ x, y });
    }
  }
  return cells;
}

/** Number of floor neighbours (4-way) of a cell. 1 means dead end. */
export function floorDegree(maze, x, y) {
  let degree = 0;
  for (const { dx, dy } of DIRECTIONS) {
    if (isFloor(maze, x + dx, y + dy)) degree += 1;
  }
  return degree;
}

/**
 * Breadth-first distances from `from` over floor tiles.
 * Returns an Int32Array; -1 means unreachable (or wall).
 */
export function bfsDistances(maze, from) {
  const distances = new Int32Array(maze.width * maze.height).fill(-1);
  if (!isFloor(maze, from.x, from.y)) return distances;
  const queue = [{ x: from.x, y: from.y }];
  distances[indexOf(maze.width, from.x, from.y)] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head];
    const d = distances[indexOf(maze.width, cell.x, cell.y)];
    for (const { dx, dy } of DIRECTIONS) {
      const nx = cell.x + dx;
      const ny = cell.y + dy;
      if (!isFloor(maze, nx, ny)) continue;
      const i = indexOf(maze.width, nx, ny);
      if (distances[i] !== -1) continue;
      distances[i] = d + 1;
      queue.push({ x: nx, y: ny });
    }
  }
  return distances;
}

/**
 * Shortest floor path from `from` to `to`, inclusive of both ends,
 * or null when unreachable. Used for click-to-walk and patrol routes.
 */
export function findPath(maze, from, to) {
  if (!isFloor(maze, from.x, from.y) || !isFloor(maze, to.x, to.y)) return null;
  if (sameCell(from, to)) return [{ x: from.x, y: from.y }];

  const parent = new Int32Array(maze.width * maze.height).fill(-2);
  const startIndex = indexOf(maze.width, from.x, from.y);
  const goalIndex = indexOf(maze.width, to.x, to.y);
  parent[startIndex] = -1;
  const queue = [{ x: from.x, y: from.y }];

  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head];
    if (cell.x === to.x && cell.y === to.y) break;
    for (const { dx, dy } of DIRECTIONS) {
      const nx = cell.x + dx;
      const ny = cell.y + dy;
      if (!isFloor(maze, nx, ny)) continue;
      const i = indexOf(maze.width, nx, ny);
      if (parent[i] !== -2) continue;
      parent[i] = indexOf(maze.width, cell.x, cell.y);
      queue.push({ x: nx, y: ny });
    }
  }

  if (parent[goalIndex] === -2) return null;
  const path = [];
  let cursor = goalIndex;
  while (cursor !== -1) {
    path.push({ x: cursor % maze.width, y: Math.floor(cursor / maze.width) });
    cursor = parent[cursor];
  }
  path.reverse();
  return path;
}

/** Fresh fog-of-war grid: 0 = uncharted, 1 = charted. */
export function createExplored(maze) {
  return new Uint8Array(maze.width * maze.height);
}

/**
 * Chart everything the lantern can reach from `center`: a flood fill through
 * floor tiles up to `radius` steps, plus the wall tiles bordering charted
 * floor (so the map shows corridor edges, not just the floor ribbon).
 * Returns how many *floor* tiles were newly charted.
 */
export function revealAround(maze, explored, center, radius = 3) {
  if (!isFloor(maze, center.x, center.y)) return 0;
  let newly = 0;
  const seen = new Set([indexOf(maze.width, center.x, center.y)]);
  let frontier = [{ x: center.x, y: center.y }];

  for (let step = 0; step <= radius; step += 1) {
    const nextFrontier = [];
    for (const cell of frontier) {
      const i = indexOf(maze.width, cell.x, cell.y);
      if (!explored[i]) {
        explored[i] = 1;
        newly += 1;
      }
      // Chart bordering walls so the map draws the corridor's stone edges.
      for (const { dx, dy } of DIRECTIONS) {
        const wx = cell.x + dx;
        const wy = cell.y + dy;
        if (inBounds(maze, wx, wy) && isWall(maze, wx, wy)) {
          explored[indexOf(maze.width, wx, wy)] = 1;
        }
      }
      if (step === radius) continue;
      for (const { dx, dy } of DIRECTIONS) {
        const nx = cell.x + dx;
        const ny = cell.y + dy;
        if (!isFloor(maze, nx, ny)) continue;
        const ni = indexOf(maze.width, nx, ny);
        if (seen.has(ni)) continue;
        seen.add(ni);
        nextFrontier.push({ x: nx, y: ny });
      }
    }
    frontier = nextFrontier;
    if (frontier.length === 0) break;
  }
  return newly;
}

/** How many floor tiles have been charted. */
export function exploredFloorCount(maze, explored) {
  let count = 0;
  for (let i = 0; i < maze.tiles.length; i += 1) {
    if (maze.tiles[i] === TILE.FLOOR && explored[i]) count += 1;
  }
  return count;
}

/** Charted share of the floor, 0..100. */
export function exploredPercent(maze, explored) {
  if (maze.floorCount === 0) return 0;
  return (exploredFloorCount(maze, explored) / maze.floorCount) * 100;
}

/**
 * Advance a warden one cell along its patrol path, ping-ponging at the ends.
 * Mutates and returns the warden. The game loop handles timing/interpolation.
 */
export function stepWarden(warden) {
  const path = warden.path;
  if (!path || path.length < 2) return warden;
  let nextIndex = warden.pathIndex + warden.dir;
  if (nextIndex < 0 || nextIndex >= path.length) {
    warden.dir *= -1;
    nextIndex = warden.pathIndex + warden.dir;
  }
  const from = path[warden.pathIndex];
  const to = path[nextIndex];
  warden.pathIndex = nextIndex;
  warden.x = to.x;
  warden.y = to.y;
  if (to.x > from.x) warden.facing = 'right';
  else if (to.x < from.x) warden.facing = 'left';
  else if (to.y > from.y) warden.facing = 'down';
  else if (to.y < from.y) warden.facing = 'up';
  return warden;
}

/* ------------------------------------------------------------------ */
/* Generation                                                          */
/* ------------------------------------------------------------------ */

/**
 * Generate one depth of the labyrinth.
 *
 * @param {number|string} seed run seed
 * @param {number} depth 1..3
 * @returns {{
 *   seed: number|string, depth: number, width: number, height: number,
 *   tiles: Uint8Array, config: object,
 *   start: {x:number,y:number}, exit: {x:number,y:number},
 *   seals: Array<{id:number,x:number,y:number,collected:boolean}>,
 *   braziers: Array<{id:number,x:number,y:number,used:boolean}>,
 *   wardens: Array<{id:number,x:number,y:number,px:number,py:number,
 *     path:Array<{x:number,y:number}>,pathIndex:number,dir:number,
 *     speed:number,facing:string}>,
 *   distances: Int32Array, solutionPath: Array<{x:number,y:number}>,
 *   floorCount: number, maxDistance: number,
 * }}
 */
export function generateMaze(seed, depth) {
  const config = configForDepth(depth);
  const { width, height } = config;
  const rng = createRng(`${seed}:depth:${config.depth}`);
  const tiles = new Uint8Array(width * height).fill(TILE.WALL);
  const maze = {
    seed, depth: config.depth, width, height, tiles, config,
    start: { x: 1, y: 1 }, exit: { x: width - 2, y: height - 2 },
    seals: [], braziers: [], wardens: [],
    distances: null, solutionPath: [], floorCount: 0, maxDistance: 0,
  };

  carveLabyrinth(maze, rng.fork('layout'));
  braid(maze, rng.fork('braid'), config.braid);

  maze.floorCount = floorCells(maze).length;
  maze.distances = bfsDistances(maze, maze.start);
  maze.maxDistance = Math.max(...maze.distances);

  const placeRng = rng.fork('placement');
  maze.exit = pickExit(maze, placeRng);
  maze.solutionPath = findPath(maze, maze.start, maze.exit) || [maze.start, maze.exit];
  maze.seals = placeSeals(maze, placeRng);
  maze.braziers = placeBraziers(maze, placeRng);
  maze.wardens = placeWardens(maze, rng.fork('wardens'));
  return maze;
}

/** Recursive-backtracker carve over the odd-coordinate room lattice. */
function carveLabyrinth(maze, rng) {
  const { width, height, tiles } = maze;
  const visited = new Set();
  const stack = [{ x: 1, y: 1 }];
  tiles[indexOf(width, 1, 1)] = TILE.FLOOR;
  visited.add(indexOf(width, 1, 1));

  while (stack.length > 0) {
    const cell = stack[stack.length - 1];
    const options = [];
    for (const { dx, dy } of DIRECTIONS) {
      const nx = cell.x + dx * 2;
      const ny = cell.y + dy * 2;
      if (nx <= 0 || ny <= 0 || nx >= width - 1 || ny >= height - 1) continue;
      if (visited.has(indexOf(width, nx, ny))) continue;
      options.push({ x: nx, y: ny, wallX: cell.x + dx, wallY: cell.y + dy });
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const next = rng.pick(options);
    tiles[indexOf(width, next.wallX, next.wallY)] = TILE.FLOOR;
    tiles[indexOf(width, next.x, next.y)] = TILE.FLOOR;
    visited.add(indexOf(width, next.x, next.y));
    stack.push({ x: next.x, y: next.y });
  }
}

/**
 * Braiding: knock through some dead-end walls (and a few random interior
 * walls) so the maze has loops. Loops matter for gameplay — a warden coming
 * down a corridor should be dodgeable, not a guaranteed catch.
 */
function braid(maze, rng, probability) {
  const { width, height, tiles } = maze;
  const deadEnds = rng.shuffle(
    floorCells(maze).filter((c) => floorDegree(maze, c.x, c.y) === 1),
  );
  for (const cell of deadEnds) {
    if (floorDegree(maze, cell.x, cell.y) !== 1) continue; // already looped
    if (!rng.chance(probability)) continue;
    const options = [];
    for (const { dx, dy } of DIRECTIONS) {
      const wallX = cell.x + dx;
      const wallY = cell.y + dy;
      const beyondX = cell.x + dx * 2;
      const beyondY = cell.y + dy * 2;
      if (beyondX <= 0 || beyondY <= 0 || beyondX >= width - 1 || beyondY >= height - 1) continue;
      if (isWall(maze, wallX, wallY) && isFloor(maze, beyondX, beyondY)) {
        options.push({ x: wallX, y: wallY });
      }
    }
    if (options.length > 0) {
      const wall = rng.pick(options);
      tiles[indexOf(width, wall.x, wall.y)] = TILE.FLOOR;
    }
  }
  // A sprinkle of extra loops away from dead ends.
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (!isWall(maze, x, y)) continue;
      const horizontal = isFloor(maze, x - 1, y) && isFloor(maze, x + 1, y);
      const vertical = isFloor(maze, x, y - 1) && isFloor(maze, x, y + 1);
      if ((horizontal || vertical) && rng.chance(probability * 0.3)) {
        tiles[indexOf(width, x, y)] = TILE.FLOOR;
      }
    }
  }
}

/** Exit gate: one of the farthest cells from the start, by BFS distance. */
function pickExit(maze, rng) {
  const far = floorCells(maze)
    .filter((c) => maze.distances[indexOf(maze.width, c.x, c.y)] >= maze.maxDistance - 2)
    .filter((c) => !sameCell(c, maze.start));
  return rng.pick(far.length > 0 ? far : floorCells(maze));
}

/**
 * Three brass seals: prefer distant dead ends (a reason to explore), spaced
 * apart from each other and from the exit. Falls back to distant floor cells
 * if braiding ate too many dead ends.
 */
function placeSeals(maze, rng) {
  const reserved = [maze.start, maze.exit];
  const distanceOf = (c) => maze.distances[indexOf(maze.width, c.x, c.y)];
  const deadEnds = floorCells(maze)
    .filter((c) => floorDegree(maze, c.x, c.y) === 1)
    .filter((c) => distanceOf(c) >= maze.maxDistance * 0.35)
    .filter((c) => !reserved.some((r) => sameCell(r, c)));
  const farCells = floorCells(maze)
    .filter((c) => distanceOf(c) >= maze.maxDistance * 0.5)
    .filter((c) => !reserved.some((r) => sameCell(r, c)));

  const candidates = rng.shuffle(deadEnds.concat(farCells));
  // Farthest first, with the shuffle breaking ties differently per seed.
  candidates.sort((a, b) => distanceOf(b) - distanceOf(a));

  const seals = [];
  for (const cell of candidates) {
    if (seals.length >= SEALS_PER_DEPTH) break;
    if (seals.some((s) => sameCell(s, cell))) continue;
    if (seals.some((s) => manhattan(s, cell) < 6)) continue;
    if (manhattan(maze.exit, cell) < 3) continue;
    seals.push({ id: seals.length, x: cell.x, y: cell.y, collected: false });
  }
  // Relax spacing rather than ever shipping fewer than three seals.
  for (const cell of candidates) {
    if (seals.length >= SEALS_PER_DEPTH) break;
    if (seals.some((s) => sameCell(s, cell))) continue;
    seals.push({ id: seals.length, x: cell.x, y: cell.y, collected: false });
  }
  return seals;
}

/**
 * Two oil braziers near the one-third and two-thirds marks of the solution
 * route, nudged off reserved cells. They refill the lantern once each.
 */
function placeBraziers(maze, rng) {
  const reserved = [maze.start, maze.exit, ...maze.seals];
  const path = maze.solutionPath;
  const braziers = [];
  for (const fraction of [0.34, 0.68]) {
    const anchor = path[Math.min(path.length - 1, Math.floor(path.length * fraction))];
    const nearby = rng.shuffle(floorCells(maze).filter(
      (c) => manhattan(c, anchor) <= 3
        && !reserved.some((r) => sameCell(r, c))
        && !braziers.some((b) => sameCell(b, c)),
    ));
    nearby.sort((a, b) => manhattan(a, anchor) - manhattan(b, anchor));
    const fallback = floorCells(maze)
      .filter((c) => !reserved.some((r) => sameCell(r, c))
        && !braziers.some((b) => sameCell(b, c)))
      .sort((a, b) => manhattan(a, anchor) - manhattan(b, anchor) || a.y - b.y || a.x - b.x);
    const cell = nearby[0] || fallback[0] || anchor;
    braziers.push({ id: braziers.length, x: cell.x, y: cell.y, used: false });
  }
  return braziers;
}

/**
 * Three wardens, each patrolling a corridor route between two anchor cells.
 * Anchors sit well away from the start so a fresh depth never opens with an
 * instant catch, and routes stay out of the start's immediate neighbourhood.
 */
function placeWardens(maze, rng) {
  const reserved = [maze.start, maze.exit, ...maze.seals, ...maze.braziers];
  const distanceOf = (c) => maze.distances[indexOf(maze.width, c.x, c.y)];
  const anchors = rng.shuffle(floorCells(maze).filter(
    (c) => distanceOf(c) >= 10 && !reserved.some((r) => sameCell(r, c)),
  ));

  const wardens = [];
  const usedAnchors = [];
  for (const anchor of anchors) {
    if (wardens.length >= WARDENS_PER_DEPTH) break;
    if (usedAnchors.some((a) => manhattan(a, anchor) < 7)) continue;

    // Partner anchor: a good patrol length away, route clear of the start.
    const fromAnchor = bfsDistances(maze, anchor);
    const partners = rng.shuffle(anchors.filter((c) => {
      const d = fromAnchor[indexOf(maze.width, c.x, c.y)];
      return d >= 7 && d <= 16 && !sameCell(c, anchor);
    }));
    let path = null;
    for (const partner of partners) {
      const candidate = findPath(maze, anchor, partner);
      if (!candidate || candidate.length < 7) continue;
      if (candidate.some((c) => distanceOf(c) < 6)) continue;
      path = candidate;
      break;
    }
    if (!path) continue;

    usedAnchors.push(anchor);
    const startIndex = rng.int(0, path.length - 1);
    const cell = path[startIndex];
    wardens.push({
      id: wardens.length,
      x: cell.x, y: cell.y, px: cell.x, py: cell.y,
      path, pathIndex: startIndex,
      dir: rng.chance(0.5) ? 1 : -1,
      speed: maze.config.wardenSpeed,
      facing: 'down',
    });
  }
  // Fallback with relaxed spacing: a depth must always field three wardens.
  const fallbackCells = floorCells(maze).filter(
    (c) => distanceOf(c) >= 6 && !reserved.some((r) => sameCell(r, c)),
  );
  for (let i = wardens.length; i < WARDENS_PER_DEPTH && fallbackCells.length > 0; i += 1) {
    const anchor = fallbackCells[(i * 37) % fallbackCells.length];
    const fromAnchor = bfsDistances(maze, anchor);
    const partners = fallbackCells
      .filter((c) => fromAnchor[indexOf(maze.width, c.x, c.y)] >= 5)
      .sort((a, b) => fromAnchor[indexOf(maze.width, b.x, b.y)]
        - fromAnchor[indexOf(maze.width, a.x, a.y)]);
    if (partners.length === 0) break;
    const path = findPath(maze, anchor, partners[0]);
    if (!path || path.length < 2) break;
    wardens.push({
      id: wardens.length,
      x: anchor.x, y: anchor.y, px: anchor.x, py: anchor.y,
      path, pathIndex: 0, dir: 1,
      speed: maze.config.wardenSpeed,
      facing: 'down',
    });
  }
  return wardens;
}
