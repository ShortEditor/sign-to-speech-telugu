# Sign to Telugu

A single web page that watches a webcam, reads a small set of Indian Sign Language style hand shapes, collects them into a short sequence, and turns that sequence into one spoken line in English or Telugu, written into a running transcript that the person behind a government counter can read.

No build step, no sign-up, no API key. Open the page, allow the camera, sign.

```
index.html                 the whole thing, one file
classifier.test.cjs        the classifier regression test, run with node
motion.test.cjs            the movement test: real clips that wave, clips that must not
sentence.test.cjs          the sentence tests: the local line and the guard on the model
fixtures/real-hands.json   landmarks from eight real photographs, one per shape
fixtures/motion/*.json     landmarks from seven real clips, one per movement, frame by frame
proxy/decide.js            the Vercel function behind Gemini mode (one frame, one phrase)
proxy/sentence.js          the Vercel function behind Gemini sentences (glosses, one line)
harness/deployed-check.mjs drives the deployed page in headless Chrome for the timing numbers
```

## Run it

Open the GitHub Pages link, allow the camera, hold a hand up.

Locally, browsers block the camera on `file://`, so serve the folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/index.html
```

The first load pulls two public files from a CDN: the MediaPipe hand landmarker library and its model (about 8 MB, cached after that). Nothing else leaves the machine in Local mode. Frames are processed on the device and are never uploaded.

## The nine signs

Hold a shape steady for about a quarter of a second, roughly a forearm from the camera, one hand. The ninth sign is a movement: wave an open hand side to side.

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
| Open palm, waving sideways | hello | నమస్కారం |

These are counter phrases shaped like signs, not full Indian Sign Language. Real ISL is two handed, moves, and carries grammar in the face and body. This reads eight still one hand shapes and one movement, and nothing else.

**The one movement sign, honestly.** A wave is not a hand shape: the same open palm that means "wait" when it is held still means "hello" when it is swinging. So the page keeps the last 1.5 seconds of wrist positions and scores the path: how far it travelled sideways, how far up and down, how many times it turned. A broad wave passes when the sideways path is at least 1.1 times the vertical path and it has turned at least once. A still hand never passes, and neither does a hand moving up and down or twisting: `node motion.test.cjs` replays seven real clips and shows a peak score of 1.00 on the real ASL hello, 0.00 on all five clips of other movements, and 0.00 on every still photograph.

A **small wave made in place is not detected**, and that is a decision, not an oversight. On the two real hello clips, the small wave measures a sideways/vertical ratio of 0.87 with 7 turns and 0.145 of the frame of travel; a twisting hand measures 0.87 with 5 turns and 0.106. Those two sit on top of each other, so no threshold separates them with a margin worth trusting across people. The rule that only catches the broad wave ships, and the second hello clip stays in the fixtures as a known miss so nobody can quietly claim otherwise later.

While a hand is travelling the page does not read a still shape at all, and a shape only counts once the hand has been still for about four tenths of a second (`CONFIG.stillMs`). Without that, a hand on its way into a wave pauses for a moment as an open palm, which is this app's word for "wait", and spoke it. On real footage of an ASL hello that produced "wait · hello · wait" for one wave; with the stillness gate it produces "hello".

## Sentences

Signs are collected into a sequence. When you stop signing for about 1.4 seconds (or reach ten signs, or press **Say it now**), the page turns the sequence into one line, speaks it, and writes it into the transcript. Above the line, in small grey type, it keeps the glosses the line was built from, so anyone reading the screen can see what was actually signed and what the page made of it.

There are two ways that line gets built, and the transcript says which one it used:

- **Local mode, on the device.** `joinGlosses()` joins the phrases of the signs that were made, in the order they were made: `wait · help` becomes "Please wait and I need help." It has no words of its own, so it cannot add one, and it needs no network and no key. It is not grammar, and the page says so.
- **Gemini mode, through the proxy.** The gloss sequence (`["WAIT","HELP"]`, not text) is sent to the proxy, which asks a Gemini model for one short line, in English or Telugu, and returns it. The model is told the input is a gloss sequence from a hand-shape recogniser, that every gloss must appear in order, that it must not add a sign, a fact, a name or a request that is not in the list, and that if the glosses do not join up it should repeat them rather than invent grammar.

Whatever the model sends back is checked before it is shown. It has to echo the exact gloss sequence it was given, and it must not name a sign that was not made: if you sign `wait · help` and the answer mentions water, the answer is thrown away. A discarded answer, a timeout, a rate limit or a network failure all fall back to the local line, labelled "local rules · gemini unavailable (…)". Nothing invented reaches the screen or the voice.

## How it behaves

- Continuous: no button between signs. Every frame is classified.
- A sign must stay readable for about 260 ms before it joins the sequence. The line above the transcript shows the signs collected so far.
- Stop signing and the collected signs become one spoken line (see Sentences, above). Nothing is spoken per sign.
- The same sign held up does not repeat. Change sign, or lower your hand, to say it again, so `no, no` is signed twice on purpose.
- Under 62 percent confidence nothing is collected. The panel shows "again? not sure what that was".
- Clear empties the transcript so the next person starts a fresh line.
- English is the default voice and language. The తెలుగు button switches the transcript, the line and the voice to Telugu; the phrases are in the same page either way.

## Two modes

**Local (offline)** — the default. Hand landmarks come from MediaPipe in the browser. A geometry rule set turns 21 landmarks into five finger extension scores plus a thumb to index pinch, and scores each of the eight signs. Sentences are built on the device by fixed rules. No network at all once the page and its two CDN files are loaded, no key, no measurable latency, runs at camera frame rate.

**Gemini when unsure.** Reads every frame on the device exactly as Local mode does, and asks the model only when that reading is genuinely unsure: the best shape under 72 percent, or two shapes close together. A clear sign is answered on the device with no network at all. When a frame does go, it is cropped to the hand, shrunk to 256 pixels wide and encoded at quality 0.55, at most one every 0.9 seconds, and it is sent as a single `choice` question to `gemini-decision-2`, whose choice, probabilities and confidence come back. A confident answer from the model is spoken at once, without asking the person to hold the shape again. A failed round trip falls back to the device reading, never to nothing. The gloss sequence then goes to a lite Gemini flash model for the sentence. No key is needed: both calls go through the proxy. The old name for this mode was Decision 2, and the key field under the buttons still works for a private deployment that talks to Google directly.

The page ships without a key. A frame goes to a small Vercel function, `https://proxy-alpha-steel.vercel.app/api/decide`, which holds the key in its environment and forwards one image to Gemini. The function answers CORS only for `https://shorteditor.github.io`, allows 90 frames a minute per IP, and builds the question and the eight phrases itself, so someone who finds the endpoint cannot use it as a general Gemini proxy.

Sentences go to a second function, `https://proxy-alpha-steel.vercel.app/api/sentence`. It accepts only `{glosses, lang}`, only from the same origin, only for the glosses in its own fixed list, 12 a minute per IP, and it builds the prompt itself. It never returns the key.

No key is in this repo, in the page, or in any response. `CONFIG.d2Key` is still there for a private deployment that talks to Google directly. See NOTES.md.

Both modes share one gate, so neither can bypass it: the confidence threshold, the 260 ms hold, the cooldown and the no repeat rule all sit outside the classifier.

## What works, honestly

`node classifier.test.cjs` runs the classifier that ships, pulled straight out of `index.html`, over eight real hands: MediaPipe landmarks taken from eight freely licensed photographs, one per shape, stored in `fixtures/real-hands.json`. All eight are read correctly and all eight clear the 62 percent bar, scoring between 0.76 and 1.00. The same test checks that no hand in view says nothing, and that a hand halfway between a fist and an open palm scores 0.18 and stays silent rather than guessing.

That is eight photographs, not a signer study. It is a regression test, so a change that breaks a shape fails loudly; it is not a claim about accuracy across people, skin tones, lighting or camera angles.

- Open palm, fist, thumb up, V, L, index only and thumb plus little finger separate cleanly on real photographs.
- Fist and thumb up used to be confused, because a tucked thumb still reads as pointing up. The thumb is now also measured by how far its tip sits from the index knuckle, which is what separates a folded thumb from one held out.
- "One minute" and "where is the hospital" differ only in the thumb. The same measurement is what keeps them apart.
- The pinch sign (thank you) depends on the distance between two fingertips, so it drifts with camera angle.
- Two signs in a row work: sign, drop the hand, sign again. A held sign is not repeated.
- Latency, and why the mode is built this way: the first version sent a 480-pixel full frame every 0.8 seconds and waited for the round trip before it would speak, so every sign paid the network even when the geometry had already read it. Now the device reads every frame and the network is only asked when the device is unsure. What that changed, measured on the deployed page: the frame that goes out is 7 KB instead of 30 KB, and a clear sign costs zero bytes and zero round trips. The numbers and how they were measured are in NOTES.md.
- Movement: `node motion.test.cjs` runs 11 assertions over seven real clips and eight still photographs, including the known miss above, and refuses to let a still hand be read as a wave.
- Sentences: `node sentence.test.cjs` runs 22 assertions over the local join and the guard on the model answer, including a model answer that invents water when water was not signed, one that drops a sign, one that reorders them, one that adds one, and a Telugu one that does the same. It also checks that the proxy's gloss list and the page's sign table are identical, that no key is anywhere in what ships, and that the page never describes itself as translating sign language.
- The Gemini sentence call is a real call, checked against the live proxy on 2026-12-20: `["WAIT","HELP"]` came back "Please wait, I need help." in about 0.6 s, `["THANKS","HOSPITAL"]` "Thank you, where is the hospital?", and in Telugu `["WATER"]` "నాకు నీళ్లు కావాలి." and `["HOSPITAL"]` "ఆసుపత్రి ఎక్కడ?". The first model tried, `gemini-3.8-flash`, took 40 seconds to answer the same question, which is why the proxy asks a lite flash model and gives each attempt 12 seconds.
- Continuous fluent signing does not work and is not claimed. Sign to sign transitions will mislabel; a real sequence model is needed.
- Speech needs a voice for the chosen language on the device. Chrome on Android and Windows usually has both English and Google TTS Telugu; a Linux desktop often has none. The footer names the voice found, and the transcript always shows the phrase even when nothing can be spoken.

## Latency

The local classifier itself is arithmetic over 21 points: microseconds, not measurable next to a frame. What costs time is MediaPipe's hand detection, which is 8 to 20 ms on a normal GPU and 30 to 60 ms on CPU. Then the 260 ms hold, then speech. So the honest number is: under a third of a second from a steady hand to a spoken phrase on real hardware, dominated by the deliberate hold, not by compute.

On the test machine used to build this (a virtual machine with software rendering, no GPU) hand detection took about 2.6 s per frame, which is why the footer shows a slow frame number in the screenshots. That number says nothing about a phone or a laptop with a real GPU.

Decision 2 mode adds one network round trip per sent frame, at most about 75 frames a minute (`CONFIG.d2MinIntervalMs = 800`), with automatic backoff if the API answers 429. A rate-limited frame is not treated as a reading, so the hold and streak logic is not reset by the frames that were never sent.

## Why there is no fingerspelling

Fingerspelling was checked and left out, on purpose. The check, and what it found:

- **The ISL alphabet is mostly two handed.** The ISL Research and Training Centre (ISLRTC, Government of India) publishes the manual alphabet; the ACM survey *Multi-level Taxonomy Review for Sign Language Recognition: Emphasis on Indian Sign Language* (2023, doi 10.1145/3530259) reads that poster and states that ISL uses both one handed and two handed letters "unlike the ASL, which uses only a single hand", and that only C, I, J, L, O, U, V and W are single handed while "the rest of the alphabet signs are represented by double-handed sign notation for ISL". It also notes H and J are dynamic, not static.
- This page reads one hand at a time. Eighteen of twenty six ISL letters are therefore not even in front of the camera in the form the language uses them. Building a single hand alphabet would mean shipping a different alphabet from the one Indian signers use, which is exactly the half working thing the brief said not to ship.
- Some sources disagree, saying ISL fingerspelling is "primarily one handed" (e.g. a special education course page). Even taken at its word, the letters that are one handed do not separate in this feature set: S, M, N and T are all a closed fist distinguished only by where the thumb sits across the fingers, and the page's features are five finger extension scores, a thumb to index pinch and a thumb direction. Those cannot see which finger the thumb is resting against. Adding letters would mean new features (finger tip to finger contact geometry), a new fixture set of 26 real hands, and a test that each letter beats the others by a margin, which is a project of its own, not a line in a page.

So: no alphabet, no half alphabet. If he wants it, the honest path is two hands in the frame, contact geometry, and 26 letters filmed by a signer, tested the way the nine signs are tested here.

## Limits of the demo

- Nine signs: eight still shapes and one movement (a broad wave). No grammar, no fingerspelling, no two handed signs, nothing that needs the face.
- The sentence is a line built from glosses, not a translation of what the person meant. The guard checks signs, not nuance: a model line can still be worded in a way the signs only partly support, which is why the glosses stay on screen next to it.
- Telugu sentence quality from the lite model varies. When it is wrong, the local Telugu line, which is the Telugu phrases of the signs that were made, is what you get.
- No signer independence testing. Checked against eight photographs, not a corpus of signers.
- The tests need Node. The page itself does not: it is one HTML file and a CDN import.
- Not a medical, legal or official accessibility tool. It is a prototype that shows the loop working end to end.

A real product needs: a sequence model over landmarks trained on many signers, two handed and moving signs, ISL grammar rather than phrase substitution, per user calibration, and a review path for the phrases with deaf users and interpreters before anyone relies on it at a counter.
