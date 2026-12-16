# Sign to Telugu

A single web page that watches a webcam, reads a small set of Indian Sign Language style hand shapes, and speaks the matching Telugu phrase out loud for the person behind a government counter.

No build step, no server, no sign-up, no API key for the default mode. Open the page, allow the camera, sign.

```
index.html   the whole thing, one file
```

## Run it

Easiest: open the GitHub Pages link, allow the camera, hold a hand up.

Locally, browsers block the camera on `file://`, so serve the folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/index.html
```

First load pulls two public files from a CDN: the MediaPipe hand landmarker library and its model (about 8 MB, cached after that). Nothing else leaves the machine. Video frames are processed on the device and are never uploaded.

## The seven signs

Hold the shape steady for about a quarter of a second, roughly a forearm away from the camera, one hand.

| Hand shape | Telugu | English |
| --- | --- | --- |
| Open palm, fingers up | ఆగండి | wait |
| Fist | సహాయం కావాలి | I need help |
| Thumb up | అవును | yes |
| Index and middle up (V) | కాదు | no |
| Thumb and index tips touching, other three up | ధన్యవాదాలు | thank you |
| Thumb and index apart (L) | ఆసుపత్రి ఎక్కడ ఉంది? | where is the hospital? |
| Thumb and little finger up | నీళ్ళు కావాలి | I want water |

These are counter phrases shaped like signs, not full Indian Sign Language. Real ISL is two handed, moves, and carries grammar in the face and body. This demo reads seven static one hand shapes and nothing else.

## Two modes

**Local mode** (default, no key). Hand landmarks come from MediaPipe in the browser. A geometry rule set turns 21 landmarks into five finger extension scores plus a thumb to index pinch, and scores each of the seven signs. It needs no network, adds no measurable latency, and runs at camera frame rate.

**Decision 2 mode.** Sends a still frame plus the list of seven signs as a fixed choice question to a vision model that returns one choice with per option probabilities. Same interface, same gate. It is in the page behind a flag and a key field, and it is off by default. See `NOTES.md` for the swap.

Both modes share one gate, so a backend cannot bypass it: a sign must stay readable for about 260 ms, then it speaks once and cools down for 1.5 s. Anything under 62 percent confidence never speaks. The panel shows "again?" instead, so a wrong phrase is not put in the listener's ear.

## What works, honestly

Tested on real photographs of hands through the full pipeline, and the rule set is unit tested against synthetic landmark sets for all seven signs.

- Open palm, fist, V, L, thumb up and thumb plus little finger separate cleanly.
- The pinch sign (thank you) is the weakest, because it depends on the distance between two fingertips, which moves with camera angle.
- Two signs in a row work: sign, drop the hand, sign again. Continuous fluent signing does not work and is not claimed.
- A fist held slightly open can read as thumb up on some hands. The rule set checks thumb direction as well as extension to reduce this, but it is the pair most likely to confuse.
- Telugu speech needs a Telugu voice installed on the device. Chrome on Android and Windows usually has Google TTS Telugu; a desktop Linux box often has none. The footer says which voice was found, and the phrase is always shown on screen even when nothing can be spoken.

## Limits of the demo

- Seven signs, one hand, static shapes only, no motion, no grammar, no fingerspelling.
- No signer independence testing. It was tuned and checked on a handful of hands, not on a corpus.
- Not a medical, legal or official accessibility tool. It is a prototype that shows the loop working end to end.

A real product needs: a sequence model over landmarks trained on many signers, two handed and moving signs, ISL grammar rather than phrase substitution, per user calibration, and a review path for the phrases with deaf users and interpreters before anyone relies on it at a counter.
