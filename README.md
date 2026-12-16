# Sign to Telugu

A single web page that watches a webcam, reads a small set of Indian Sign Language style hand shapes, and speaks the phrase out loud in English (Telugu optional) while building a running transcript on screen that the person behind a government counter can read.

No build step, no server, no sign-up, no API key for the default mode. Open the page, allow the camera, sign.

```
index.html   the whole thing, one file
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

**Decision 2 mode.** Sends one still frame plus the eight signs as a single `choice` question to `gemini-decision-2` through the Gemini Decisions API, and uses the returned choice, per option probabilities and confidence. Off by default, behind a key field.

The key is pasted into the page and kept in this browser's `localStorage`. It is sent only to the Decisions endpoint in the request header, and nowhere else. There is no backend. The Clear key button removes it. Revoking the key in Google AI Studio kills the mode.

Both modes share one gate, so neither can bypass it: the confidence threshold, the 260 ms hold, the cooldown and the no repeat rule all sit outside the classifier.

## What works, honestly

Checked with a real photograph of a hand fed in as a fake webcam, through the whole pipeline: open palm was read as "wait" at 100 percent confidence and appended to the transcript. A synthetic landmark test (`classifier.test.cjs`) builds each of the eight shapes and checks the ranking; seven of eight rank the intended sign first on that crude hand model, and three of eight also clear the 62 percent confidence bar. Fist against thumb up is the pair that synthetic model gets wrong, because a tucked thumb still points up the image. Real hands separate better than that test suggests, but it is the honest weak spot.

- Open palm, V, L, index only and thumb plus little finger separate cleanly on real hands.
- The pinch sign (thank you) depends on the distance between two fingertips, so it drifts with camera angle.
- Two signs in a row work: sign, drop the hand, sign again. A held sign is not repeated.
- Continuous fluent signing does not work and is not claimed. Sign to sign transitions will mislabel; a real sequence model is needed.
- Speech needs a voice for the chosen language on the device. Chrome on Android and Windows usually has both English and Google TTS Telugu; a Linux desktop often has none. The footer names the voice found, and the transcript always shows the phrase even when nothing can be spoken.

## Latency

The local classifier itself is arithmetic over 21 points: microseconds, not measurable next to a frame. What costs time is MediaPipe's hand detection, which is 8 to 20 ms on a normal GPU and 30 to 60 ms on CPU. Then the 260 ms hold, then speech. So the honest number is: under a third of a second from a steady hand to a spoken phrase on real hardware, dominated by the deliberate hold, not by compute.

On the test machine used to build this (a virtual machine with software rendering, no GPU) hand detection took about 2.6 s per frame, which is why the footer shows a slow frame number in the screenshots. That number says nothing about a phone or a laptop with a real GPU.

Decision 2 mode adds one network round trip per sent frame, at most two frames a second.

## Limits of the demo

- Eight signs, one hand, static shapes, no motion, no grammar, no fingerspelling.
- No signer independence testing. Tuned and checked on a handful of hands, not a corpus.
- Not a medical, legal or official accessibility tool. It is a prototype that shows the loop working end to end.

A real product needs: a sequence model over landmarks trained on many signers, two handed and moving signs, ISL grammar rather than phrase substitution, per user calibration, and a review path for the phrases with deaf users and interpreters before anyone relies on it at a counter.
