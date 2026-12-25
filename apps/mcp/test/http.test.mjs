import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import { extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";

// Only the Host header models a public installation. Connect to an ephemeral loopback port.
const host = "192.0.2.1:8443";
const base = "https://" + host;
process.env.MCP_PUBLIC_ORIGIN = base;
const { gateway } = await import("../server.mjs");

async function probe(method, headers = {}, rpc) {
  const req = request({
    hostname: "127.0.0.1",
    port: gateway.address().port,
    path: "/mcp",
    method,
    headers: {
      Host: host,
      Accept: "application/json, text/event-stream",
      ...(rpc ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  });
  req.end(rpc ? JSON.stringify({ jsonrpc: "2.0", id: 1, ...rpc }) : undefined);
  const [res] = await once(req, "response");
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  return new Response(chunks.length ? Buffer.concat(chunks) : null, {
    status: res.statusCode,
    headers: res.headers,
  });
}

test("OAuth discovery keeps host checks and public MCP negotiation", async (t) => {
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  t.after(() => gateway.close());
  for (const method of ["GET", "HEAD"]) {
    const response = await probe(method, { Origin: "https://chatgpt.com" });
    assert.equal(response.status, 401);
    const { resourceMetadataUrl, scope } =
      extractWWWAuthenticateParams(response);
    assert.equal(
      resourceMetadataUrl?.href,
      base + "/.well-known/oauth-protected-resource/mcp",
    );
    assert.equal(scope, "drafts");
    if (method === "HEAD") assert.equal(await response.text(), "");
    for (const headers of [
      { Host: "unexpected.test" },
      { Origin: "https://unexpected.test" },
    ]) {
      const denied = await probe(method, headers);
      assert.equal(denied.status, 403);
      assert.ok(!denied.headers.has("www-authenticate"));
    }
  }

  const init = await probe(
    "POST",
    {},
    {
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    },
  );
  assert.equal(init.status, 200);
  assert.equal((await init.json()).result.serverInfo.name, "dilms");
  const list = await probe("POST", {}, { method: "tools/list" });
  assert.equal(list.status, 200);
  assert.ok(
    (await list.json()).result.tools.some(
      (tool) => tool.name === "get_workspace",
    ),
  );
  for (const [name, args, expected] of [
    ["get_workspace", {}, "drafts"],
    ["list_drafts", {}, "drafts"],
    ["create_draft", {}, "drafts"],
    ["create_draft", { lesson_id: 1 }, "drafts lessons:read"],
    ["list_lessons", {}, "drafts lessons:read"],
    ["get_lesson_notes", { lesson_id: 1 }, "drafts lessons:read notes:read"],
    [
      "get_profile_notes",
      { lesson_id: 1 },
      "drafts lessons:read profile_notes:read",
    ],
    [
      "get_submitted_answers",
      { lesson_id: 1 },
      "drafts lessons:read answers:read",
    ],
  ]) {
    const call = await probe(
      "POST",
      {},
      {
        method: "tools/call",
        params: { name, arguments: args },
      },
    );
    assert.equal(call.status, 401);
    assert.equal(extractWWWAuthenticateParams(call).scope, expected, name);
  }
});
