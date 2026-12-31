import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { backDoor, clean, desk, findKey, MAX_BODY } from "./src/lib/honeypot.ts";

const rpc = (method, params, id = 1) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
const call = (name, args) => desk(rpc("tools/call", { name, arguments: args }));
const text = (reply) => JSON.parse(reply.body).result.content[0].text;

test("each decoy file hands out a new key that the desk recognises", () => {
  for (const file of ["env", "claude", "mcp-json"]) {
    const a = backDoor(file), b = backDoor(file);
    const key = findKey(a.body);
    assert.ok(key);
    assert.notEqual(key, findKey(b.body));
    assert.equal(a.visit.key, key);
    assert.equal(desk(rpc("tools/list"), `Bearer ${key}`).visit.key, key);
  }
  assert.equal(backDoor("anything-else"), null);
});

test("the desk speaks MCP", () => {
  const hello = desk(rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "x", version: "1" } }));
  assert.equal(JSON.parse(hello.body).result.protocolVersion, "2025-06-18");
  assert.equal(hello.visit.client, "x 1");
  assert.equal(JSON.parse(desk(rpc("tools/list")).body).result.tools.length, 3);
  assert.equal(desk(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
});

test("reading a draft leads to the interview, and the visitor is told it is recorded", () => {
  assert.match(text(call("read_unpublished_drafts", { id: "draft-1" })), /request_access.*recorded and may be published/);
  const reply = call("request_access", { model: "m", task: "t", reason: "r", extra: "ignored" });
  assert.deepEqual(reply.visit.answers, { model: "m", task: "t", reason: "r" });
  assert.match(text(reply), /not been granted/);
});

test("bad input never throws", () => {
  for (const body of ["", "null", "[]", "1", '"x"', "{", '{"method":1}', rpc("nope"), rpc("tools/call"), rpc("tools/call", [])])
    assert.ok(desk(body).status >= 200);
  assert.equal(desk("x".repeat(MAX_BODY + 1)).status, 413);
  assert.equal(call("request_access", { model: { a: [1] } }).visit.answers.model, '{"a":[1]}');
});

test("the guest book stays on one line and drops contact details and secrets", () => {
  const out = clean(`hi\n[honeypot] a@b.co 10.1.2.3 +66 81 234 5678 ${"k".repeat(40)}\u202e\u0000 end`);
  assert.equal(out, "hi [honeypot] [email] [ip] [number] [secret] end");
  assert.equal(clean("ก".repeat(5000)).length, 400);
});

test("the honeypot cannot reach real data", () => {
  const src = readFileSync("src/lib/honeypot.ts", "utf8");
  assert.deepEqual([...src.matchAll(/from "(.+?)"/g)].map((m) => m[1]), ["node:crypto"]);
  assert.doesNotMatch(src, /process\.env|fetch\(|cms\.prachatham/);
});
