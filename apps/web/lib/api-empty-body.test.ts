import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Node cannot run api.ts directly (it uses parameter properties), so compile it first.
const source = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { api } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const reply = (body: string | null, status = 200) => {
  globalThis.fetch = async () => new Response(body, { status });
};

test("an empty 200 reply reads as null, so a screen can clear what it was showing", async () => {
  // The server sends null this way, for example GET /attendance/me when nobody is on shift.
  reply("");
  assert.equal(await api.get("/attendance/me"), null);
});

test("replies with a body and failed requests are read as before", async () => {
  reply('{"id":"a"}');
  assert.deepEqual(await api.get("/x"), { id: "a" });
  reply("null");
  assert.equal(await api.get("/x"), null);
  reply(null, 204);
  assert.equal(await api.delete("/x"), undefined);
  reply('{"message":"Not clocked in"}', 400);
  await assert.rejects(api.post("/x"), { message: "Not clocked in", status: 400 });
  reply("<html>");
  await assert.rejects(api.get("/x"), SyntaxError);
});
