import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import { extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";

// Only the Host header models a public installation. Connect to an ephemeral loopback port.
const host = "studio.example.org";
const base = "https://" + host;
process.env.MCP_PUBLIC_ORIGIN = base + ":443";
const { gateway } = await import("../server.mjs");

async function probe(method, headers = {}, rpc, server = gateway) {
  const req = request({
    hostname: "127.0.0.1",
    port: server.address().port,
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
  const log = t.mock.method(console, "info", () => {});
  for (const method of ["GET", "HEAD"]) {
    const response = await probe(method, {
      Host: host.toUpperCase() + ":443",
      Origin: method === "GET" ? "https://chatgpt.com:443" : base + ":443",
    });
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
      { Host: host + ":8443" },
      { Host: "attacker@" + host },
      { Host: host + ":443:443" },
      { Origin: "https://unexpected.test" },
      { Origin: "null" },
      { Origin: "https://chatgpt.com/path" },
      { Origin: "https://other@" + host },
      { Origin: base + ":8443" },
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
  const unsupported = await probe("DELETE");
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "POST");
  for (const [headers, expected] of [
    [{ Accept: "application/json" }, 406],
    [{ "Content-Type": "text/plain" }, 415],
  ]) {
    const response = await probe("POST", headers, { method: "tools/list" });
    assert.equal(response.status, expected);
  }
  const { tools } = (await list.json()).result;
  assert.equal(tools.length, 10);
  for (const tool of tools) {
    assert.deepEqual(tool.securitySchemes, tool._meta.securitySchemes);
    assert.equal(tool.securitySchemes[0].type, "oauth2");
    assert.deepEqual(tool.annotations, {
      readOnlyHint: tool.name !== "create_draft",
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  }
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
    const { result } = await call.json();
    assert.equal(result.isError, true);
    const [header] = result._meta["mcp/www_authenticate"];
    assert.ok(header.includes(`scope="${expected}"`));
    assert.match(header, /error="invalid_token", error_description="[^"]+"/);
  }

  const privateValue = "private-value-never-log";
  const rpc = {
    id: privateValue,
    method: "tools/call",
    params: {
      name: "create_draft",
      arguments: { lesson_id: 1, title: privateValue },
    },
  };
  for (const [headers, meta] of [
    [{}, { "openai/locale": "ru" }],
    [
      { "User-Agent": "ChatGPT/1.0", Authorization: "Bearer " + privateValue },
      {},
    ],
  ]) {
    const call = await probe("POST", headers, {
      ...rpc,
      params: { ...rpc.params, _meta: meta },
    });
    assert.equal(call.status, 200);
    const { result, id } = await call.json();
    assert.equal(id, privateValue);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent, undefined);
    assert.deepEqual(result._meta["mcp/www_authenticate"], [
      call.headers.get("WWW-Authenticate"),
    ]);
    assert.match(
      call.headers.get("WWW-Authenticate"),
      /error_description="[^"]+"/,
    );
    assert.equal(
      extractWWWAuthenticateParams(call).scope,
      "drafts lessons:read",
    );
    assert.ok(!JSON.stringify(result).includes(privateValue));
  }
  const expiredList = await probe(
    "POST",
    { Authorization: "Bearer malformed" },
    { method: "tools/list" },
  );
  assert.equal(expiredList.status, 401);
  assert.equal(
    extractWWWAuthenticateParams(expiredList).error,
    "invalid_token",
  );
  await probe("POST", {}, { method: privateValue });
  const logs = log.mock.calls
    .map((call) => call.arguments.join(" "))
    .join("\n");
  assert.match(logs, /method=tools\/call status=200 challenge=missing_token/);
  assert.match(logs, /method=other status=/);
  for (const sensitive of [host, "https://", "create_draft", privateValue])
    assert.ok(!logs.includes(sensitive));
});

test("non-standard HTTPS port remains part of the authority", async (t) => {
  const authority = "192.0.2.1:8443";
  process.env.MCP_PUBLIC_ORIGIN = "https://" + authority;
  const { gateway: alternate } = await import("../server.mjs?port=8443");
  t.after(() => {
    alternate.close();
    process.env.MCP_PUBLIC_ORIGIN = base + ":443";
  });
  alternate.listen(0, "127.0.0.1");
  await once(alternate, "listening");
  const response = await probe(
    "HEAD",
    { Host: authority },
    undefined,
    alternate,
  );
  assert.equal(response.status, 401);
  assert.equal(
    extractWWWAuthenticateParams(response).resourceMetadataUrl?.host,
    authority,
  );
  for (const Host of ["192.0.2.1", "192.0.2.1:443", authority + ":443"])
    assert.equal(
      (await probe("HEAD", { Host }, undefined, alternate)).status,
      403,
    );
});
