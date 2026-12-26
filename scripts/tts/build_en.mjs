// Builds public/tts/v1/en.json: how English words are said inside a Thai article (word -> phonemes).
// node scripts/tts/build_en.mjs <cmudict.dict> <dict.tsv> <wordlist.json> [more-words.json]
//   cmudict.dict  github.com/cmusphinx/cmudict (BSD-2)       -> Thai-accented phonemes by the rules below
//   dict.tsv      github.com/wannaphong/thai-english-transliteration-dictionary (CC BY 4.0) -> wins over the rules
//   wordlist.json which words to keep (common English + every Latin word in our posts)
import fs from "node:fs";
import { Reader } from "../../public/tts/v1/reader.js";

const [cmuFile, tsvFile, ...lists] = process.argv.slice(2);
const DIR = new URL("../../public/tts/v1/", import.meta.url);
const keep = new Set(lists.flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8"))).map((w) => w.toLowerCase()).filter((w) => /^[a-z]{2,}$/.test(w)));

const V = { AA: "ɔː", AE: "ɛː", AH: "a", AO: "ɔː", AW: "aw", AY: "aj", EH: "e", ER: "ɤː", EY: "eː", IH: "i", IY: "iː", OW: "oː", OY: "ɔːj", UH: "u", UW: "uː" };
const O = { P: "pʰ", B: "b", T: "tʰ", D: "d", K: "kʰ", G: "k", CH: "t͡ɕʰ", JH: "t͡ɕ", F: "f", V: "w", TH: "t", DH: "d", S: "s", Z: "s", SH: "t͡ɕʰ", ZH: "t͡ɕʰ", HH: "h", M: "m", N: "n", NG: "ŋ", L: "l", R: "r", W: "w", Y: "j" };
const E = { P: "p̚", B: "p̚", F: "p̚", V: "p̚", T: "t̚", D: "t̚", S: "t̚", Z: "t̚", TH: "t̚", DH: "t̚", CH: "t̚", JH: "t̚", SH: "t̚", ZH: "t̚", K: "k̚", G: "k̚", M: "m", N: "n", NG: "ŋ", L: "n" };
const PAIR = /^(P|B|T|D|K|G|F|TH) (R|L)$|^(K|G) W$/;

export function thaiAccent(arpa) {
  const ph = arpa.split(" "), syl = []; let on = [];
  ph.forEach((p, i) => {
    const v = p.replace(/\d/, "");
    if (!V[v]) return void on.push(p);
    const last = syl[syl.length - 1];
    if (last) { // consonants between two vowels: the longest start Thai can say goes right, the rest closes the left syllable
      let k = on.length ? 1 : 0; if (on.length >= 2 && PAIR.test(on.slice(-2).join(" "))) k = 2;
      last.coda = on.slice(0, on.length - k); on = on.slice(on.length - k);
      if (!last.coda.length && last.short && on.length === 1 && E[on[0]] && on[0] !== "L") last.coda = [on[0]]; // "ซิตตี้": a short vowel borrows the next consonant
    }
    syl.push({ on, v: V[v], arpa: v, short: /^(EH|IH|UH|AH)$/.test(v) && !/AH0/.test(p), weak: p === "AH0", coda: [] }); on = [];
    if (i === ph.length) return;
  });
  if (!syl.length) return null;
  syl[syl.length - 1].coda = on;
  const out = [];
  for (const s of syl) {
    let o = [...s.on];
    while (o.length > 1 && !(o.length === 2 && PAIR.test(o.join(" ")))) { if (o[0] === "S") { out.push("saʔ˨˩"); o.shift(); if (/^[PTK]$/.test(o[0])) o[0] = o[0] + "*"; if (o.length === 2 && PAIR.test(o.join(" ").replace("*", ""))) break; } else if (o[1] === "Y") o.splice(1, 1); else o.shift(); }
    const plain = (c) => (c.endsWith("*") ? O[c[0]].replace("ʰ", "") : O[c]);
    let v = s.v, coda = s.coda.filter((c, i) => !(c === "R")), r = s.coda.includes("R");
    if (r) { if (s.arpa === "AA") v = "aː"; if (s.arpa === "EH" || s.arpa === "AE") v = "ɛː"; if (s.arpa === "IH" || s.arpa === "IY") v = "ia̯"; }
    let c = coda.length ? E[coda[0]] ?? "" : "";
    if (/[wj]$/.test(v)) c = ""; // "ไลฟ์", "ไมค์": nothing can follow ai/au
    if (!c && /^[aeiu]$/.test(v)) { if (v === "a" && out.length + 1 === syl.length) v = "aː"; else if (v === "a") c = "ʔ"; else v += "ː"; }
    const stop = /[̚ʔ]$/.test(c), long = /ː|̯|[wj]$/.test(v);
    out.push((o.length ? o.map(plain).join("") : "ʔ") + v + c + (stop ? (s.weak ? "˨˩" : long ? "˥˩" : "˦˥") : "˧"));
  }
  return out.join(".");
}

const ipa = JSON.parse(fs.readFileSync(new URL("ipa.json", DIR), "utf8"));
const thai = new Reader(ipa), en = {};
let rule = 0, dict = 0;
for (const line of fs.readFileSync(cmuFile, "utf8").split("\n")) {
  const [w, ...rest] = line.replace(/#.*/, "").trim().split(/\s+/);
  if (!keep.has(w) || !rest.length) continue;
  const p = thaiAccent(rest.join(" ")); if (p) { en[w] = p; rule++; }
}
for (const line of fs.readFileSync(tsvFile, "utf8").split("\n").slice(1)) {
  const [th, w, check] = line.split("\t"); const k = w?.trim().toLowerCase();
  if (!k || !/^[a-z]{2,}$/.test(k) || check?.trim() === "False") continue;
  const p = thai.phrase(th.trim(), []); if (p) { en[k] = p; dict++; }
}
fs.writeFileSync(new URL("en.json", DIR), JSON.stringify(Object.fromEntries(Object.entries(en).sort())));
console.log({ rule, dict, total: Object.keys(en).length, bytes: fs.statSync(new URL("en.json", DIR)).size });
