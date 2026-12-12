/**
 * rng.js — deterministic seeded randomness.
 *
 * Every maze in The Lantern Cartographer is generated from a seed, so a given
 * `seed + depth` pair always produces the exact same labyrinth. That is what
 * makes the `?shot=...&seed=N` screenshot poses reproducible.
 *
 * The core generator is mulberry32: tiny, fast, and good enough for level
 * generation (this is not cryptography and does not pretend to be).
 */

/**
 * Turn any seed (number or string) into a well-mixed uint32.
 * FNV-1a over the string form, finished with a murmur-style avalanche so
 * neighbouring seeds ("7" and "8") land far apart in the output space.
 *
 * @param {number|string} seed
 * @returns {number} unsigned 32-bit integer
 */
export function hashSeed(seed) {
  const text = String(seed);
  let hash = 0x811c9dc5; // FNV offset basis
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193); // FNV prime
  }
  // Avalanche: spread low-bit differences across the whole word.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/**
 * mulberry32 PRNG. Returns a function producing floats in [0, 1).
 *
 * @param {number} state uint32 starting state
 * @returns {() => number}
 */
export function mulberry32(state) {
  let a = state >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Create a friendly RNG object around mulberry32.
 *
 * @param {number|string} seed
 * @returns {{
 *   next: () => number,
 *   float: (min?: number, max?: number) => number,
 *   int: (min: number, max: number) => number,
 *   chance: (probability: number) => boolean,
 *   pick: <T>(items: readonly T[]) => T,
 *   shuffle: <T>(items: T[]) => T[],
 *   fork: (label: string) => ReturnType<typeof createRng>,
 * }}
 */
export function createRng(seed) {
  const next = mulberry32(hashSeed(seed));

  const rng = {
    /** Raw float in [0, 1). */
    next,

    /** Float in [min, max). Defaults to [0, 1). */
    float(min = 0, max = 1) {
      return min + next() * (max - min);
    },

    /** Integer in [min, max], both ends inclusive. */
    int(min, max) {
      const lo = Math.ceil(min);
      const hi = Math.floor(max);
      return lo + Math.floor(next() * (hi - lo + 1));
    },

    /** True with the given probability (0..1). */
    chance(probability) {
      return next() < probability;
    },

    /** One uniformly chosen element. Throws on an empty array. */
    pick(items) {
      if (items.length === 0) throw new Error('rng.pick: empty array');
      return items[Math.floor(next() * items.length)];
    },

    /** In-place Fisher–Yates shuffle; returns the same array. */
    shuffle(items) {
      return shuffleInPlace(items, next);
    },

    /**
     * Derive an independent stream from this seed plus a label, e.g.
     * rng.fork('wardens'). Lets each generation stage (layout, placement,
     * patrols) draw from its own stream so tweaking one stage does not
     * reshuffle the others.
     */
    fork(label) {
      return createRng(`${seed}:${label}`);
    },
  };

  return rng;
}

/**
 * Shuffle an array in place using any `() => [0,1)` source.
 * Exported standalone for callers that already hold a raw next() function.
 *
 * @template T
 * @param {T[]} items
 * @param {() => number} next
 * @returns {T[]} the same array, shuffled
 */
export function shuffleInPlace(items, next) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

/**
 * Return a shuffled copy, leaving the input untouched.
 *
 * @template T
 * @param {readonly T[]} items
 * @param {{ next: () => number }} rng
 * @returns {T[]}
 */
export function shuffled(items, rng) {
  return shuffleInPlace(items.slice(), rng.next);
}

/**
 * Pick one element using an RNG object from createRng().
 *
 * @template T
 * @param {readonly T[]} items
 * @param {{ pick: (items: readonly T[]) => T }} rng
 * @returns {T}
 */
export function pick(items, rng) {
  return rng.pick(items);
}
