// Article text -> phoneme pieces with the pause that follows each one.
// Own code. Data and rules it uses: see NOTICE.txt in this folder.
import { normalize } from "./normalizer.js";
import { readSyllable, spellLetters } from "./syllable.js";
import { DISTRICTS } from "./districts.js";

const MARK = /[\u0E30-\u0E3A\u0E45\u0E47-\u0E4E]/, LEAD = /[\u0E40-\u0E44]/, THAI = /[\u0E01-\u0E4E]/;
const CONSONANT = /^[\u0E01-\u0E2E]$/;
const REPEAT = "\uE000", JOIN = "\uE001", ENGLISH = 0xe100; // private-use marks that survive normalising
const BREAK = "\\s\"'“”‘’()\\[\\]{},;:!?…•·|";

// Abbreviations said as the full word. Only when nothing Thai is glued in front ("อบต." must not become "อบ"+"ตำบล").
const SHORT = {
  "ม.ค.": "มกราคม",  "ต.ค.": "ตุลาคม", "อ.": "อำเภอ", "ต.": "ตำบล", "จ.": "จังหวัด", "ม.": "หมู่", "ถ.": "ถนน", "ศ.": "ศาสตราจารย์", "พ.ศ.": "พอสอ", "พ.ศ": "พอสอ", "ค.ศ.": "คอสอ",
  "ชม.": "ชั่วโมง", "ด.ญ.": "เด็กหญิง", "ด.ช.": "เด็กชาย", "ผอ.": "ผออ", "รมว.": "รัฐมนตรีว่าการ", "ครม.": "คณะรัฐมนตรี", "กก.": "กิโลกรัม", "กม.": "กิโลเมตร",
  "มค.": "มกราคม", "กพ.": "กุมภาพันธ์", "มีค.": "มีนาคม", "เมย.": "เมษายน", "พค.": "พฤษภาคม", "มิย.": "มิถุนายน", "กค.": "กรกฎาคม", "สค.": "สิงหาคม", "กย.": "กันยายน", "ตค.": "ตุลาคม", "พย.": "พฤศจิกายน", "ธค.": "ธันวาคม",
};
const SHORT_RE = new RegExp(`(?<![\\u0E01-\\u0E4E.])(${Object.keys(SHORT).sort((a, b) => b.length - a.length).map((k) => k.replace(/\./g, "\\.")).join("|")})`, "g");

// Abbreviations whose word depends on what is around them. Runs before SHORT. segments() has already turned spaces next to numbers into JOIN.
const ALONE = "(?<![\\u0E01-\\u0E4E.])", SP = `[\\s${JOIN}]*`, DISTRICT = new RegExp(`^(?:${[...DISTRICTS].sort((a, b) => b.length - a.length).join("|")})`);
const AJARN = new RegExp(`${ALONE}อ\\.${SP}(?=([\\u0E01-\\u0E4E]{2,}(?:${SP}จ\\.)?))`, "g"), MO = new RegExp(`${ALONE}ม\\.${SP}(?=([\\u0E01-\\u0E4E])|(\\d+)(\\/\\d)?)`, "g"), ROAD = new RegExp(`(${ALONE}|ทช\\.)ชม\\.${SP}(?=\\d)`, "g");
function pick(t) {
  const near = (s) => s.replaceAll(JOIN, " ");
  return t.replace(/กม\.\s*\/\s*ชม\./g, `กิโลเมตร${JOIN}ต่อ${JOIN}ชั่วโมง`).replace(/ตรม\.\s*\/\s*/g, `ตารางเมตร${JOIN}ต่อ${JOIN}`).replace(/กก\.วล\./g, `กอกอวอลอ${JOIN}`)
    .replace(ROAD, (m, road, i, all) => /[\d๐-๙]\s*$/.test(near(all.slice(0, i))) || /^\d+\s*นาที/.test(near(all.slice(i + m.length))) ? m : `${road}ชอมอ${JOIN}`) // "ชม.13" is a unit or road code, "24 ชม." is hours
    .replace(AJARN, (m, next) => DISTRICT.test(next) || /จ\.$/.test(next) ? m : `อาจารย์${JOIN}`)
    .replace(MO, (m, name, num, room, i, all) => {
      const end = i + m.length;
      if (/^[ก-ฮ]{1,2}\./.test(all.slice(end))) return m; // "ม.ค.", "ม.ป.ป."
      if ((name || /[^.]$/.test(m)) && /\d\s*$/.test(near(all.slice(0, i)))) return `เมตร${JOIN}`; // "5 ม. จาก", but "โควิด19 ม.15" is village 15
      if (name) return `มหาวิทยาลัย${JOIN}`;
      if (+num > 30) return `มาตรา${JOIN}`;
      const before = near(all.slice(Math.max(0, i - 14), i)), after = near(all.slice(end + num.length, end + num.length + 24));
      return +num <= 6 && !/^\s*(?:ต\.|ตำบล)/.test(after) && (room || /ชั้น|ระดับ|เทียบ|ตอน|จบ|เรียน|[–-]\s*$/.test(before) || /^\s*(?:\(เรียน|โรงเรียน|[–-]\s*ม\.)/.test(after)) ? `มอ${JOIN}` : m;
    });
}

/** Cut one very long phrase between words into even parts the model can hold. */
function fold(p, max) {
  if (p.length <= max) return p ? [p] : [];
  const size = p.length / Math.ceil(p.length / max), out = []; let cur = "";
  for (const w of p.split(" ")) { if (cur && cur.length + w.length > size + 12) { out.push(cur); cur = w; } else cur = cur ? cur + " " + w : w; }
  return cur ? [...out, cur] : out;
}

export class Reader {
  /** @param {Record<string,string>} ipa Thai word -> phonemes  @param {{words?:Record<string,string>, en?:Record<string,string>}} extra newsroom list (text -> Thai spelling) and English word -> phonemes */
  constructor(ipa, { words = {}, en = {} } = {}) {
    this.ipa = ipa; this.en = en; this.max = 0; this.unknown = new Map(); this.syllables = new Map();
    for (const w in ipa) if (w.length > this.max) this.max = w.length;
    this.lists = { exact: Object.entries(words).filter(([k]) => /[\u0E01-\u0E4E\d.]/.test(k)).sort((a, b) => b[0].length - a[0].length), latin: {} };
    for (const [k, v] of Object.entries(words)) if (/^[A-Za-z]+$/.test(k)) this.lists.latin[k.toLowerCase()] = v;
  }

  /** English is resolved first and parked behind one private-use character per word. */
  english(t, bank) {
    const put = (ph) => (bank.push(ph), String.fromCharCode(ENGLISH + bank.length - 1));
    return t.replace(/[A-Za-z]+(?:['’]s\b)?/g, (m) => {
      const w = m.replace(/['’]s$/, ""), k = w.toLowerCase(), caps = w === w.toUpperCase() && w.length > 1;
      const thai = this.lists.latin[k];
      if (thai) return put(this.phrase(thai, []));
      if (!(caps && w.length <= 3) && w.length > 1 && Object.hasOwn(this.en, k)) return put(this.en[k]);
      const parts = caps ? null : this.compound(w);
      return parts ? put(parts.join(" ")) : m; // the normaliser spells what is left: GDP, WWF
    });
  }

  /** "LiveableCity", "envilocaleyes": names made of known words. */
  compound(w) {
    const say = (x) => { const k = x.toLowerCase(), th = this.lists.latin[k]; return th ? this.phrase(th, []) : x.length > 2 && Object.hasOwn(this.en, k) ? this.en[k] : null; };
    const camel = w.split(/(?<=[a-z])(?=[A-Z])/); if (camel.length > 1) { const p = camel.map(say); return p.every(Boolean) ? p : null; }
    const cut = (x, left) => { for (let i = x.length; i >= 3; i--) { const a = say(x.slice(0, i)); if (!a) continue; if (i === x.length) return [a]; const b = left > 1 && cut(x.slice(i), left - 1); if (b) return [a, ...b]; } return null; };
    return w.length >= 7 ? cut(w, 3) : null;
  }

  prep(t, bank) {
    for (const [a, b] of this.lists.exact) t = t.split(a).join(b);
    t = pick(t.replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "").replace(/\u00A0/g, " ")
      .replace(/(?<![\u0E01-\u0E4E])ณ(?=\s)|(?<=อยู่)ณ(?=\s)/g, "นะ") // the word "ณ" alone; never the last letter of "ประมาณ ", "บริเวณ "
      .replace(/https?:\/\/\S+|www\.\S+/g, " ")
      .replace(/เเ/g, "แ").replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, "$1\u0E33").replace(/\u0E4D([\u0E48-\u0E4B])/g, "$1") // เเ -> แ, นํ้า -> น้ำ
      .replace(/([\u0E48-\u0E4B])([\u0E31\u0E34-\u0E39])/g, "$2$1").replace(/([\u0E31\u0E34-\u0E3A\u0E47-\u0E4E])\1+/g, "$1") // marks typed in the wrong order or twice
      .replace(/ฯลฯ/g, " และอื่นอื่น ").replace(/ฯ/g, "").replace(/ปฎิ/g, "ปฏิ")
      .replace(/\b([01]?\d|2[0-4])[.:]([0-5]\d)\s*(?:น\.|นาฬิกา)/g, (_, h, m) => `${+h}${JOIN}นาฬิกา${+m ? `${JOIN}${+m}${JOIN}นาที` : ""}`)
      .replace(/(^|[^\d-])([1-9][\d,.]*)\s*[-–—]\s*(?=\d)(?!\d+-)/g, `$1$2${JOIN}ถึง${JOIN}`)
      .replace(/([\u0E01-\u0E4E.])\s*[–—]\s*(?=\d)/g, `$1${JOIN}ถึง${JOIN}`) // "1 มกราคม–29 เมษายน"
    ).replace(SHORT_RE, (m, _, i, all) => /^[ก-ฮ]\.$/.test(m) && /^(?!ดร\.)[ก-ฮ]{1,2}\./.test(all.slice(i + m.length)) ? m : SHORT[m] + JOIN) // "อ.อ.ป." is spelled out, not "อำเภอ"
      .replace(/([\u0E01-\u0E4E])\s*\/\s*(?=[\u0E01-\u0E4E])/g, "$1 ").replace(/#|_|\*/g, " ").replace(/&/g, " และ ").replace(/\+/g, " บวก ");
    return normalize(this.english(t, bank).replace(/\s*ๆ/g, REPEAT));
  }

  /** Split a run of Thai: fewest unknown characters, then dictionary words over spelled-out syllables. */
  words(s) {
    const n = s.length, best = Array(n + 1).fill(null); best[n] = [0, 0, n, ""];
    const oe = (i) => /^อะ(?!ไ)/.test(s.slice(i, i + 3)) && /เ[ก-ฮ][รล]?[่-๋]?$/.test(s.slice(Math.max(0, i - 4), i)); // "เกอะ" is one vowel, not "เก" + "อะ"
    const ia = (i) => i > 1 && s[i - 2] === "เ" && /^[ก-ฮ]$/.test(s[i - 1]) && /^[งญนมยรลว](?:ี[่-๋]?ย|ื[่-๋]?อ)/.test(s.slice(i, i + 4)); // "เหลียง" is one syllable, not "เห" + "ลี" + "ยง"
    const ok = (i) => i === n || (!MARK.test(s[i]) && !(i > 0 && LEAD.test(s[i - 1])) && !oe(i) && !ia(i));
    const silent = (i) => /^[\u0E01-\u0E2E][\u0E34\u0E38]?\u0E4C/.exec(s.slice(i, i + 3))?.[0].length ?? 0;
    for (let i = n - 1; i >= 0; i--) {
      let b = null;
      const offer = (j, unknown, cost, ph) => { const x = best[j]; if (!x) return; const c = [x[0] + unknown, x[1] + cost, j, ph]; if (!b || c[0] < b[0] || (c[0] === b[0] && c[1] < b[1])) b = c; };
      for (let j = Math.min(n, i + this.max); j > i; j--) if (ok(j) && Object.hasOwn(this.ipa, s.slice(i, j))) offer(j, 0, 1, this.ipa[s.slice(i, j)]);
      if (ok(i)) for (let j = Math.min(n, i + 9); j > i; j--) {
        if (!ok(j)) continue;
        const w = s.slice(i, j); let ph = this.syllables.get(w);
        if (ph === undefined) this.syllables.set(w, (ph = readSyllable(w)));
        if (ph) offer(j, 0, CONSONANT.test(w) ? 9 : 4, ph);
      }
      const q = silent(i); if (q) offer(i + q, 0, 3, "");
      offer(i + 1, 1, 1, null);
      best[i] = b;
    }
    const out = [];
    for (let i = 0; i < n; ) { const [, , j, ph] = best[i]; const last = out[out.length - 1]; if (ph === null && last && last[1] === null) last[0] += s.slice(i, j); else out.push([s.slice(i, j), ph]); i = j; }
    return out;
  }

  phrase(s, bank) {
    const out = [];
    for (const part of s.split(/([\uE000\uE100-\uF8FF])/)) {
      if (part === REPEAT) { if (out.length) out.push(out[out.length - 1]); continue; }
      const c = part.charCodeAt(0); if (c >= ENGLISH && c <= 0xf8ff) { if (bank[c - ENGLISH]) out.push(bank[c - ENGLISH]); continue; }
      for (const run of part.match(/[\u0E01-\u0E4E.]+/g) ?? [])
        for (const bit of run.split(/((?<![\u0E01-\u0E4E])(?:[\u0E01-\u0E2E]{1,5}\.)+)|\./).filter(Boolean)) {
          if (bit.endsWith(".")) { out.push(spellLetters(bit)); continue; }
          for (const [w, ph] of this.words(bit)) { if (ph) out.push(ph); else if (ph === null && THAI.test(w)) this.unknown.set(w, (this.unknown.get(w) ?? 0) + 1); }
        }
    }
    return out.join(" ");
  }

  /** Thai writes a space where a reader breathes, so each phrase is one piece: { p: phonemes, gap: seconds of silence after }. */
  segments(text, { min = 28, max = 200, gap = 0.12, stop = 0.3, para = 0.55 } = {}) {
    const out = [], split = new RegExp(`([^${BREAK}]+)([${BREAK}]*)`, "g");
    for (const raw of text.replace(/\[\d{1,3}\]/g, "").split(/\n+/)) { // [1] is a footnote mark
      const bank = [];
      // a space next to a number ("240 คดี", "มาตรา 117") or between English words is spelling, not a breath
      const soft = raw.replace(/(\d)\s+(?=[\u0E01-\u0E4E])(?!กม\.|ซม\.|กก\.|ตร\.|น\.)/g, `$1${JOIN}`).replace(/([\u0E01-\u0E4E])\s+(?=\d)/g, `$1${JOIN}`).replace(/([A-Za-z])\s+(?=[A-Za-z])/g, `$1${JOIN}`);
      let cur = "";
      const flush = (g) => { if (cur) out.push({ p: cur, gap: g }); cur = ""; };
      for (const m of this.prep(soft, bank).matchAll(split)) {
        for (const x of m[1].split(JOIN)) {
          for (const p of fold(this.phrase(x, bank), max)) { if (cur && cur.length + p.length > max) flush(0.02); cur = cur ? cur + " " + p : p; }
        }
        const hard = /["“”():;!?…•|]/.test(m[2]);
        if (cur.length >= (hard ? 14 : min)) flush(hard ? stop : gap);
      }
      const before = out.length; flush(para); if (out.length === before && out.length) out[out.length - 1].gap = para;
    }
    return out;
  }
}
