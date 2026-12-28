import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Reader } from "./public/tts/v2/reader.js";
import { readSyllable } from "./public/tts/v2/syllable.js";
import { complete, finish, longest, syllables } from "./public/tts/v2/tone.js";

const json = (f) => JSON.parse(fs.readFileSync(new URL(`./public/tts/v2/${f}`, import.meta.url), "utf8"));
const reader = new Reader(json("ipa.json"), { words: json("words.json"), en: json("en.json") });
const say = (t) => reader.segments(t).map((s) => s.p).join(" ");

test("spelling rules read syllables the dictionary lacks", () => {
  assert.equal(readSyllable("กิน"), "kin˧");
  assert.equal(readSyllable("หนา"), "naː˩˩˦");
  assert.equal(readSyllable("คาด"), "kʰaːt̚˥˩");
  assert.equal(readSyllable("ฟิล์ม"), "fim˧");
  assert.equal(readSyllable("กฤษ"), "krit̚˨˩");
});

test("everyday words are not read letter by letter", () => {
  assert.equal(say("ไทย"), "tʰaj˧");
  assert.equal(say("จบ"), "t͡ɕop̚˨˩");
  assert.equal(say("พฤษภาคม"), "pʰrɯt̚˦˥.sa˨˩.pʰaː˧.kʰom˧");
});

test("abbreviations, decimals, ranges and names we use", () => {
  assert.equal(say("ร่างพ.ร.บ.อากาศสะอาด"), say("ร่าง พอรอบอ อากาศสะอาด"));
  assert.equal(say("นายกอบจ.เชียงใหม่"), say("นายก ออบอจอ เชียงใหม่"));
  assert.equal(say("PM2.5"), say("พีเอ็มสองจุดห้า"));
  assert.equal(say("12-15 คน"), say("สิบสองถึงสิบห้าคน"));
  assert.equal(say("เด็กๆ"), say("เด็กเด็ก"));
  assert.equal(say("FireD"), say("ไฟดี"));
  assert.equal(say("257 ราย[1]"), say("257 ราย"));
  assert.equal(say("1 มกราคม–29 เมษายน"), say("1 มกราคมถึง 29 เมษายน"));
  assert.match(say("ชาวปกาเกอะญอ"), /kɤʔ/);
});

test("ณ is read นะ only when it stands alone", () => {
  assert.equal(say("ประมาณ สองคน"), say("ประมาณสองคน"));
  assert.doesNotMatch(say("บริเวณ นั้น"), /naʔ/);
  assert.equal(say("จัดขึ้น ณ เชียงใหม่"), say("จัดขึ้น นะ เชียงใหม่"));
  assert.equal(say("พ.ร.บ อากาศ"), say("พ.ร.บ. อากาศ"));
  assert.equal(say("เหลียง"), "lia̯ŋ˩˩˦");
});

test("short forms are read by what is around them", () => {
  const flat = (t) => say(t).replace(/[ .]+/g, ".");
  for (const [written, spoken] of [
    ["อ.ไพสิฐ กล่าว", "อาจารย์ ไพสิฐ กล่าว"], ["อ.แม่ริม จ.เชียงใหม่", "อำเภอ แม่ริม จังหวัด เชียงใหม่"],
    ["ม.รามคำแหง", "มหาวิทยาลัย รามคำแหง"], ["ม.4 ต.บ้านปง", "หมู่ 4 ตำบล บ้านปง"], ["ชั้น ม.6", "ชั้น มอ 6"], ["ม.39", "มาตรา 39"],
    ["วัด 5 ม. จาก", "วัด 5 เมตร จาก"], ["โควิด19 ม.15", "โควิด19 หมู่ 15"], ["21 ม.ค. 2568", "21 มกราคม 2568"],
    ["ป่าที่ ชม.13", "ป่าที่ ชอมอ 13"], ["ภายใน 24 ชม.", "ภายใน 24 ชั่วโมง"], ["นาน 2 ชม.30 นาที", "นาน 2 ชั่วโมง 30 นาที"], ["30 กม./ชม.", "30 กิโลเมตร ต่อ ชั่วโมง"],
  ]) assert.equal(flat(written), flat(spoken), written);
});

test("pieces stay short enough for the model and nothing is dropped", () => {
  const pieces = reader.segments("ประชาชนในพื้นที่ป่า".repeat(60) + "\nจบข่าว");
  assert.ok(pieces.every((s) => s.p.length <= 230 && s.gap >= 0));
  assert.ok(!pieces.some((s) => s.p.includes("undefined") || s.p.includes("null")));
  const syllables = (t) => say(t).split(/[ .]/).length;
  assert.equal(syllables("ประชาชนในพื้นที่ป่า".repeat(60)), 60 * syllables("ประชาชนในพื้นที่ป่า"));
});

test("the download bar knows the size of the voice file", () => {
  // Vercel sends voice.bin without a content-length, so the bar relies on the number written in worker.js
  const size = fs.statSync(new URL("./public/tts/v2/voice.bin", import.meta.url)).size;
  const worker = fs.readFileSync(new URL("./public/tts/v2/worker.js", import.meta.url), "utf8");
  assert.equal(Number(worker.match(/content-length"\)\) \|\| (\d+)/)[1]), size);
});

test("the credit the voice licence asks for ships with it", () => {
  const notice = fs.readFileSync(new URL("./public/tts/v2/NOTICE.txt", import.meta.url), "utf8");
  for (const s of ["FireH2O", "CC BY-SA 4.0", "Kyutai", "Som TTS", "Porjai", "THAI SER"]) assert.ok(notice.includes(s), s);
});

test("a phrase with words missing, or one that babbles on, is made again", () => {
  const p = reader.segments("อนุญาตการจัดการไฟในไร่หมุนเวียน")[0].p, n = syllables(p);
  assert.ok(n >= 9);
  assert.equal(complete(p, n * 0.28), true);
  assert.equal(complete(p, n * 0.05), false);
  assert.equal(complete(p, longest(p)), false);
});

test("the finished clip is louder, never clips and has silent ends", () => {
  const tone = Float32Array.from({ length: 24000 }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 300 * i) / 24000));
  const out = finish([tone.subarray(0, 9000), tone.subarray(9000)], 24000, 24000), peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  assert.equal(out.length, 24000);
  assert.ok(peak(out) > 0.2 * 32767 && peak(out) < 0.3 * 32767);
  assert.ok(Math.abs(out[0]) < 200 && Math.abs(out.at(-1)) < 1500);
  assert.ok(peak(finish([tone.map((x) => x * 20)], 24000, 24000)) <= 32767);
});
