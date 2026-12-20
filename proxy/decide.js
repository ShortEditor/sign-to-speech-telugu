// Decision 2 proxy: one hand shape in, one phrase out.
// The Gemini key lives in the Vercel environment, never in the page or the repo.

const ALLOWED_ORIGIN = 'https://shorteditor.github.io';
const MODEL = 'gemini-decision-2';
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 90;   // the page samples every 0.8s, so one user is ~75 a minute
const MAX_IMAGE_CHARS = 1500000;

// The eight phrases the page can speak. Fixed here so this endpoint cannot be used
// as a general-purpose Gemini proxy by anyone who finds it.
const SIGNS = {
  WAIT: 'open palm, all five fingers spread and pointing up, palm facing the camera',
  HELP: 'closed fist, all fingers curled into the palm',
  YES: 'thumb pointing up, other fingers curled',
  NO: 'index and middle finger held up in a V, other fingers curled',
  MINUTE: 'only the index finger held up, other fingers curled',
  THANKS: 'thumb tip touching the index fingertip in an OK circle, other fingers up',
  HOSPITAL: 'thumb and index finger held out in an L shape, other fingers curled',
  WATER: 'thumb and little finger extended, middle and ring fingers curled'
};

const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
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
  if (limited(ip)) return res.status(429).json({ error: 'too many frames, slow down' });

  const image = body && typeof body.image === 'string' ? body.image.replace(/^data:image\/[a-z]+;base64,/, '') : '';
  if (!image) return res.status(400).json({ error: 'image required' });
  if (image.length > MAX_IMAGE_CHARS) return res.status(413).json({ error: 'image too large' });
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(image)) return res.status(400).json({ error: 'image must be base64 jpeg' });

  const payload = {
    model: MODEL,
    input: [
      { type: 'text', text: 'A photo of one hand held up in front of a person at a service counter.\n' },
      { type: 'image', data: image, mime_type: 'image/jpeg', resolution: 'low' }
    ],
    questions: {
      sign: {
        type: 'choice',
        instructions: 'Which counter phrase is this person signing? Choose the single best match. Only one hand shape is being shown at a time.',
        criteria: SIGNS
      }
    }
  };

  let upstream;
  try {
    upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    return res.status(502).json({ error: 'upstream unreachable' });
  }

  const text = await upstream.text();
  if (!upstream.ok) {
    return res.status(upstream.status === 429 ? 429 : 502).json({
      error: 'upstream',
      status: upstream.status,
      detail: text.slice(0, 300)
    });
  }

  let json;
  try { json = JSON.parse(text); } catch (e) { return res.status(502).json({ error: 'bad upstream json' }); }
  const ans = json.answers && json.answers.sign;
  if (!ans) return res.status(502).json({ error: 'no answer' });

  return res.status(200).json({
    choice: ans.choice,
    probabilities: ans.probabilities || {},
    confidence: ans.confidence,
    tokens: json.usage ? json.usage.total_input_tokens : null
  });
};
