# Notes: the classifier seam and the Decision 2 swap

## The one function

Everything about "which sign is this" lives in one block in `index.html`, marked:

```js
/*<<CLASSIFIER*/
...
/*CLASSIFIER>>*/
```

Two backends implement the same interface:

```js
await backend.classify(input) -> {
  sign: 'WAIT' | ... | null,   // id from SIGNS, or null
  confidence: 0..1,
  scores: { WAIT: 0.9, ... },  // optional, for debugging
  reason: string               // optional, for debugging
}

input = {
  hands: [{ landmarks: [{x,y,z} x 21], handedness, score }],
  options: SIGNS,              // the eight signs, with their phrases
  frame: HTMLVideoElement | null
}
```

`hands` is empty when no hand is in view. Landmarks are MediaPipe's normalised image coordinates, 0 to 1, with y down. Two hands can arrive; the local backend uses the largest.

Swapping in a different model means writing one object with `name` and `classify`, and putting it in `BACKENDS`. Nothing else in the page changes. The gate (hold time, cooldown, confidence threshold, no repeat) lives outside the block, so a new backend cannot skip it.

## Local backend

`readHand(landmarks)` produces five finger extension scores (a blend of wrist to tip reach and the angle at the middle joint), a thumb to index pinch, a thumb direction, and `thumbOut`: how far the thumb tip sits from the index knuckle, in palm units. `thumbOut` is the feature that separates a folded thumb (fist, one minute) from one held out sideways (the L in "where is the hospital"); the first version of this file had no such measure and read a real fist as "one minute".

Each sign is a product of the conditions it needs, so a missing condition drives its score to zero. The open palm uses the minimum of the four finger extensions and the fist uses the maximum, because those two shapes are told apart by the last finger that folds, not by the average.

Confidence is the winner's own score, times how far it beats the runner up over 0.20. A hand that fits two signs almost equally therefore scores low and is never spoken. `fixtures/real-hands.json` is the evidence for the tuning: landmarks from eight real photographs, one per shape, and `classifier.test.cjs` fails if any of them stops being read correctly.

## Decision 2 backend

Written against the Gemini Decisions API. Checked against the live API on 2026-12-20 with a real key: the endpoint, the model id and the request shape below all work as written. The page ships without a key, so the mode starts behind the paste field; `CONFIG.d2Key` exists for a private deployment.

```
POST https://generativelanguage.googleapis.com/v1beta/decisions
x-goog-api-key: <key from the page>
{
  "model": "gemini-decision-2",
  "input": [ { "type": "text", "text": "..." },
             { "type": "image", "data": "<base64>", "mime_type": "image/jpeg", "resolution": "low" } ],
  "questions": {
    "sign": { "type": "choice", "instructions": "...", "criteria": { "WAIT": "please wait", ... } }
  }
}
```

Response, read as `answers.sign`:

```json
{ "type": "choice", "choice": "WAIT",
  "probabilities": { "WAIT": 0.93, "NO": 0.02, ... }, "confidence": 0.93 }
```

What the first real run settled, 2026-12-20:

- The `input` block shape was the one thing wrong. Content blocks need an explicit `"type"` (`text`, `image`); the earlier `{ text: ... }` / `{ image: { ... } }` form is rejected with a 400 asking for `type` at `input[0]`. Fixed.
- The host is right for an AI Studio key, and the endpoint is CORS-open to the page origin: the preflight allows `content-type` and `x-goog-api-key`.
- An AI Studio key can call `gemini-decision-2` directly. Three real photographs went through it: thumb up came back `YES` 0.98, open palm `WAIT` 0.90, fist `HELP` 0.98, at 476 to 494 input tokens and 440 to 820 ms per call at `resolution: "low"`.
- The key is an AI Studio key, and AI Studio keys are bound to a service account. **That binding is what makes an application (HTTP referrer) restriction impossible**: the Cloud console greys out the Websites option with "This option is not available for API keys authenticated through a service account", and selecting the Gemini API in the create-key dialog forces the binding. So the key can be restricted to the Gemini API and to nothing else, which is not enough to put it in a public page: anyone who reads the source could copy it and spend the free-tier quota. That is why the key is not in this repo. GitHub's push protection refuses it anyway, as "GCP API Key Bound to a Service Account".
- Free tier for Gemini Decision 2: 200 requests a minute, 50,000 tokens a minute, 10,000 requests a day, no charge. Google also says free-tier inputs may be used to improve its products, which the page now states next to the sign table.

If the endpoint or the model id needs to change, it is two constants at the top of the file: `CONFIG.d2Url` and `CONFIG.d2Model`.

## The proxy

The key is not in the page. `https://proxy-alpha-steel.vercel.app/api/decide` is a Vercel function (project `proxy`, team shorteditor1) that holds `GEMINI_API_KEY` as a production environment variable and forwards one image to the Decisions API.

What it does and does not do:

- Takes `{ "image": "<base64 jpeg>" }` and nothing else. The question and the eight criteria are built inside the function, so it cannot be used as a general Gemini proxy by someone who finds the URL.
- Answers CORS only for `https://shorteditor.github.io` and returns 403 for any other Origin. That stops other websites; it does not stop a script, so the next line matters.
- 90 frames a minute per IP, 429 after that. The page itself samples every 0.8s, about 75 a minute, so one real user never trips it. The counter is per warm instance, so it is a speed bump rather than a wall.
- Returns `{choice, probabilities, confidence, tokens}`. The key never appears in a response, a log or an error.

Deploying an update: `vercel deploy --prod` from the project directory, with the account token from the vault. The source is `api/decide.js`; there is no framework and no build step.

## Why 0.8 seconds per frame is enough

The local tracker knows where the hand is on every frame. Decision 2 only needs a frame when the hand is present and has been steady for a moment, so the page sends at most one frame every 0.8 seconds (`CONFIG.d2MinIntervalMs = 800`), and none while no hand is in view. At about 430 tokens a frame that is roughly 32,000 tokens a minute, under the free tier's 50,000. A 429 or 503 doubles the interval up to 30 seconds instead of retrying at the same rate.

One thing the first live run caught: a frame skipped by that interval was being handed to the gate as a `null` reading, which reset the streak and the hold on every good sample, so Decision 2 could read a sign correctly and still never speak it. Skipped frames are now marked `stale` and the loop does not pass them to the gate.

That is enough because a sign is held for around a second. Sampling it twice is plenty to classify a static shape, and the confidence gate means a bad sample asks for a repeat rather than speaking. Streaming 30 frames a second would cost about fifteen times more for no extra accuracy on static signs, and would add queueing latency, which is the thing that makes a counter conversation feel broken.

Cost scales with frames sent, and every request carries the image tokens once with zero output tokens. At one frame every 1.2 seconds, one sign is one or two requests. That is the number to watch if this is ever run all day: it is request count, not output length, that drives the bill.

## Below threshold behaviour

A backend returning low confidence never speaks and never appends to the transcript. The page shows "again? not sure what that was". That path is the reason to keep confidence in the interface: a wrong phrase spoken at a government counter is worse than a request to repeat.
