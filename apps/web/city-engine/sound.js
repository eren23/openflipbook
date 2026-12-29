// Sound. The page makes all of it. Noise through filters is what goes on all the time, short tones are what happens once. No sound files.
import { clamp, dice, ease } from "./rules.mjs";

// what goes on all the time: which noise, a filter [kind, Hz, width], how it swells [times a second, how much], loudness, and if one hears it in the street or in the house
const BEDS = {
  wind: { of: "brown", filter: ["lowpass", 420, 0.5], swell: [0.11, 0.5], loud: 0.5 },
  water: { of: "white", filter: ["bandpass", 700, 0.5], swell: [0.35, 0.35], loud: 0.5 },
  rain: { of: "white", filter: ["highpass", 1900, 0.3], swell: [0.2, 0.12], loud: 0.32 },
  crickets: { of: "crickets", loud: 0.12 },
  few: { of: "few", loud: 0.24 },
  many: { of: "many", loud: 0.22 },
  guests: { of: "many", loud: 0.3, room: true },
  table: { of: "few", loud: 0.3, room: true },
  fire: { of: "brown", filter: ["lowpass", 210, 0.6], swell: [1.7, 0.4], loud: 0.35, room: true },
};
// what happens once. noise or a wave from Hz to Hz, a filter, seconds, loudness, the metres at which it is half as loud, parts: [times the Hz, loudness, seconds], again: seconds of the next ones
const ONCE = {
  step: { noise: ["bandpass", 1500, 0.9], d: 0.045, loud: 2.4, half: 3 },
  soft: { noise: ["lowpass", 420, 0.5], d: 0.08, loud: 4.5, half: 3 },
  board: { noise: ["lowpass", 260, 1.6], d: 0.1, loud: 7, half: 4 },
  hoof: { wave: "triangle", hz: [980, 520], d: 0.05, loud: 0.16, half: 8 },
  honk: { wave: "sawtooth", hz: [470, 330], filter: ["bandpass", 1150, 2.5], d: 0.17, loud: 0.3, half: 7, again: [0.26] },
  chirp: { wave: "sine", hz: [3300, 4300], d: 0.06, loud: 0.05, half: 14, again: [0.1, 0.21, 0.3] },
  gull: { wave: "sawtooth", hz: [1250, 780], filter: ["bandpass", 1500, 3], d: 0.34, loud: 0.12, half: 22, again: [0.45, 0.85] },
  owl: { wave: "sine", hz: [390, 350], d: 0.5, loud: 0.08, half: 30, again: [0.85] },
  clink: {
    wave: "sine",
    hz: [1850, 1850],
    parts: [
      [1, 0.5, 0.3],
      [2.76, 0.4, 0.2],
      [5.4, 0.25, 0.1],
    ],
    loud: 0.16,
    half: 9,
    again: [0.24],
  },
  crackle: { noise: ["highpass", 2600, 0.4], d: 0.012, loud: 0.25, half: 2.5 },
  mug: {
    wave: "sine",
    hz: [2300, 2280],
    parts: [
      [1, 0.5, 0.07],
      [2.4, 0.3, 0.05],
    ],
    loud: 0.07,
    half: 4,
  },
  bell: {
    wave: "sine",
    hz: [196, 196],
    parts: [
      [0.5, 0.5, 7],
      [1, 0.8, 5.5],
      [1.19, 0.5, 4.4],
      [1.5, 0.3, 3.4],
      [2, 0.5, 2.8],
      [2.66, 0.22, 1.7],
      [3.01, 0.16, 1.2],
      [4.1, 0.12, 0.8],
    ],
    loud: 0.1,
    half: 200,
  },
};
const VOWELS = [
    [730, 1090],
    [530, 1840],
    [290, 2250],
    [570, 840],
    [320, 870],
    [490, 1350],
    [660, 1720],
  ],
  RATE = 22050;
const make = (seconds, f) => {
  const b = new AudioBuffer({ length: Math.round(seconds * RATE), sampleRate: RATE }),
    a = b.getChannelData(0);
  f(a);
  return b;
};
function level(a) {
  let s = 0;
  for (const v of a) s += v * v;
  const k = 0.12 / Math.sqrt(s / a.length || 1);
  for (let i = 0; i < a.length; i++) a[i] *= k;
} // each noise is equally loud
async function voices(n, seconds) {
  // n people who speak syllables of no language. The last second fades into the first, so that it goes round
  const c = new OfflineAudioContext(1, (seconds + 1) * RATE, RATE),
    r = dice(n, seconds, 5);
  for (let i = 0; i < n; i++) {
    const low = r.is(0.5),
      f = low ? r.in(95, 140) : r.in(165, 235),
      o = c.createOscillator(),
      e = c.createGain();
    o.type = "sawtooth";
    e.gain.value = 0;
    e.connect(c.destination);
    const bands = [
      [500, 5, 1],
      [1500, 7, 0.45],
      [2700, 8, 0.15],
    ].map(([hz, Q, g]) => {
      const b = c.createBiquadFilter(),
        a = c.createGain();
      b.type = "bandpass";
      b.frequency.value = hz;
      b.Q.value = Q;
      a.gain.value = g;
      o.connect(b).connect(a).connect(e);
      return b;
    });
    for (let t = r.in(0, 2.4) - (n > 5 ? 2 : 0); t < seconds + 0.8; t += r.in(0.4, 2.4))
      for (let k = 0, words = r.int(3, 10), top = f * r.in(0.95, 1.25); k < words && t < seconds + 0.8; k++) {
        const d = r.in(0.1, 0.25),
          [a, b] = r.pick(VOWELS);
        if (t > 0) {
          o.frequency.setTargetAtTime(top * (1 - (0.2 * k) / words) * r.in(0.94, 1.08), t, 0.03);
          bands[0].frequency.setTargetAtTime(a * (low ? 1 : 1.15), t, 0.025);
          bands[1].frequency.setTargetAtTime(b * (low ? 1 : 1.15), t, 0.025);
          e.gain.setTargetAtTime(r.in(0.5, 1), t, 0.018);
          e.gain.setTargetAtTime(0, t + d * 0.7, 0.03);
        }
        t += d;
      }
    o.start();
  }
  const q = (await c.startRendering()).getChannelData(0);
  return make(seconds, (a) => {
    a.set(q.subarray(0, a.length));
    for (let i = 0; i < RATE; i++) a[i] = q[i] * Math.sin((i / RATE) * 1.5708) + q[a.length + i] * Math.cos((i / RATE) * 1.5708);
    level(a);
  });
}
export async function prepare() {
  // while the page loads
  const [few, many] = await Promise.all([voices(3, 13), voices(26, 11)]),
    white = make(5, (a) => {
      for (let i = 0; i < a.length; i++) a[i] = Math.random() * 2 - 1;
      level(a);
    }),
    brown = make(7, (a) => {
      let v = 0;
      for (let i = 0; i < a.length; i++) a[i] = v = v * 0.985 + (Math.random() * 2 - 1) * 0.15;
      const n = 2000;
      for (let i = 0; i < n; i++) a[i] = mixed(a, i, n);
      level(a);
    }),
    crickets = make(3, (a) => {
      for (let i = 0; i < a.length; i++) {
        const t = i / RATE;
        for (const [hz, beat, o] of [
          [4150, 1, 0],
          [4620, 1.333, 0.3],
        ]) {
          const q = (t * beat + o) % 1;
          if (q < 0.34) a[i] += Math.sin(6.2832 * hz * t) * Math.max(0, Math.sin(6.2832 * 27 * t)) * Math.sin((q / 0.34) * 3.1416);
        }
      }
      level(a);
    });
  return { few, many, white, brown, crickets };
}
const mixed = (a, i, n) => {
  const t = i / n;
  return a[i] * t + a[a.length - n + i] * (1 - t);
};

export function sound(S, { me, folk, air, land, inside, global }) {
  // S: what prepare() made. inside: gives the open house while one stands in it. global: from its frame to the city
  const c = new AudioContext(),
    gain = (to, v = 1) => {
      const g = c.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    },
    film = c.createMediaStreamDestination(),
    press = c.createDynamicsCompressor(),
    out = gain(press, 0.9);
  press.connect(c.destination);
  press.connect(film);
  const wall = c.createBiquadFilter();
  wall.frequency.value = 2e4;
  wall.connect(out);
  const street = gain(wall),
    room = gain(out),
    hall = c.createConvolver(),
    echo = c.createBuffer(1, 1.2 * c.sampleRate, c.sampleRate);
  echo.getChannelData(0).forEach((_, i, a) => {
    a[i] = (Math.random() * 2 - 1) * Math.exp((-i / c.sampleRate) * 6);
  });
  hall.buffer = echo;
  hall.connect(gain(out, 0.22));
  street.connect(hall);
  const big = gain(hall, 0);
  room.connect(big);
  const play = (buffer, to, loop) => {
      const n = c.createBufferSource();
      n.buffer = buffer;
      n.loop = loop;
      n.connect(to);
      return n;
    },
    filter = ([type, hz, q], to) => {
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      f.Q.value = q;
      f.connect(to);
      return f;
    },
    beds = {};
  for (const [k, b] of Object.entries(BEDS)) {
    const g = gain(b.room ? room : street, 0);
    let to = g;
    if (b.swell) {
      to = gain(g);
      const o = c.createOscillator();
      o.frequency.value = b.swell[0];
      o.connect(gain(to.gain, b.swell[1]));
      o.start();
    }
    play(S[b.of], b.filter ? filter(b.filter, to) : to, true).start(0, Math.random() * 3);
    beds[k] = g;
  }
  const set = (k, v) => beds[k].gain.setTargetAtTime(v * BEDS[k].loud, c.currentTime, 0.35);
  function once(kind, d, dx = 0, dz = 0, k = 1, indoor = false) {
    // d: metres away, dx, dz: the way to it
    const o = ONCE[kind],
      v = (o.loud * k) / (1 + (d / o.half) ** 2);
    if (v < 0.004) return;
    const pan = c.createStereoPanner();
    pan.pan.value = d < 0.3 ? 0 : clamp(Math.sin(Math.atan2(dx, -dz) - me.yaw) * Math.min(1, d / 2.5) * 0.8, -1, 1);
    pan.connect(indoor ? room : street);
    for (const late of [0, ...(o.again ?? [])]) {
      const t = c.currentTime + 0.01 + late,
        bend = 0.94 + Math.random() * 0.12;
      for (const [times, part, d_] of o.parts ?? [[1, 1, o.d]]) {
        const e = gain(o.filter ? filter(o.filter, pan) : pan, 0);
        e.gain.setValueAtTime(0, t);
        e.gain.linearRampToValueAtTime(v * part, t + Math.min(0.02, d_ * 0.15));
        e.gain.exponentialRampToValueAtTime(v * part * 0.001, t + d_ * (o.noise ? 2.2 : 1.3));
        let n;
        if (o.noise) n = play(S.white, filter([o.noise[0], o.noise[1] * bend, o.noise[2]], e), true);
        else {
          n = c.createOscillator();
          n.type = o.wave;
          n.frequency.setValueAtTime(o.hz[0] * times * (o.parts ? 1 : bend), t);
          n.frequency.exponentialRampToValueAtTime(o.hz[1] * times * (o.parts ? 1 : bend), t + d_);
          n.connect(e);
        }
        o.noise ? n.start(t, Math.random() * 4) : n.start(t);
        n.stop(t + d_ * 2.4 + 0.05);
      }
    }
  }
  document.addEventListener("visibilitychange", () => (document.hidden ? c.suspend() : c.resume()));
  const smiths = (folk.life.tagged.shop ?? []).filter((q) => q.house.trade === "smith"),
    towers = folk.life.tagged.tower ?? [],
    far = (q) => Math.hypot(q.x - me.x, q.z - me.z);
  let on = true,
    wait = 0,
    foot = 0,
    hour = Math.floor(air.T),
    beat = 0,
    tolls = 0,
    toll = 0;
  return {
    c,
    out,
    stream: film.stream,
    toggle() {
      on = !on;
      out.gain.setTargetAtTime(on ? 0.9 : 0, c.currentTime, 0.08);
      return on;
    },
    tick(dt) {
      const h = air.T % 24,
        home = inside(),
        day = ease(5, 6.4, h) * (1 - ease(19.4, 21, h)),
        rain = air.now[1] * (1 - air.snow),
        off = land.outside(me.x, me.z),
        often = (rate) => Math.random() < rate * dt;
      {
        const n = Math.floor(me.walked / 0.78);
        if (n !== foot) {
          foot = n;
          once(home ? (home.q.floors[home.k].i > 0 ? "board" : "step") : off > 4 ? "soft" : "step", 0, 0, 0, 0.55, !!home);
        }
      }
      for (const p of folk.near) {
        const v = p.view,
          d = v?.d;
        if (d === undefined || d > 40) continue;
        const dx = v.x - me.x,
          dz = v.z - me.z,
          cart = p.body === "cart";
        if (v.stride > 0.2 && (cart || (p.body === "person" && d < 14))) {
          const f = Math.floor(v.phase / (cart ? 1.5708 : 3.1416));
          if (f !== v.foot) {
            if (v.foot !== undefined) once(cart ? "hoof" : off > 4 ? "soft" : "step", d, dx, dz, cart ? 1 : 0.4);
            v.foot = f;
          }
        } else if (p.body === "goose" && often(0.05)) once("honk", d, dx, dz);
      }
      if (!home || day > 0.5) {
        const a = Math.random() * 6.28,
          d = 8 + Math.random() * 30,
          to = [d, Math.sin(a) * d, Math.cos(a) * d];
        if (often(0.3 * day * (1 - rain))) once("chirp", ...to);
        if (often(0.09 * day) && land.river(me.x, me.z) < 70) once("gull", ...to);
        if (off > 10 && often(0.035 * (1 - day))) once("owl", ...to);
      }
      beat -= dt;
      if (beat < 0) {
        beat = 1.15 + Math.random() * 0.5;
        if (h > 6.6 && h < 18.6)
          for (const q of smiths) {
            const d = far(q);
            if (d < 45) once("clink", Math.max(1.5, d), q.x - me.x, q.z - me.z, 1, home?.h === q.house);
          }
      }
      if (Math.floor(air.T) !== hour) {
        hour = Math.floor(air.T);
        if (air.rate <= 1) {
          tolls = hour % 12 || 12;
          toll = 0;
        }
      }
      if (tolls && (toll -= dt) < 0) {
        toll = 2.1;
        tolls--;
        const q = towers.reduce((a, b) => (!a || far(b) < far(a) ? b : a), null);
        if (q) once("bell", far(q), q.x - me.x, q.z - me.z);
      }
      const fire = !home
        ? 99
        : home.q.floors[home.k].items
            .filter((e) => /fire|forge|oven/.test(e.kind))
            .reduce((a, e) => {
              const [x, z] = global(home.h, e.u, e.v);
              return Math.min(a, Math.hypot(x - me.x, z - me.z));
            }, 99);
      if (fire < 9 && often(7)) once("crackle", fire, 0, 0, Math.random(), true);
      const guests = home ? [...(folk.room?.list.values() ?? [])].filter((q) => !/sleep|pray/.test(q.act)).length : 0,
        mugs = /tavern|castle/.test(home?.q.use === "hall" ? home.h.hall : home?.q.use);
      if (mugs && guests > 2 && often(0.35)) once("mug", 3, Math.random() - 0.5, 0.1, 1, true);
      if ((wait -= dt) > 0) return;
      wait = 0.2;
      let few = 0,
        many = 0;
      for (const p of folk.near)
        if (p.body === "person" && p.view) {
          const d = p.view.d;
          if (d < 9 && !p.view.on) few++;
          many += 1 / (1 + (d / 13) ** 2);
        }
      const w = land.river(me.x, me.z),
        high = Math.max(0, me.y - land.height(me.x, me.z));
      set("wind", 0.16 + 0.3 * ease(0, 120, off) + Math.min(0.5, high * 0.012) + 0.2 * rain);
      set("water", w < 0 ? 1 : (1 - ease(0, 45, w)) ** 2);
      set("rain", rain);
      set("crickets", (1 - day) * (1 - rain) * ease(0, 40, off));
      set("few", 1 - Math.exp(-few / 4));
      set("many", 1 - Math.exp(-many / 30));
      set("guests", home ? (1 - Math.exp(-guests / 9)) * (mugs ? 1 : 0.55) : 0);
      set("table", mugs ? Math.min(1, guests / 3) * 0.7 : 0);
      set("fire", fire < 9 ? 1 / (1 + fire * fire * 0.2) : 0);
      wall.frequency.setTargetAtTime(home ? 650 : 2e4, c.currentTime, 0.12);
      street.gain.setTargetAtTime(home ? 0.55 : 1, c.currentTime, 0.12);
      big.gain.setTargetAtTime(home?.q.use === "hall" ? 2.2 : 0, c.currentTime, 0.12);
    },
  };
}
