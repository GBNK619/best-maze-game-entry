/**
 * audio.js — tiny WebAudio synth for The Lantern Cartographer.
 *
 * Every sound is generated with oscillators and filtered noise; there are no
 * audio files and no network requests. The AudioContext is created lazily on
 * the first user gesture (browser autoplay rules), so constructing the engine
 * is always safe — including in headless screenshot poses, which stay silent.
 */

/**
 * Create a sound engine.
 *
 * @returns {{
 *   unlock: () => void,
 *   setMuted: (muted: boolean) => boolean,
 *   toggleMute: () => boolean,
 *   isMuted: () => boolean,
 *   play: (name: string) => void,
 *   step: () => void, seal: () => void, gate: () => void,
 *   win: () => void, warning: () => void, click: () => void,
 *   brazier: () => void, caught: () => void, descend: () => void,
 * }}
 */
export function createAudio() {
  let context = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;
  const lastPlayedAt = new Map();

  /** Create/resume the context. Call from a click or key handler. */
  function unlock() {
    if (typeof window === 'undefined') return;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!context) {
      context = new AudioCtor();
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(context.destination);
      // One second of white noise, reused by steps and whooshes.
      noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume();
  }

  function setMuted(next) {
    muted = Boolean(next);
    if (master && context) {
      master.gain.setTargetAtTime(muted ? 0 : 0.5, context.currentTime, 0.01);
    }
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function isMuted() {
    return muted;
  }

  /** Throttle repeat-prone sounds (footsteps, warnings). */
  function throttled(name, minGapMs) {
    const now = performance.now();
    const last = lastPlayedAt.get(name) || -Infinity;
    if (now - last < minGapMs) return true;
    lastPlayedAt.set(name, now);
    return false;
  }

  /** One enveloped oscillator tone. */
  function tone({ freq, endFreq, type = 'sine', at = 0, duration = 0.2, gain = 0.2 }) {
    if (!context || !master || muted) return;
    const start = context.currentTime + at;
    const osc = context.createOscillator();
    const env = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration);
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(gain, start + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(env).connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  /** One enveloped burst of filtered noise. */
  function noise({ at = 0, duration = 0.12, gain = 0.12, filterFreq = 800, type = 'lowpass' }) {
    if (!context || !master || !noiseBuffer || muted) return;
    const start = context.currentTime + at;
    const source = context.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    const env = context.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(gain, start + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter).connect(env).connect(master);
    source.start(start);
    source.stop(start + duration + 0.05);
  }

  const sounds = {
    /** Soft stone footstep. */
    step() {
      if (throttled('step', 110)) return;
      noise({ duration: 0.07, gain: 0.05, filterFreq: 420 });
    },

    /** UI / bump click. */
    click() {
      tone({ freq: 660, type: 'triangle', duration: 0.06, gain: 0.08 });
    },

    /** Brass seal pickup: bright two-note chime. */
    seal() {
      tone({ freq: 1318.5, type: 'sine', duration: 0.35, gain: 0.16 }); // E6
      tone({ freq: 1975.5, type: 'sine', at: 0.09, duration: 0.45, gain: 0.14 }); // B6
      tone({ freq: 2637, type: 'triangle', at: 0.09, duration: 0.3, gain: 0.05 }); // E7 shimmer
    },

    /** Gate unsealing: low stone rumble rising into a major chord. */
    gate() {
      noise({ duration: 0.9, gain: 0.1, filterFreq: 160 });
      tone({ freq: 98, endFreq: 130.8, type: 'triangle', duration: 0.9, gain: 0.16 });
      [261.6, 329.6, 392].forEach((freq, i) => {
        tone({ freq, type: 'sine', at: 0.35 + i * 0.12, duration: 0.8, gain: 0.1 });
      });
    },

    /** Brazier refill: warm whoosh and a soft flare. */
    brazier() {
      noise({ duration: 0.5, gain: 0.09, filterFreq: 900, type: 'bandpass' });
      tone({ freq: 392, endFreq: 587.3, type: 'sine', at: 0.05, duration: 0.4, gain: 0.08 });
    },

    /** Warden nearby / low oil: low pulsing warning. */
    warning() {
      if (throttled('warning', 900)) return;
      tone({ freq: 185, type: 'triangle', duration: 0.16, gain: 0.1 });
      tone({ freq: 185, type: 'triangle', at: 0.2, duration: 0.16, gain: 0.1 });
    },

    /** Caught by a warden: descending dissonant sting. */
    caught() {
      tone({ freq: 466.2, endFreq: 233.1, type: 'sawtooth', duration: 0.45, gain: 0.07 });
      tone({ freq: 440, endFreq: 220, type: 'triangle', duration: 0.45, gain: 0.12 });
      noise({ duration: 0.3, gain: 0.06, filterFreq: 300 });
    },

    /** Descending to the next depth: slow downward arpeggio. */
    descend() {
      [523.3, 440, 349.2, 261.6].forEach((freq, i) => {
        tone({ freq, type: 'triangle', at: i * 0.14, duration: 0.5, gain: 0.1 });
      });
    },

    /** Victory arpeggio. */
    win() {
      [523.3, 659.3, 784, 1046.5, 1318.5].forEach((freq, i) => {
        tone({ freq, type: 'triangle', at: i * 0.13, duration: 0.7, gain: 0.13 });
        tone({ freq: freq * 2, type: 'sine', at: i * 0.13, duration: 0.4, gain: 0.04 });
      });
      tone({ freq: 261.6, type: 'sine', at: 0.65, duration: 1.1, gain: 0.1 });
    },
  };

  /** Play a named sound; unknown names are ignored. */
  function play(name) {
    const sound = sounds[name];
    if (sound) sound();
  }

  return {
    unlock,
    setMuted,
    toggleMute,
    isMuted,
    play,
    step: sounds.step,
    seal: sounds.seal,
    gate: sounds.gate,
    win: sounds.win,
    warning: sounds.warning,
    click: sounds.click,
    brazier: sounds.brazier,
    caught: sounds.caught,
    descend: sounds.descend,
  };
}
