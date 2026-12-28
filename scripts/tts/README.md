# On-device Thai voice (`public/tts/v1`)

What readers get when they press "เริ่มอ่าน" on a post: text -> phonemes (`reader.js`) -> speech (`voice.bin` + `engine/`), all in a Web Worker on their device. No server, no per-use cost. The UI is `src/components/ReaderThaiFree.tsx`, the player `src/lib/tts/ai-voice.ts`.

## A word is read wrong
Add it to `public/tts/v1/words.json`: how it is written -> how it sounds in Thai spelling (`"GISTDA": "จิสด้า"`). Keys with Thai letters, digits or dots are replaced as plain text anywhere, so keep them long enough not to hit other words. Then `npm test`.

## Sound (`worker.js`, `tone.js`)
- **2 decoding steps** instead of 1: smoother, about 15 % more work, no extra download.
- **A comma or full stop at the end of each phrase only**, so the voice falls there. Do not put one inside a phrase to join two: the model then skips whole clauses (seen in about 1 of 90 joined phrases), and naturalness scores do not notice.
- **Length check:** a phrase far too short or too long for its syllables is made again with another seed.
- **Finish:** +8 dB with soft peaks and +4 dB above 3 kHz, because the raw voice is quiet and dull.

## Files
| File | Made by |
|---|---|
| `voice.bin` | `pack.py` from the 15M model of `FireH2O/MrJMThaiTTS_CT` + a reference voice slowed to 0.75x. Config: `flow_depth 6, flow_dim 512, flow_type lsd, eos_threshold -4.0` |
| `ipa.json` | FastThaiG2P data + `ipa-fixes.json` |
| `en.json` | `build_en.mjs` |
| `districts.js` | district names, so `reader.js` says อ. as อำเภอ before a place and อาจารย์ before a person. `reader.js` imports it: ship both together. A place read as อาจารย์ is missing from this list |
| `engine/` | xn-ptts wasm build; `relaxed` for Chrome/Firefox, `simd` for Safari/iOS |

`voice.bin` and `engine/` are cached for a year (`vercel.json`): to change them make a new folder (`v2`) and update `TTS_BASE`. The other files may be edited in place.

Licences and required credit: `public/tts/v1/NOTICE.txt`, linked from the player's settings. Do not remove it.
The CSP needs `'wasm-unsafe-eval'` (engine) and `media-src blob:` (clips).
