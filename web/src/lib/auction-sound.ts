/**
 * The live screen's sounds, played from short recordings in public/sounds:
 *
 *  - bid:  a cash "cha-ching" each time the price jumps (the clip Sanskar chose)
 *  - tick: a clock tick for each of the last ten seconds
 *  - end:  a ring bell when the clock runs out
 *  - pop:  the party poppers when the lot sells (with the confetti)
 *
 * Each file is fetched and decoded once, then played through Web Audio, so
 * sounds can overlap and start on time. A missing file is simply silent.
 *
 * Browsers only allow sound after the viewer has touched the page. Sound is
 * on by default: the live screen tries to start it straight away (that works
 * when the viewer arrived by clicking inside the site, e.g. "Start lot" in
 * the admin), and otherwise starts it on the first click or key anywhere.
 */

const FILES = { bid: "/sounds/bid.mp3", tick: "/sounds/tick.mp3", end: "/sounds/end.mp3", pop: "/sounds/pop.mp3" } as const;
type Name = keyof typeof FILES;

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
const buffers: Partial<Record<Name, AudioBuffer>> = {};
let loading: Promise<void> | null = null;

function load(c: AudioContext): Promise<void> {
  loading ??= Promise.all(
    (Object.keys(FILES) as Name[]).map(async (name) => {
      try {
        const res = await fetch(FILES[name]);
        if (!res.ok) return;
        buffers[name] = await c.decodeAudioData(await res.arrayBuffer());
      } catch {
        // not there, or not decodable: that sound stays silent
      }
    }),
  ).then(() => undefined);
  return loading;
}

/**
 * Try to start the sound. Succeeds from a click or key press, or straight away
 * when the browser already allows sound on this page; otherwise returns false.
 */
export async function unlockSound(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  // Before the first click or key press the browser would refuse to start it (and say so in
  // the console), so wait for one; userActivation is missing only in browsers that predate it.
  if (!ctx && navigator.userActivation && !navigator.userActivation.hasBeenActive) return false;
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = 0.9;
    out.connect(ctx.destination);
  }
  // without a user gesture resume() may never settle, so don't wait on it for long
  if (ctx.state !== "running") await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 400))]);
  void load(ctx);
  return ctx.state === "running";
}

/** The bid sound still ringing, if any: a new bid cuts it off so two never stack into an echo. */
let lastBid: { src: AudioBufferSourceNode; g: GainNode } | null = null;

function play(name: Name, { at = 0, gain = 1, rate = 1 }: { at?: number; gain?: number; rate?: number } = {}) {
  if (!ctx || !out || ctx.state !== "running") return null;
  const buf = buffers[name];
  if (!buf) return null;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g).connect(out);
  src.start(ctx.currentTime + at);
  return { src, g };
}

function playBid() {
  if (ctx && lastBid) {
    // a 30 ms fade, not a hard stop, so the cut doesn't click
    const t = ctx.currentTime;
    lastBid.g.gain.setTargetAtTime(0, t, 0.01);
    lastBid.src.stop(t + 0.05);
  }
  lastBid = play("bid", { gain: 1 });
}

export const sounds = {
  /** The price jumps. */
  bid: () => playBid(),
  /** One of the last ten seconds; each a touch higher and louder than the one before. */
  tick: (secondsLeft: number) => play("tick", { gain: 0.5 + (10 - secondsLeft) * 0.05, rate: 1 + (10 - secondsLeft) * 0.015 }),
  /** The clock runs out. */
  end: () => void play("end", { gain: 0.9 }),
  /** The lot sells: a popper from each corner, a beat apart, like the confetti. */
  pop: (delay = 0) => {
    play("pop", { at: delay, gain: 1, rate: 1 });
    play("pop", { at: delay + 0.14, gain: 0.85, rate: 1.08 });
  },
};
