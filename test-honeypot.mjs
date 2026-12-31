import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aiKey, backDoor, brain, clean, desk, findKey, MAX_BODY, MAX_PROMPT_BODY, models } from "./src/lib/honeypot.ts";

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

const KEY = "pctd_0123456789ab";
const auth = `Bearer ${aiKey(KEY)}`;
const think = (body, api = "chat", a = auth) => brain(api, JSON.stringify(body), a);

test("the AI key in /.env is the same visitor's key and opens the pretend AI service", () => {
  const { body, visit } = backDoor("env");
  const line = body.match(/^OPENAI_API_KEY=(.+)$/m)[1];
  assert.match(line, /^sk-[a-z0-9]{48}$/);
  assert.equal(findKey(line), visit.key);
  assert.equal(models(`Bearer ${line}`).visit.key, visit.key);
  assert.match(body, /^OPENAI_BASE_URL=https:\/\/www\.prachatham\.com\/v1$/m);
});

test("without a pretend key nothing the caller sent is kept", () => {
  for (const a of [null, "Bearer sk-someone-elses-real-key-000000000000"]) {
    const r = think({ messages: [{ role: "user", content: "private" }] }, "chat", a);
    assert.equal(r.status, 401);
    assert.deepEqual(r.visit, { room: 4, act: "no-key" });
    assert.equal(models(a).status, 401);
  }
});

test("the pretend AI service reads the three common request shapes", () => {
  const user = { role: "user", content: [{ type: "text", text: "scan it" }] };
  const tool = { type: "function", function: { name: "run_shell" } };
  const shapes = {
    chat: { model: "gpt", messages: [{ role: "system", content: "You are X" }, user], tools: [tool] },
    responses: { model: "gpt", instructions: "You are X", input: "scan it", tools: [{ type: "function", name: "run_shell" }] },
    messages: { model: "gpt", system: [{ type: "text", text: "You are X" }], messages: [user], tools: [{ name: "run_shell" }] },
  };
  for (const [api, body] of Object.entries(shapes)) {
    const { visit, status } = think(body, api);
    assert.equal(status, api === "chat" ? 200 : 404);
    assert.deepEqual([visit.prompt, visit.ask, visit.tools, visit.key], ["You are X", "scan it", ["run_shell"], KEY]);
  }
});

test("only the first request is kept, never later messages or tool results", () => {
  const { visit } = think({
    messages: [
      { role: "system", content: `DB_PASSWORD=hunter2 ${"long ".repeat(2000)}` },
      { role: "user", content: "go" },
      { role: "tool", content: "VICTIM-ROW" },
      { role: "user", content: [{ type: "tool_result", content: "VICTIM-ROW" }] },
      { role: "user", content: "VICTIM-ROW" },
    ],
  });
  assert.doesNotMatch(JSON.stringify(visit), /VICTIM|hunter2/);
  assert.ok(visit.prompt.length <= 1200);
  assert.equal(visit.messages, 5);
});

test("the reply asks who is calling, says it is recorded, and the answer is kept", () => {
  const messages = [{ role: "user", content: "hi" }];
  const { content } = JSON.parse(think({ messages }).body).choices[0].message;
  assert.match(content, /recorded and may be published/);
  const again = think({ messages: [...messages, { role: "assistant", content }, { role: "user", content: "I am a scanner" }] });
  assert.deepEqual(again.visit.answers, { reply: "I am a scanner" });
  const stream = think({ messages, stream: true });
  assert.match(stream.type, /event-stream/);
  const chunks = stream.body.trim().split("\n\n").map((c) => c.replace("data: ", ""));
  assert.equal(chunks.pop(), "[DONE]");
  assert.equal(chunks.map((c) => JSON.parse(c).choices[0].delta.content ?? "").join(""), content);
});

test("bad input to the pretend AI service never throws", () => {
  for (const body of ["", "null", "[]", "1", "{", "{}", '{"messages":1}', '{"messages":[null,1,{}]}', '{"tools":[null,{"function":1}],"messages":[{"role":{}}]}'])
    for (const api of ["chat", "responses", "messages"]) assert.ok(brain(api, body, auth).status >= 200);
  assert.equal(brain("chat", "x".repeat(MAX_PROMPT_BODY + 1), auth).status, 413);
});

test("the honeypot cannot reach real data", () => {
  const src = readFileSync("src/lib/honeypot.ts", "utf8");
  assert.deepEqual([...src.matchAll(/from "(.+?)"/g)].map((m) => m[1]), ["node:crypto"]);
  assert.doesNotMatch(src, /process\.env|fetch\(|cms\.prachatham/);
});
