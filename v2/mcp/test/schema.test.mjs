import assert from "node:assert/strict";
import test from "node:test";
import { catalog, requiredScopes, schemas } from "../tools.mjs";

test("only private draft creation writes, lesson targeting needs permission", () => {
  const writes = catalog.filter((tool) => !tool.annotations.readOnlyHint);
  assert.deepEqual(writes.map((tool) => tool.name), ["create_draft"]);
  for (const tool of catalog) {
    assert.deepEqual(requiredScopes(tool.name, {}), tool.securitySchemes[0].scopes);
  }
  assert.deepEqual(requiredScopes("create_draft", { lesson_id: 1 }), [
    "drafts",
    "lessons:read",
  ]);
  assert.deepEqual(requiredScopes("create_draft", {}), ["drafts"]);
});

test("limit packs and reject extra fields or attempts to publish", () => {
  const schema = schemas.get("create_draft");
  const block = { kind: "open", prompt: "What do you usually order?" };
  const pack = {
    request_id: "example-1",
    title: "Coffee",
    mode: "homework",
    blocks: Array(30).fill(block),
  };
  assert.equal(schema.safeParse(pack).success, true);
  for (const change of [
    { blocks: [] },
    { blocks: Array(31).fill(block) },
    { blocks: [{ ...block, visible: true }] },
    { publish: true },
    { student_id: 1 },
  ]) {
    assert.equal(schema.safeParse({ ...pack, ...change }).success, false);
  }
});
