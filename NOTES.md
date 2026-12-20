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

## Sentences: the second seam

Everything about "what does this sequence of signs become" lives in a second marked block in `index.html`:

```js
/*<<SENTENCE*/
function joinGlosses(glosses, lang)          // the offline line
function checkModelSentence(glosses, out)    // the guard on the model's answer
/*SENTENCE>>*/
```

Two functions, no DOM, no network, so `sentence.test.cjs` can pull the block out of the page and test it the way the page runs it.

`joinGlosses` joins the `say` field of each sign in the order they were signed, with `and` and a final full stop, or a question mark if the last sign was a question. It is deliberately not grammar: it has no vocabulary of its own, so it cannot add a word that was not signed. That is what makes it safe to ship as the offline fallback, and it is why Local mode still works with the wifi off.

`checkModelSentence` is the part that decides whether the model's answer is allowed on screen:

- it must return `{sentence, covered}`, and `covered` must equal the gloss sequence exactly, in order (a dropped sign, an added sign or a reorder is refused);
- the line must be under 200 characters and 24 words;
- it must not contain a word that only an unsiged sign brings (`INVENTED_WORDS`), in English or Telugu, with the common Telugu spelling variants listed, because a transliteration of "hospital" is still a claim that the hospital sign was made.

Anything refused sends the page back to the local line, labelled `local rules · gemini unavailable (…)`. Nothing invented reaches the screen or the voice.

## The sentence proxy

`https://proxy-alpha-steel.vercel.app/api/sentence`, source `api/sentence.js`, deployed to the same Vercel project as `/api/decide`. `/api/decide` is untouched by this: a separate function, so a change here cannot break frame classification.

- Takes `{ "glosses": ["WAIT","HELP"], "lang": "en" | "te" }` and nothing else. Unknown gloss, empty list, more than ten glosses, another origin: 400/403. The prompt is built inside the function, so the endpoint cannot be used as a general Gemini proxy.
- 12 sentences a minute per IP, then 429. A person speaks a few sentences a minute; the model's own free-tier quota is the real limit, which is why the page treats a 429 as "use the local line", not as an error to show.
- Returns `{sentence, covered, model, ms}`. Never the key.
- CORS is answered only for `https://shorteditor.github.io`, same as the frame function.

What the first real calls settled, 2026-12-20:

- `gemini-2.0-flash` is retired, and `gemini-2.5-flash` is "no longer available to new users" on this key. The ids that answer are the `-3.x` ones; the model list the key can call comes back from `GET /v1beta/models`, and the function now includes that list in its failure detail so a retirement is a one-line fix.
- `gemini-3.8-flash` answered correctly but took **40 seconds** on a five word line, because it thinks first. `gemini-3.5-flash-lite` answers the same question in **0.6 to 0.9 s**. A counter conversation cannot wait 40 seconds, so the proxy asks the lite model first, and the 3.8 model is only a fallback.
- `thinkingConfig: { thinkingBudget: 0 }` is accepted by the lite model; the function tries it first and falls back to the model's default if it is rejected.
- Each attempt has a 12 second leash (`AbortSignal.timeout`). Past that the page has already moved on and the local line is better than a sentence arriving late.
- 429 and 503 from Google are retried once, 700 ms later, then the page falls back. A burst of test calls hit both.
- Telugu needed a prompt fix. Left alone, the model transliterated English into Telugu script ("హాస్పిటల్" for hospital). Told to use the everyday spoken Telugu word and not to transliterate, it answered "ఆసుపత్రి ఎక్కడ?" and "నాకు నీళ్లు కావాలి.".
- A line that ends on a question sign is forced to end with `?` by the proxy, whatever punctuation the model chose. Nothing else about its wording is edited.

## Latency: what was measured, on the deployed page

The first Gemini mode sent a full frame every 0.8 s and waited for the round trip before it would speak, so every sign paid the network even when the geometry had already read it. Three changes, and the numbers below were read off the page itself (`window.__sign.state()` and `window.__sign.timings()`), not estimated.

1. **Read on the device first, always.** Gemini mode now runs the same geometry as Local mode on every frame. At or above `CONFIG.d2LocalSure` (0.72) the reading is answered there and no frame is sent.
2. **Send less.** The frame is cropped to the hand's bounding box (padded 35 percent), squared, drawn at 256 px wide and encoded at quality 0.55. Same frame, measured on the deployed page: **20,589 bytes before, 6,249 bytes after**.
3. **Do not make the person wait twice.** A model answer at or above the confidence bar is committed at once (`settled`) instead of asking for another 260 ms hold. A failed round trip returns the device reading, never nothing. A `{warm:true}` ping every 75 s keeps the Vercel function awake so a cold start does not land on a sign.

Measured on `https://shorteditor.github.io/sign-to-speech-telugu/` in headless Chrome with a fake camera playing real photographs (`harness/deployed-check.mjs`), page timings read from the page:

| What | Result |
| --- | --- |
| Clear sign, Gemini mode | read on the device, 0 bytes sent, 0 ms network |
| Two signs in a row, Local mode | recognised 281 ms and 291 ms after each shape settled |
| Line spoken from a two sign sequence | 2,814 ms after the first sign, of which 1,400 ms is the deliberate pause that waits for another sign |
| Ambiguous reading, 150 ms RTT, 1.6 Mbit down | 6.2 KB up, **395 ms** round trip, spoken on the answer with no extra hold |
| Gemini sentence call, same throttle | ~400-900 ms, on top of the same 1.4 s pause |

Two things these numbers are not. The test machine has no GPU, so MediaPipe on the software GL path costs about 1,500 ms a frame; `?delegate=cpu` brings it to 34-68 ms, and every timing above was taken with that flag. And the ambiguous row was measured with `CONFIG.d2LocalSure` pushed above 1 so that a real hand photograph would take the network path: no photograph I could build is genuinely ambiguous to the geometry and still detected as a hand by MediaPipe. The round trip is real; the ambiguity is forced.

Still slow, honestly: the 1.4 second sentence pause dominates a single-sign utterance. It is there so a second sign can join the line, and it is the first thing to shorten if he would rather have one sign speak at once.

## The movement sign: what the footage said

`fixtures/motion/` holds one JSON per real clip: MediaPipe landmarks, one row per video frame, plus the source title, URL and licence. Two are real ASL "hello" clips (Wikimedia, CC BY-SA 3.0). Five are real clips of a hand doing something else (BSL number signs named by their own movement: up and down, twisting, wiggling; CC BY 4.0). They were chosen because the movement is what the file is about, not because they are ISL.

The layer (`createMotionLayer` in the classifier block) keeps 1.5 s of wrist positions and scores the path. Measured on the clips, at each clip's most sideways window:

| clip | sideways/vertical | sideways travel | turns | peak wave score |
| --- | --- | --- | --- | --- |
| ASL hello 1 | 1.84 | 0.183 | 0 | 1.00 |
| ASL hello 2 (small, in place) | 0.87 | 0.145 | 7 | 0.00 |
| BSL 11, twisting | 0.87 | 0.106 | 5 | 0.00 |
| BSL 16, up and down | 0.64 | 0.147 | 4 | 0.00 |
| BSL 19, up and down | 0.78 | 0.119 | 3 | 0.00 |

The broad wave is a clean separation. The small wave is not: it and the twisting hand both measure 0.87 sideways/vertical, and the only things left to separate them are 7 turns against 5 and 0.145 against 0.106 of the frame. An early version of this layer did catch it, with a second "shake" branch, and it also fired on BSL 19. That is overfitting a threshold to two clips, so the branch was removed and the small wave is documented as a known miss instead.

The same pass found a second thing worth keeping: while the wrist is travelling more than 0.035 of the frame over the last few frames, the page now refuses to read a still shape at all. Before this, an open hand swinging into a wave was read as "wait" on the way, and committed, because a single frame of an open palm is a perfectly good open palm.

## Fingerspelling: checked, and not built

The check is in the README ("Why there is no fingerspelling"). The short version: ISLRTC's own manual alphabet poster, as read by the 2023 ACM survey on Indian Sign Language recognition, puts 18 of the 26 letters in two hands, and marks H and J as dynamic. This page reads one hand, so a single hand alphabet would be a different alphabet from the one ISL uses. The one handed letters that remain (S, M, N, T and their neighbours) differ only in where the thumb rests across the fingers, which the five extension scores, the pinch and the thumb direction cannot see.

Nothing was built, nothing was half built, and no letter is claimed anywhere in the page.

## The stillness gate

Adding the wave exposed an older bug. The gate committed a still shape after 260 ms, and a hand travelling into a wave passes through "open palm held still" on the way. Replaying a real ASL hello clip through the page produced `wait · hello · wait` for a single wave.

Two changes, both in the gate rather than in the classifier:

- a still shape is not read at all while the wrist is travelling (the motion layer reports `moving`);
- a still shape counts only once the hand has been still for `CONFIG.stillMs` (550 ms). The motion layer tracks when the wrist last moved more than a quarter of the movement gate, and the gate refuses a shape that has been still for less than that.

A genuinely still hand is not slowed down by this: it has already been still for longer than that by the time the shape settles. What changes is the hand pausing mid gesture, which no longer speaks. Replayed against the same clip, one wave now says "hello" and nothing else.
