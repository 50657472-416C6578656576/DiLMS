// Only called by infra/test_playground.py in an isolated checkout with synthetic data.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

assert.equal(await readFile(".disposable-playground", "utf8"), "temporary");
const base = "http://127.0.0.1:5180";
const resource = base + "/mcp";
const metadata = await (
  await fetch(base + "/.well-known/oauth-protected-resource/mcp")
).json();
assert.equal(metadata.resource, resource);
const secret = (
  await readFile(".local/playground/password.txt", "utf8")
).trim();
const cookies = new Map();
async function browser(path, data) {
  const headers = {
    Origin: base,
    Cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
  };
  let body;
  if (data) {
    headers["X-CSRFToken"] = cookies.get("csrftoken");
    if (data instanceof URLSearchParams) body = data;
    else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(data);
    }
  }
  const res = await fetch(base + path, {
    redirect: "manual",
    method: data ? "POST" : "GET",
    headers,
    body,
  });
  for (const header of res.headers.getSetCookie()) {
    const [key, value] = header.split(";")[0].split("=");
    cookies.set(key, value);
  }
  assert.ok(
    res.ok || res.status === 302,
    path.split("?")[0] + " returned " + res.status,
  );
  return res;
}
await browser("/api/state/");
await browser("/api/login/", { username: "teacher", password: secret });
const redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect";
const clientMeta = await (
  await fetch(base + "/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
    }),
  })
).json();
assert.ok(clientMeta.client_id);
const verifier = randomBytes(32).toString("base64url");
const client_id = clientMeta.client_id;
const params = new URLSearchParams({
  client_id,
  redirect_uri,
  resource,
  response_type: "code",
  state: "check-round-trip",
  scope: "drafts lessons:read answers:read notes:read profile_notes:read",
  code_challenge_method: "S256",
  code_challenge: createHash("sha256").update(verifier).digest("base64url"),
});
const html = await (await browser("/oauth/authorize?" + params)).text();
const consent = html.match(/name="consent" value="([^"]+)"/)[1];
const redirect = await browser(
  "/oauth/authorize",
  new URLSearchParams({
    consent,
    decision: "allow",
    read_lessons: "yes",
    read_answers: "yes",
  }),
);
assert.equal(redirect.status, 302);
const returned = new URL(redirect.headers.get("location"));
assert.equal(returned.searchParams.get("state"), "check-round-trip");
const token = await (
  await fetch(base + "/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: returned.searchParams.get("code"),
      client_id,
      redirect_uri,
      resource,
      code_verifier: verifier,
    }),
  })
).json();
assert.equal(token.scope, "drafts lessons:read answers:read");
const authorization = "Bearer " + token.access_token;
const transport = new StreamableHTTPClientTransport(new URL(resource), {
  requestInit: { headers: { Authorization: authorization } },
});
const client = new Client({ name: "dilms-roundtrip", version: "1.0" });
async function invoke(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name);
  return result.structuredContent;
}
async function raw(name) {
  return fetch(resource, {
    method: "POST",
    headers: {
      Authorization: authorization,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: { lesson_id: 1 } },
    }),
  });
}
await client.connect(transport);
try {
  assert.equal((await client.listTools()).tools.length, 10);
  const capabilities = await invoke("get_workspace");
  assert.ok(capabilities.read_answers && !capabilities.read_notes);
  assert.equal(capabilities.read_profile_notes, false);
  const submissions = await invoke("get_submitted_answers", { lesson_id: 1 });
  assert.equal(submissions.submissions.length, 1);
  const denied = await raw("get_lesson_notes");
  assert.equal(denied.status, 403);
  assert.match(denied.headers.get("www-authenticate"), /insufficient_scope/);
  const profile = await raw("get_profile_notes");
  assert.equal(profile.status, 403);
  assert.match(profile.headers.get("www-authenticate"), /profile_notes:read/);
  const pack = {
    request_id: "roundtrip-test-1",
    mode: "lesson",
    title: "At the café",
    blocks: [
      { kind: "text", prompt: "Order politely." },
      { kind: "gap", prompt: "Could I ___ a tea?", accepted: ["have"] },
    ],
  };
  const first = await invoke("create_draft", pack);
  assert.equal(first.id, (await invoke("create_draft", pack)).id);
  assert.equal((await invoke("get_draft", { id: first.id })).blocks.length, 2);
  assert.equal((await invoke("list_drafts")).drafts.length, 1);
  const grants = await (await browser("/api/connections/")).json();
  const oauth = grants.connections.find((c) => c.name === "ChatGPT");
  assert.equal(oauth.editable, false);
  await browser("/api/connections/revoke/", { id: oauth.id });
  const expired = await raw("get_workspace");
  assert.equal(expired.status, 401);
  assert.match(expired.headers.get("www-authenticate"), /invalid_token/);
} finally {
  await client.close();
}
for (const role of ["teacher", "admin"]) {
  const local = new Client({ name: "dilms-desktop", version: "1.0" });
  await local.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["apps/mcp/desktop.mjs", role],
    }),
  );
  try {
    assert.equal(
      (await local.listTools()).tools.length,
      role === "admin" ? 4 : 10,
    );
    const answer = await local.callTool({
      name: "get_workspace",
      arguments: {},
    });
    assert.equal(answer.structuredContent.role, role);
    assert.equal(answer.structuredContent.read_notes, false);
    assert.equal(answer.structuredContent.read_profile_notes, false);
  } finally {
    await local.close();
  }
}
console.log(
  "MCP OAuth, permissions, SDK, retries, revocation and both desktop profiles verified.",
);
