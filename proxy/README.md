# Decision 2 proxy

The Gemini key is not in the page. This function holds it in a Vercel environment variable
(`GEMINI_API_KEY`) and forwards one still frame to the Gemini Decisions API.

- Live at `https://proxy-alpha-steel.vercel.app/api/decide` (Vercel project `proxy`, team shorteditor1).
- Takes `{ "image": "<base64 jpeg>" }`. The question and the eight criteria are fixed inside the
  function, so it cannot be used as a general Gemini proxy.
- CORS is answered only for `https://shorteditor.github.io`; any other Origin gets 403.
- 30 frames a minute per IP, then 429. Per warm instance, so a speed bump rather than a wall.
- Returns `{choice, probabilities, confidence, tokens}` and never the key.

Deploy an update from a directory containing `api/decide.js` (this file, copied there):

```
vercel deploy --prod
```

The account token comes from the vault. Nothing here is secret; the key lives only in the
Vercel environment.
