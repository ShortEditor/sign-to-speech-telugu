// Drives the deployed page in headless Chrome with a fake camera playing /tmp/signs.y4m,
// reads what the page itself recorded, and takes a screenshot.
//
//   node harness.mjs <url> <local|gemini> [y4m] [seconds]

import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'https://shorteditor.github.io/sign-to-speech-telugu/';
const mode = process.argv[3] || 'local';
const y4m = process.argv[4] || '/tmp/signs.y4m';
const seconds = Number(process.argv[5] || 18);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--use-file-for-fake-video-capture=' + y4m,
    '--autoplay-policy=no-user-gesture-required',
    '--enable-unsafe-swiftshader',
    '--window-size=1280,940'
  ]
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 940, deviceScaleFactor: 1 });
page.on('console', (m) => {
  const t = m.text();
  if (!/GroupMarkerNotSet|Fontconfig|gpu_|GL_|WebGL/i.test(t)) console.log('PAGE:', t.slice(0, 220));
});
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message.slice(0, 300)));
page.on('requestfailed', (r) => console.log('REQFAIL:', r.url().slice(0, 120), r.failure()?.errorText));

console.log('opening', url, 'mode', mode);
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => !!window.__sign, { timeout: 30000 });
if (mode !== 'local') {
  await page.evaluate((m) => window.__sign.setMode(m), mode);
}
// FORCE_AMBIGUOUS: push the "device is sure" bar above 1 so every reading asks the model.
// This is how the network path is timed, because no photograph I can build is genuinely
// ambiguous to the geometry and still detected as a hand by MediaPipe.
if (process.env.FORCE_AMBIGUOUS) {
  await page.evaluate(() => { window.__sign.CONFIG.d2LocalSure = 1.1; });
  console.log('ambiguity threshold forced: every reading asks the model');
}
const startAt = Date.now();
await page.evaluate(() => document.getElementById('start').click());
// Wait until the tracker and the camera are actually up before touching the network,
// so the 8 MB model download is not what gets measured.
await page.waitForFunction(() => document.getElementById('camdot').classList.contains('live'), { timeout: 90000 });
console.log('camera live after', Math.round((Date.now() - startAt) / 100) / 10, 's');

// A phone on mobile data, not a localhost round trip: 150 ms RTT, 1.6 Mbit down.
if (process.env.THROTTLE) {
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: Number(process.env.RTT || 150),
    downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8
  });
  console.log('throttled: RTT', process.env.RTT || 150, 'ms, 1.6 Mbit down, 750 kbit up');
}

const t0 = Date.now();
const shotAt = Number(process.env.SHOT_AT || 0) * 1000;
let shotTaken = false;
let last = '';
while (Date.now() - t0 < seconds * 1000) {
  await new Promise((r) => setTimeout(r, 1000));
  const st = await page.evaluate(() => {
    try { return window.__sign.state(); } catch (e) { return { err: String(e) }; }
  });
  if (shotAt && !shotTaken && Date.now() - t0 >= shotAt) {
    shotTaken = true;
    const early = process.env.SHOT || '/downloads/shot.png';
    await page.screenshot({ path: early });
    console.log('screenshot at', Math.round((Date.now() - t0) / 100) / 10, 's ->', early);
  }
  const line = JSON.stringify({
    t: Math.round((Date.now() - t0) / 100) / 10,
    cam: st.err ? st.err : undefined,
    last: st.last, pending: st.pending, engine: st.engine,
    frameBytes: st.lastFrameBytes, netMs: st.d2LastMs,
    res: st.result && { sign: st.result.sign, conf: Math.round((st.result.confidence||0)*100)/100, why: (st.result.reason||'').slice(0,60) }
  });
  if (line !== last) { console.log(line); last = line; }
}

const out = await page.evaluate(() => ({
  state: window.__sign.state(),
  timings: (window.__sign.timings ? window.__sign.timings() : []),
  sizes: window.__sign.frameSizes(),
  footer: document.querySelector('footer')?.innerText,
  transcript: document.getElementById('transcript')?.innerText
}));
console.log('\n--- frame sizes ---\n' + JSON.stringify(out.sizes));
console.log('\n--- timings ---');
for (const t of out.timings) console.log(JSON.stringify(t));
console.log('\n--- transcript ---\n' + out.transcript);
console.log('\n--- footer ---\n' + out.footer);

const shot = process.env.SHOT || '/downloads/sign-' + mode + '.png';
if (!shotAt) { await page.screenshot({ path: shot }); console.log('\nscreenshot:', shot); }
await browser.close();
