// Unit test for the shipped classifier block.
// Pulls the marked block out of index.html, so what is tested is what ships.
const fs = require('fs');
const path = '/workspace/proto/index.html';
const html = fs.readFileSync(path, 'utf8');
const start = html.indexOf('/*<<CLASSIFIER*/');
const end = html.indexOf('/*CLASSIFIER>>*/');
if (start < 0 || end < 0) { console.error('classifier markers missing'); process.exit(1); }
const block = html.slice(start + '/*<<CLASSIFIER*/'.length, end);

const factory = new Function(block + '\nreturn { createLocalBackend, readHand, SIGNS, SCORERS, FINGERS };');
const { createLocalBackend, readHand, SIGNS } = factory();

// --- build synthetic hands -------------------------------------------------
// 21 landmarks in image coords, palm = distance from wrist to middle knuckle = 1 unit.
// Each finger is a 4 joint chain; a curled finger folds back at every joint.
const FINGER_ANGLE = { index: -0.28, middle: -0.04, ring: 0.20, pinky: 0.44 };
const PALM = 0.26;                           // wrist to middle knuckle, in image units
const SEG = [0.70 * PALM, 0.45 * PALM, 0.35 * PALM];   // mcp->pip, pip->dip, dip->tip
const CHAIN = {
  thumb:  [2, 3, 4],
  index:  [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring:   [13, 14, 15, 16],
  pinky:  [17, 18, 19, 20]
};

function rot(v, deg) {
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

function makeHand(extended, { pinch = false, thumbUp = false } = {}) {
  const lm = new Array(21).fill(null);
  lm[0] = { x: 0.5, y: 0.88, z: 0 };
  const knuckleX = { index: 0.40, middle: 0.47, ring: 0.54, pinky: 0.60 };

  for (const f of ['index', 'middle', 'ring', 'pinky']) {
    const on = extended.includes(f);
    const a = FINGER_ANGLE[f];
    let dir = { x: Math.sin(a), y: -Math.cos(a) };
    let p = { x: knuckleX[f], y: 0.62 };
    lm[CHAIN[f][0]] = { ...p, z: 0 };
    for (let i = 1; i < 4; i++) {
      p = { x: p.x + dir.x * SEG[i - 1], y: p.y + dir.y * SEG[i - 1] };
      lm[CHAIN[f][i]] = { ...p, z: 0 };
      if (!on) dir = rot(dir, 75);
    }
  }

  const tOn = extended.includes('thumb');
  lm[2] = { x: 0.42, y: 0.80, z: 0 };
  let td = thumbUp ? { x: -0.25, y: -1 } : { x: -1, y: -0.35 };
  const tl = Math.hypot(td.x, td.y); td = { x: td.x / tl, y: td.y / tl };
  if (!tOn) td = { x: 0.55, y: -0.83 };
  let tp = { x: 0.42, y: 0.80 };
  for (let i = 1; i < 3; i++) {
    tp = { x: tp.x + td.x * SEG[i - 1] * 0.75, y: tp.y + td.y * SEG[i - 1] * 0.75 };
    lm[2 + i] = { ...tp, z: 0 };
    if (!tOn) td = rot(td, -60);
  }

  if (pinch) lm[4] = { x: lm[8].x + 0.015, y: lm[8].y + 0.015, z: 0 };
  return lm.map((q) => q || { x: 0.5, y: 0.5, z: 0 });
}

const CASES = [
  ['WAIT',     ['thumb', 'index', 'middle', 'ring', 'pinky'], {}],
  ['HELP',     [], {}],
  ['YES',      ['thumb'], { thumbUp: true }],
  ['NO',       ['index', 'middle'], {}],
  ['MINUTE',   ['index'], {}],
  ['THANKS',   ['middle', 'ring', 'pinky'], { pinch: true }],
  ['HOSPITAL', ['thumb', 'index'], {}],
  ['WATER',    ['thumb', 'pinky'], {}]
];

const backend = createLocalBackend();
let pass = 0, fail = 0;

(async () => {
  for (const [want, ext, opts] of CASES) {
    const lm = makeHand(ext, opts);
    const res = await backend.classify({ hands: [{ landmarks: lm, score: 1 }] });
    const ok = res.sign === want && res.confidence >= 0.62;
    if (ok) pass++; else fail++;
    const scores = Object.entries(res.scores).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ');
    console.log(`${ok ? 'PASS' : 'FAIL'}  want=${want.padEnd(9)} got=${String(res.sign).padEnd(9)} conf=${res.confidence.toFixed(2)}  top: ${scores}`);
  }
  // the ambiguous case the gate must catch: a half open fist must not speak
  const mushy = makeHand(['index'], { thumbUp: true });
  const res = await backend.classify({ hands: [{ landmarks: mushy, score: 1 }] });
  console.log(`gate check: half open fist -> ${res.sign} conf=${res.confidence.toFixed(2)} (must be < 0.62 to stay silent: ${res.confidence < 0.62 ? 'yes' : 'NO'})`);
  console.log(`\n${pass} pass, ${fail} fail, ${SIGNS.length} signs defined`);
  process.exit(fail ? 1 : 0);
})();
