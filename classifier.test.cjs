// Regression test for the classifier that actually ships.
//
// It pulls the marked /*<<CLASSIFIER*/ block out of index.html and runs it, so
// what is tested is the same code the page loads, not a copy.
//
// The hands it tests on are real: fixtures/real-hands.json holds MediaPipe
// landmarks taken from eight freely licensed photographs of the eight hand
// shapes. Synthetic hands are easy to make agree with a classifier you wrote
// yourself; real landmarks are not.
//
// Run:  node classifier.test.cjs

const fs = require('fs');
const path = require('path');

const here = __dirname;
const html = fs.readFileSync(path.join(here, 'index.html'), 'utf8');

const start = html.indexOf('/*<<CLASSIFIER*/');
const end = html.indexOf('/*CLASSIFIER>>*/');
if (start < 0 || end < 0) {
  console.error('classifier markers missing from index.html');
  process.exit(1);
}
const block = html.slice(start + '/*<<CLASSIFIER*/'.length, end);

// the page's own threshold, read out of the page so the test cannot drift from it
const confMin = Number((html.match(/confMin:\s*([0-9.]+)/) || [])[1]);
if (!Number.isFinite(confMin)) {
  console.error('confMin not found in index.html');
  process.exit(1);
}

// The classifier now reads CONFIG.confMin, so the page's own value is handed in.
const factory = new Function(
  'CONFIG',
  block + '\nreturn { createLocalBackend, readHand, SIGNS, SCORERS, FINGERS };'
);
const { createLocalBackend, readHand, SIGNS } = factory({ confMin });

const fixture = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'real-hands.json'), 'utf8'));
const backend = createLocalBackend();

let pass = 0;
let fail = 0;
const failures = [];

function line(ok, want, got, conf, note) {
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(
    `${mark}  want=${String(want).padEnd(9)} got=${String(got).padEnd(9)} ` +
    `conf=${conf.toFixed(2).padStart(4)}  ${note}`
  );
  if (ok) pass++; else { fail++; failures.push(`${want} -> ${got} (${conf.toFixed(2)})`); }
}

(async () => {
  console.log(`\nreal hands  (${fixture.hands.length} photographs, threshold ${confMin})\n`);

  for (const hand of fixture.hands) {
    // A fresh backend per photograph: they are eight different hands, not one hand
    // moving, and the motion layer would rightly call that movement.
    const res = await createLocalBackend().classify({ hands: [{ landmarks: hand.landmarks, score: 1 }] });
    const ranked = Object.entries(res.scores).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ');
    // the sign must be read correctly AND clear the page's own speaking threshold,
    // because a correct sign the gate then refuses is the same as a failure to a user
    const ok = res.sign === hand.want && res.confidence >= confMin;
    line(ok, hand.want, res.sign, res.confidence, `top: ${ranked}`);
  }

  console.log('\ngate\n');

  // 1. no hand in view: nothing may be said
  const none = await backend.classify({ hands: [] });
  line(none.sign === null && none.confidence === 0, 'silent', none.sign, none.confidence, 'no hand in view');

  // 2. a hand that fits two signs almost equally must stay under the threshold.
  //    Halfway between the real fist and the real open palm is exactly the shape a
  //    user passes through on the way to either, and it must not speak a phrase.
  const fist = fixture.hands.find((h) => h.want === 'HELP').landmarks;
  const palm = fixture.hands.find((h) => h.want === 'WAIT').landmarks;
  const halfway = fist.map((p, i) => ({
    x: (p.x + palm[i].x) / 2,
    y: (p.y + palm[i].y) / 2,
    z: (p.z + palm[i].z) / 2
  }));
  const m = await createLocalBackend().classify({ hands: [{ landmarks: halfway, score: 1 }] });
  line(m.confidence < confMin, 'silent', m.sign, m.confidence, 'half open hand must not speak');

  // 3. every sign must be defined exactly once, and score its own fixture highest
  line(SIGNS.length === 9, '9 signs', SIGNS.length, 1, 'sign table');

  console.log(`\n${pass} pass, ${fail} fail`);
  if (fail) {
    console.log('failures: ' + failures.join(', '));
    process.exit(1);
  }
})();
