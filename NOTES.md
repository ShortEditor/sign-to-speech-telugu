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

Written against the Gemini Decisions API as documented on 2026-12-15. It is off by default and never runs without a key pasted into the page.

```
POST https://generativelanguage.googleapis.com/v1beta/decisions
x-goog-api-key: <key from the page>
{
  "model": "gemini-decision-2",
  "input": [ { "text": "..." }, { "image": { "mime_type": "image/jpeg", "data": "<base64>" } } ],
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

Things to check when it is first run with a real key, because none of this could be exercised without one:

- The `input` content block shape. The docs say it follows the Interactions API format; if the request 400s, that is the first field to check.
- The host. The snippet above is the Gemini API host used by AI Studio keys. A Vertex AI key uses `https://aiplatform.googleapis.com/v1beta1/projects/PROJECT_ID/locations/global/decisions` and needs an OAuth token rather than a key, so it does not belong in a page.
- Whether a Google AI Studio key is allowed to call `gemini-decision-2` at all. It is in Preview, so it may need to be enabled on the project first.

If the endpoint or the model id needs to change, it is two constants at the top of the file: `CONFIG.d2Url` and `CONFIG.d2Model`.

## Why half a second per frame is enough

The local tracker knows where the hand is on every frame. Decision 2 only needs a frame when the hand is present and has been steady for a moment, so the page sends at most two frames a second (`CONFIG.d2MinIntervalMs = 500`), and none while no hand is in view.

That is enough because a sign is held for around a second. Sampling it twice is plenty to classify a static shape, and the confidence gate means a bad sample asks for a repeat rather than speaking. Streaming 30 frames a second would cost about fifteen times more for no extra accuracy on static signs, and would add queueing latency, which is the thing that makes a counter conversation feel broken.

Cost scales with frames sent, and every request carries the image tokens once with zero output tokens. At two frames a second, one sign is two or three requests. That is the number to watch if this is ever run all day: it is request count, not output length, that drives the bill.

## Below threshold behaviour

A backend returning low confidence never speaks and never appends to the transcript. The page shows "again? not sure what that was". That path is the reason to keep confidence in the interface: a wrong phrase spoken at a government counter is worse than a request to repeat.
