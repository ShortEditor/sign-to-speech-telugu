# Sign to Telugu

A single web page that watches a webcam, reads a small set of Indian Sign Language style hand shapes, and speaks the phrase out loud in English (Telugu optional) while building a running transcript on screen that the person behind a government counter can read.

No build step, no server, no sign-up, no API key for the default mode. Open the page, allow the camera, sign.

```
index.html                 the whole thing, one file
classifier.test.cjs       the regression test, run with node
fixtures/real-hands.json  landmarks from eight real photographs, one per shape
```

## Run it

Open the GitHub Pages link, allow the camera, hold a hand up.

Locally, browsers block the camera on `file://`, so serve the folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/index.html
```

The first load pulls two public files from a CDN: the MediaPipe hand landmarker library and its model (about 8 MB, cached after that). Nothing else leaves the machine in Local mode. Frames are processed on the device and are never uploaded.

## The eight signs

Hold the shape steady for about a quarter of a second, roughly a forearm from the camera, one hand.

| Hand shape | English (default) | Telugu |
| --- | --- | --- |
| Open palm, fingers up | wait | ఆగండి |
| Fist | I need help | సహాయం కావాలి |
| Thumb up | yes | అవును |
| Index and middle up (V) | no | కాదు |
| Index finger only | one minute | ఒక్క నిమిషం |
| Thumb and index tips touching, other three up | thank you | ధన్యవాదాలు |
| Thumb and index apart (L) | where is the hospital? | ఆసుపత్రి ఎక్కడ ఉంది? |
| Thumb and little finger up | I want water | నీళ్ళు కావాలి |

These are counter phrases shaped like signs, not full Indian Sign Language. Real ISL is two handed, moves, and carries grammar in the face and body. This reads eight static one hand shapes and nothing else.

## How it behaves

- Continuous: no button between signs. Every frame is classified.
- A sign must stay readable for about 260 ms, then it speaks once and appends to the transcript.
- The same sign held up does not repeat. Change sign, or lower your hand, to say it again.
- Under 62 percent confidence nothing is spoken and nothing is appended. The panel shows "again? not sure what that was".
- Clear empties the transcript so the next person starts a fresh line.
- English is the default voice and language. The తెలుగు button switches both the transcript and the voice to Telugu; the phrases are in the same page either way.

## Two modes

**Local mode** (default, no key). Hand landmarks come from MediaPipe in the browser. A geometry rule set turns 21 landmarks into five finger extension scores plus a thumb to index pinch, and scores each of the eight signs. No network, no measurable latency, runs at camera frame rate.

**Decision 2 mode.** Sends one still frame plus the eight signs as a single `choice` question to `gemini-decision-2` through the Gemini Decisions API, and uses the returned choice, per option probabilities and confidence. It is a second opinion from a vision model on the actual pixels, where local mode reads hand geometry. It needs a Gemini API key, pasted once into the field under the mode buttons.

The key is kept in this browser's `localStorage` and travels only in the `x-goog-api-key` header of that request. There is no backend. Clear removes it. Revoking the key in AI Studio or the Cloud console kills the mode.

The page ships without a key. The frame goes to a small Vercel function, `https://proxy-alpha-steel.vercel.app/api/decide`, which holds the key in its environment and forwards one image to Gemini. The function answers CORS only for `https://shorteditor.github.io`, allows 30 frames a minute per IP, and builds the question and the eight phrases itself, so someone who finds the endpoint cannot use it as a general Gemini proxy. No key is in this repo, in the page, or in any response. `CONFIG.d2Key` is still there for a private deployment that talks to Google directly. See NOTES.md.

Both modes share one gate, so neither can bypass it: the confidence threshold, the 260 ms hold, the cooldown and the no repeat rule all sit outside the classifier.

## What works, honestly

`node classifier.test.cjs` runs the classifier that ships, pulled straight out of `index.html`, over eight real hands: MediaPipe landmarks taken from eight freely licensed photographs, one per shape, stored in `fixtures/real-hands.json`. All eight are read correctly and all eight clear the 62 percent bar, scoring between 0.76 and 1.00. The same test checks that no hand in view says nothing, and that a hand halfway between a fist and an open palm scores 0.18 and stays silent rather than guessing.

That is eight photographs, not a signer study. It is a regression test, so a change that breaks a shape fails loudly; it is not a claim about accuracy across people, skin tones, lighting or camera angles.

- Open palm, fist, thumb up, V, L, index only and thumb plus little finger separate cleanly on real photographs.
- Fist and thumb up used to be confused, because a tucked thumb still reads as pointing up. The thumb is now also measured by how far its tip sits from the index knuckle, which is what separates a folded thumb from one held out.
- "One minute" and "where is the hospital" differ only in the thumb. The same measurement is what keeps them apart.
- The pinch sign (thank you) depends on the distance between two fingertips, so it drifts with camera angle.
- Two signs in a row work: sign, drop the hand, sign again. A held sign is not repeated.
- Continuous fluent signing does not work and is not claimed. Sign to sign transitions will mislabel; a real sequence model is needed.
- Speech needs a voice for the chosen language on the device. Chrome on Android and Windows usually has both English and Google TTS Telugu; a Linux desktop often has none. The footer names the voice found, and the transcript always shows the phrase even when nothing can be spoken.

## Latency

The local classifier itself is arithmetic over 21 points: microseconds, not measurable next to a frame. What costs time is MediaPipe's hand detection, which is 8 to 20 ms on a normal GPU and 30 to 60 ms on CPU. Then the 260 ms hold, then speech. So the honest number is: under a third of a second from a steady hand to a spoken phrase on real hardware, dominated by the deliberate hold, not by compute.

On the test machine used to build this (a virtual machine with software rendering, no GPU) hand detection took about 2.6 s per frame, which is why the footer shows a slow frame number in the screenshots. That number says nothing about a phone or a laptop with a real GPU.

Decision 2 mode adds one network round trip per sent frame, at most about 75 frames a minute (`CONFIG.d2MinIntervalMs = 800`), with automatic backoff if the API answers 429. A rate-limited frame is not treated as a reading, so the hold and streak logic is not reset by the frames that were never sent.

## Limits of the demo

- Eight signs, one hand, static shapes, no motion, no grammar, no fingerspelling.
- No signer independence testing. Checked against eight photographs, not a corpus of signers.
- The test needs Node. The page itself does not: it is one HTML file and a CDN import.
- Not a medical, legal or official accessibility tool. It is a prototype that shows the loop working end to end.

A real product needs: a sequence model over landmarks trained on many signers, two handed and moving signs, ISL grammar rather than phrase substitution, per user calibration, and a review path for the phrases with deaf users and interpreters before anyone relies on it at a counter.
