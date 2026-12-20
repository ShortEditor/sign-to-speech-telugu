// Sentence proxy: a sequence of recognised sign glosses in, one short spoken line out.
// The Gemini key lives in the Vercel environment, never in the page or the repo.

const ALLOWED_ORIGIN = 'https://shorteditor.github.io';
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 12;    // a person speaks a few sentences a minute; the model's own quota is small
const MAX_GLOSSES = 10;
// A lite flash model, because this runs while a person stands at a counter: the full
// flash models spend 40 seconds thinking about a five word answer. The second entry is
// only there in case Google retires the first, as it has retired model ids before.
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const ATTEMPT_TIMEOUT_MS = 12000;

// The gloss vocabulary, fixed here. The page's sign table (SIGNS in index.html) must
// match this list exactly, and the repo test checks that it does, so this endpoint
// cannot be used as a general-purpose Gemini proxy by anyone who finds it.
const GLOSSES = {
  WAIT: 'please wait',
  HELP: 'I need help',
  YES: 'yes',
  NO: 'no',
  MINUTE: 'just a minute',
  THANKS: 'thank you',
  HOSPITAL: 'where is the hospital',
  WATER: 'I want water',
  WAVE: 'hello'
};

// Glosses that make the line a question when they are the last thing signed.
const QUESTION = { HOSPITAL: true };

const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
}

function instruction(lang) {
  return [
    'You turn a sequence of Indian Sign Language style sign glosses into one short line that a person at a government counter can read and hear.',
    '',
    'The input is a gloss sequence produced by a hand-shape recogniser. It is not grammatical text. It is the list of signs that were actually made, in the order they were made. Everything else - articles, pronouns, verb endings, word order - comes from you, and nothing else does.',
    '',
    'Rules, most important first:',
    '1. Say only what the glosses say. Never add a sign, a fact, a name, a number, a place, a reason or a request that is not in the list.',
    '2. Every gloss in the list must appear in the line, in the same order. Do not drop one because it looks redundant.',
    '2a. Each gloss has a fixed phrase, given below. Your line must still carry what that phrase carries. You may join, inflect and reorder the words, but do not turn a request into a bare noun and do not weaken one.',
    '3. If the glosses do not join into a natural sentence, do not invent grammar to hide it. Repeat them as short phrases in order, separated by commas. A plain list is the correct answer when you are unsure.',
    '4. One line, at most 20 words, no quotation marks, no commentary, no explanation.',
    '5. Write it in ' + (lang === 'te'
      ? 'Telugu script (తెలుగు), in the everyday spoken Telugu of Andhra Pradesh and Telangana, the way a person would say it at a counter. Do not transliterate English words into Telugu letters: use the Telugu word (నీళ్ళు, ఆసుపత్రి, సహాయం), not an English word spelled in Telugu script.'
      : 'English.'),
    '',
    'Answer with JSON only, no code fence: {"sentence": "...", "covered": ["GLOSS_ID", ...]} where covered is exactly the input ids in input order.'
  ].join('\n');
}

function wordCount(s) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

// The model's answer is only accepted if it is about the glosses that were signed.
function check(glosses, out) {
  if (!out || typeof out !== 'object') return 'no answer';
  const sentence = typeof out.sentence === 'string' ? out.sentence.trim() : '';
  if (!sentence) return 'empty sentence';
  if (sentence.length > 200) return 'sentence too long';
  if (wordCount(sentence) > 24) return 'sentence too long';
  const covered = Array.isArray(out.covered) ? out.covered.map((g) => String(g).toUpperCase()) : null;
  if (!covered || covered.length !== glosses.length) return 'gloss count changed';
  for (let i = 0; i < glosses.length; i++) {
    if (covered[i] !== glosses[i]) return 'glosses do not match what was signed';
  }
  return '';
}

function parseJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch (e) { return null; }
}

async function askModel(key, model, body, thinkingBudget) {
  const generationConfig = {
    temperature: 0.2,
    maxOutputTokens: 700,
    responseMimeType: 'application/json'
  };
  if (thinkingBudget !== null) generationConfig.thinkingConfig = { thinkingBudget };
  const res = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: body }] }], generationConfig }),
      // A sentence that arrives after the conversation has moved on is worse than the
      // plain gloss line, so each attempt gets a short leash and the page falls back.
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS)
    }
  );
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Max-Age', '3600');
    return res.status(204).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  if ((req.headers.origin || '') !== ALLOWED_ORIGIN) return res.status(403).json({ error: 'origin not allowed' });

  // A warm ping keeps the function awake for the first real sign after an idle spell.
  // It calls no model, so it costs nothing and cannot be used to spend quota.
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  if (body && body.warm === true) return res.status(200).json({ warm: true });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'proxy is not configured' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return res.status(429).json({ error: 'too many sentences, slow down' });

  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'json body required' });

  const lang = body.lang === 'te' ? 'te' : body.lang === 'en' ? 'en' : null;
  if (!lang) return res.status(400).json({ error: 'lang must be en or te' });

  const raw = Array.isArray(body.glosses) ? body.glosses : null;
  if (!raw || !raw.length) return res.status(400).json({ error: 'glosses required' });
  if (raw.length > MAX_GLOSSES) return res.status(413).json({ error: 'too many glosses' });

  const glosses = [];
  for (const g of raw) {
    const id = String(g || '').toUpperCase();
    if (!GLOSSES[id]) return res.status(400).json({ error: 'unknown gloss' });
    glosses.push(id);
  }

  const prompt = instruction(lang) + '\n\nGloss sequence (in order): ' + glosses.join(', ') +
    '\n\nFor reference, those glosses mean: ' +
    glosses.map((g) => g + ' = ' + GLOSSES[g]).join('; ') + '.';

  const t0 = Date.now();
  let lastStatus = 0;
  let lastDetail = '';
  for (const model of MODELS) {
    // 2.5 models think before answering and the thinking can eat the whole budget on a
    // one-line answer, so ask for no thinking first and fall back if the model refuses.
    for (const budget of [0, null]) {
      let r;
      try {
        r = await askModel(key, model, prompt, budget);
      } catch (e) {
        lastStatus = 0;
        lastDetail = e && e.name === 'TimeoutError' ? 'upstream slow' : 'upstream unreachable';
        continue;
      }
      lastStatus = r.status;
      if (!r.ok) {
        lastDetail = r.text.slice(0, 300);
        if (r.status === 429 || r.status === 503) {
          // The model is busy, not wrong. One patient retry, then give up and let the
          // page show its own gloss line rather than keep a person waiting.
          await new Promise((ok) => setTimeout(ok, 700));
          try {
            r = await askModel(key, model, prompt, budget);
          } catch (e) {
            lastDetail = e && e.name === 'TimeoutError' ? 'upstream slow' : 'upstream unreachable';
            continue;
          }
          lastStatus = r.status;
          if (!r.ok) { lastDetail = r.text.slice(0, 300); continue; }
        } else {
          continue;
        }
      }
      let json;
      try { json = JSON.parse(r.text); } catch (e) { lastDetail = 'bad upstream json'; continue; }
      const text = json.candidates && json.candidates[0] && json.candidates[0].content &&
        json.candidates[0].content.parts && json.candidates[0].content.parts.map((p) => p.text || '').join('');
      const answer = parseJson(text);
      const why = check(glosses, answer);
      if (why) { lastDetail = why; continue; }
      let sentence = answer.sentence.trim();
      // A sequence that ends on a question sign is a question, whatever punctuation the
      // model chose. Nothing else about its wording is touched.
      if (QUESTION[glosses[glosses.length - 1]] && !/[?？]\s*$/.test(sentence)) {
        sentence = sentence.replace(/[.。]\s*$/, '') + '?';
      }
      return res.status(200).json({
        sentence,
        covered: glosses,
        model,
        ms: Date.now() - t0
      });
    }
  }

  // Every model in MODELS is gone or refused. Ask Google what this key can actually
  // call, so a retired model id is a one-line fix and not a mystery.
  let available = [];
  try {
    const list = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': key }
    });
    const lj = await list.json();
    available = (lj.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name).replace('models/', ''))
      .slice(0, 40);
  } catch (e) { /* the diagnostic is best effort */ }

  // Nothing the model said was about the signs that were made. The page falls back to
  // its own offline gloss join rather than show a sentence nobody signed.
  return res.status(502).json({
    error: 'ungrounded', status: lastStatus, detail: lastDetail, available
  });
};
