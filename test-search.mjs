import test from "node:test";
import assert from "node:assert/strict";
import { buildSearchIndex, plainText, searchIndex, splitWords } from "./src/lib/search.ts";

const index = buildSearchIndex([
  { id: 1, title: "ป่าชุมชนจะยั่งยืนต้องเชื่อมสิทธิชุมชน", content: "<p>เศรษฐกิจฐานป่า และการรับมือวิกฤตที่เชียงใหม่</p>" },
  { id: 2, title: "ต้นฉำฉากับลมหายใจสันกำแพง", content: "<p>หมอต้นไม้ดูแลต้นไม้ใหญ่ริมถนนเชียงใหม่</p>" },
  { id: 3, title: "ฝุ่น PM2.5 &#8211; ใครรับผิดชอบ", content: "<p>ชาวเชียงใหม่ฟ้องศาลปกครอง</p><script>var secretword = 1</script>" },
  { id: 4, title: "ขนส่งสาธารณะ", content: '<p>รถเมล์เชียงใหม่ <a href="https://example.com/hiddenlink">อ่านต่อ</a></p>' },
].map((post) => ({ id: post.id, title: plainText(post.title), content: plainText(post.content) })));
const find = (query) => searchIndex(index, query);

test("a Thai phrase is found when its words are apart in the article", () => {
  assert.equal(find("ป่าชุมชนยั่งยืน")[0], 1);
  assert.equal(find("ใครดูแลต้นไม้ใหญ่")[0], 2);
});

test("what WordPress found as typed is still found, half words too", () => {
  assert.deepEqual(find("ฉำฉ"), [2]);
  assert.equal(find("ฝุ่น เชียงใหม่")[0], 3);
  assert.equal(find("pm2.5")[0], 3);
});

test("posts that share only a common word are left out", () => {
  assert.deepEqual(find("ฉำฉา เชียงใหม่"), [2]);
});

test("spellings that look the same match", () => {
  assert.deepEqual(splitWords("เเม่แจ่ม"), splitWords("แม่แจ่ม"));
  assert.deepEqual(find("ฉ\u0E4D\u0E32ฉา"), [2]);
});

test("nothing for unknown words, empty input, markup or code", () => {
  for (const query of ["zzzz", "", "   ", "secretword", "hiddenlink", "((("]) assert.deepEqual(find(query), [], query);
  assert.deepEqual(searchIndex(buildSearchIndex([]), "ป่า"), []);
});
