// Reads one Thai syllable by spelling rules -> phonemes, for names and new words the dictionary lacks.
const ONSET = { ก: "k", ข: "kʰ", ฃ: "kʰ", ค: "kʰ", ฅ: "kʰ", ฆ: "kʰ", ง: "ŋ", จ: "t͡ɕ", ฉ: "t͡ɕʰ", ช: "t͡ɕʰ", ฌ: "t͡ɕʰ", ซ: "s", ศ: "s", ษ: "s", ส: "s", ญ: "j", ย: "j", ด: "d", ฎ: "d", ต: "t", ฏ: "t", ถ: "tʰ", ฐ: "tʰ", ท: "tʰ", ธ: "tʰ", ฑ: "tʰ", ฒ: "tʰ", น: "n", ณ: "n", บ: "b", ป: "p", ผ: "pʰ", พ: "pʰ", ภ: "pʰ", ฝ: "f", ฟ: "f", ม: "m", ร: "r", ล: "l", ฬ: "l", ว: "w", ห: "h", ฮ: "h", อ: "ʔ" };
const CODA = {};
for (const c of "กขคฆ") CODA[c] = "k̚";
for (const c of "ดตถทธจชซศษสฎฏฐฑฒ") CODA[c] = "t̚";
for (const c of "บปพฟภ") CODA[c] = "p̚";
for (const c of "ญณนรลฬ") CODA[c] = "n";
Object.assign(CODA, { ง: "ŋ", ม: "m", ย: "j", ว: "w" });
const MID = "กจดตบปอฎฏ", HIGH = "ขฃฉฐถผฝศษสห";
const C = "[ก-รลว-ฮ]", F = "([กขคฆดตถทธจชซศษสฎฏฐฑฒบปพฟภญณนรลฬงมยว])", T = "([่-๋]?)";
const ON = "(ห[งญนมยรลว]|[กขคปผพบฟ][รล]|[ตทด]ร|[กขค]ว|สร|จร|อย|" + C + ")", ON1 = "(ห[งญนมยรลว]|" + C + ")";
const END = "(?:[ก-ฮ][ิุ]?์)*$";
// [pattern, vowel, short?]; groups: onset, tone, coda. Order matters: first match wins.
const FORMS = [
  [`^เ${ON}${T}า${END}`, "aw", 0], [`^เ${ON}${T}าะ${END}`, "ɔʔ", 1], [`^เ${ON}ี${T}ย${F}?${END}`, "ia̯", 0], [`^เ${ON}ี${T}ยะ${END}`, "ia̯ʔ", 1],
  [`^เ${ON}ื${T}อ${F}?${END}`, "ɯa̯", 0], [`^เ${ON}${T}ย${END}`, "ɤːj", 0], [`^เ${ON}ิ${T}${F}${END}`, "ɤː", 0], [`^เ${ON}${T}อ${F}?${END}`, "ɤː", 0], [`^เ${ON}${T}อะ${END}`, "ɤʔ", 1],
  [`^เ${ON}็${T}${F}${END}`, "e", 1], [`^เ${ON}${T}ะ${END}`, "eʔ", 1], [`^เ${ON}${T}${F}?${END}`, "eː", 0],
  [`^แ${ON}็${T}${F}${END}`, "ɛ", 1], [`^แ${ON}${T}ะ${END}`, "ɛʔ", 1], [`^แ${ON}${T}${F}?${END}`, "ɛː", 0],
  [`^โ${ON}${T}ะ${END}`, "oʔ", 1], [`^โ${ON}${T}${F}?${END}`, "oː", 0], [`^[ใไ]${ON}${T}ย?${END}`, "aj", 0],
  [`^${ON}ั${T}วะ${END}`, "ua̯ʔ", 1], [`^${ON}ั${T}ว${END}`, "ua̯", 0], [`^${ON}ั${T}${F}${END}`, "a", 1], [`^${ON}${T}ะ${END}`, "aʔ", 1],
  [`^${ON}${T}า${F}?${END}`, "aː", 0], [`^${ON}${T}ำ${END}`, "am", 0], [`^${ON}ิ${T}${F}?${END}`, "i", 1], [`^${ON}ี${T}${F}?${END}`, "iː", 0],
  [`^${ON}ึ${T}${F}?${END}`, "ɯ", 1], [`^${ON}ื${T}อ${END}`, "ɯː", 0], [`^${ON}ื${T}${F}${END}`, "ɯː", 0], [`^${ON}ุ${T}${F}?${END}`, "u", 1], [`^${ON}ู${T}${F}?${END}`, "uː", 0],
  [`^${ON}็${T}อ${F}${END}`, "ɔ", 1], [`^${ON}${T}อ${F}?${END}`, "ɔː", 0], [`^${ON}()รร${F}${END}`, "a", 1], [`^${ON}()รร${END}`, "an", 0], [`^${ON1}${T}ว${F}${END}`, "ua̯", 0],
  [`^${ON}${T}${F}${END}`, "o", 1], [`^${ON}()${END}`, "aʔ", 1],
].map(([p, v, short]) => [new RegExp(p), v, short]);

const RU = new RegExp(`^([กคตทปพมศหส]?)ฤ${F}?${END}`); // กฤษ, พฤกษ์

const CONTOUR = { mid: "˧", low: "˨˩", fall: "˥˩", high: "˦˥", rise: "˩˩˦" };
function toneOf(cls, mark, dead, short) {
  if (mark === "๊") return CONTOUR.high;
  if (mark === "๋") return CONTOUR.rise;
  if (mark === "่") return cls === "low" ? CONTOUR.fall : CONTOUR.low;
  if (mark === "้") return cls === "low" ? CONTOUR.high : CONTOUR.fall;
  if (!dead) return cls === "high" ? CONTOUR.rise : CONTOUR.mid;
  return cls !== "low" ? CONTOUR.low : short ? CONTOUR.high : CONTOUR.fall;
}

/** Phonemes of `s` when it is exactly one spelled syllable, else null. */
export function readSyllable(s) {
  s = s.replace(/[ก-ฮ]์(?=[ก-ฮ]$)/, ""); // "ฟิล์ม" is said "ฟิม"
  const ru = RU.exec(s);
  if (ru) {
    const [, on, coda] = ru, end = coda ? CODA[coda] : "ʔ", cls = !on ? "low" : MID.includes(on) ? "mid" : HIGH.includes(on) ? "high" : "low";
    return (on ? ONSET[on] : "") + "r" + ("กตทปศส".includes(on || "-") ? "i" : "ɯ") + end + toneOf(cls, "", /[̚ʔ]$/.test(end), true);
  }
  for (const [re, vowel, short] of FORMS) {
    const m = re.exec(s);
    if (!m) continue;
    const [, on, mark = "", coda] = m;
    const lead = on[0], cls = MID.includes(lead) ? "mid" : HIGH.includes(lead) ? "high" : "low";
    let onset = on.length === 1 ? ONSET[on] : lead === "ห" || lead === "อ" ? ONSET[on[1]] : on === "สร" ? "s" : on === "จร" ? "t͡ɕ" : ONSET[lead] + ONSET[on[1]];
    let end = coda ? CODA[coda] : "", v = vowel;
    if (!end && short && !v.endsWith("ʔ")) end = "ʔ";
    if (mark && /^(ɔː|eː|ɛː)$/.test(v) && /[ŋnmjw]$/.test(end)) v = v[0]; // "ต้อง", "เล่น" are said short
    const dead = /[̚ʔ]$/.test(v + end);
    return onset + v + end + toneOf(cls, mark, dead, short);
  }
  return null;
}

/** "คทช" -> the names of its letters, the way Thai abbreviations are said. */
export function spellLetters(s) {
  return [...s].filter((c) => ONSET[c]).map((c) => ONSET[c] + "ɔː" + (HIGH.includes(c) ? CONTOUR.rise : CONTOUR.mid)).join(".");
}
