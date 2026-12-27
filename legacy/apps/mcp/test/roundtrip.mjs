// Only called by infra/test_playground.py in an isolated checkout with synthetic data.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { serverFor } from "../protocol.mjs";

assert.equal(await readFile(".disposable-playground", "utf8"), "temporary");
assert.ok(!process.env.MCP_PUBLIC_ORIGIN);
const base = "http://127.0.0.1:5180";
const resource = base + "/mcp";
// Never let an unexpected discovery response send test credentials outside this playground.
function localFetch(input, init) {
  const url = new URL(input instanceof Request ? input.url : input, base);
  assert.equal(url.origin, base);
  return fetch(url, { ...init, redirect: "manual" });
}
const challenge = await localFetch(resource);
assert.equal(challenge.status, 401);
const { resourceMetadataUrl, scope: initialScope } =
  extractWWWAuthenticateParams(challenge);
assert.equal(resourceMetadataUrl?.origin, base);
assert.equal(initialScope, "drafts");
const {
  authorizationServerUrl: issuer,
  authorizationServerMetadata: metadata,
  resourceMetadata,
} = await discoverOAuthServerInfo(resource, {
  resourceMetadataUrl,
  fetchFn: localFetch,
});
assert.equal(resourceMetadata.resource, resource);
assert.deepEqual(resourceMetadata.authorization_servers, [base]);
assert.equal(issuer, base);
assert.equal(metadata.issuer, issuer);
assert.equal(metadata.authorization_response_iss_parameter_supported, true);
assert.ok(metadata.code_challenge_methods_supported.includes("S256"));
assert.ok(metadata.token_endpoint_auth_methods_supported.includes("none"));
for (const endpoint of [
  metadata.registration_endpoint,
  metadata.authorization_endpoint,
  metadata.token_endpoint,
])
  assert.equal(new URL(endpoint).origin, base);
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
  const res = await localFetch(path, {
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
    new URL(path, base).pathname + " returned " + res.status,
  );
  return res;
}
await browser("/api/state/");
await browser("/api/login/", { username: "teacher", password: secret });
const redirectUrl = "https://chatgpt.com/connector_platform_oauth_redirect";
// The MCP SDK reuses the original public client for incremental consent.
// Register only for the initial challenge, not the later read permissions.
const clientInformation = await registerClient(issuer, {
  metadata,
  clientMetadata: {
    redirect_uris: [redirectUrl],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
  },
  scope: initialScope,
  fetchFn: localFetch,
});
assert.ok(clientInformation.client_id);
async function authorize(scope, permissions = {}) {
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata,
    clientInformation,
    redirectUrl,
    scope,
    resource,
    state: "check-round-trip",
  });
  const html = await (await browser(authorizationUrl)).text();
  if (scope === "drafts") assert.doesNotMatch(html, /type="checkbox"/);
  for (const field of Object.keys(permissions))
    assert.ok(html.includes(`name="${field}"`));
  const consent = html.match(/name="consent" value="([^"]+)"/)[1];
  const redirect = await browser(
    metadata.authorization_endpoint,
    new URLSearchParams({
      consent,
      decision: "allow",
      ...permissions,
    }),
  );
  assert.equal(redirect.status, 302);
  const returned = new URL(redirect.headers.get("location"));
  assert.equal(returned.origin + returned.pathname, redirectUrl);
  assert.equal(returned.searchParams.get("iss"), issuer);
  assert.equal(returned.searchParams.get("state"), "check-round-trip");
  assert.ok(returned.searchParams.has("code"));
  const token = await exchangeAuthorization(issuer, {
    metadata,
    clientInformation,
    authorizationCode: returned.searchParams.get("code"),
    codeVerifier,
    redirectUri: redirectUrl,
    resource,
    fetchFn: localFetch,
  });
  assert.equal(token.scope, scope);
  assert.equal(!!token.refresh_token, !!permissions.offline_access);
  if (!token.refresh_token) return "Bearer " + token.access_token;
  const renewed = await refreshAuthorization(issuer, {
    metadata,
    clientInformation,
    refreshToken: token.refresh_token,
    resource,
    fetchFn: localFetch,
  });
  assert.ok(
    renewed.refresh_token && renewed.refresh_token !== token.refresh_token,
  );
  assert.ok(renewed.access_token !== token.access_token);
  assert.equal(renewed.scope, scope);
  return "Bearer " + renewed.access_token;
}

const basic = await authorize(initialScope);
const workspace = await raw(basic, "get_workspace", {});
assert.equal(workspace.status, 200);
assert.equal(
  (await workspace.json()).result.structuredContent.read_lessons,
  false,
);
const deniedAnswers = await raw(basic, "get_submitted_answers");
assertChallenge(
  deniedAnswers,
  403,
  "drafts lessons:read answers:read",
  "insufficient_scope",
);
const targetedPack = {
  request_id: "roundtrip-test-1",
  mode: "lesson",
  title: "At the café",
  lesson_id: 1,
  blocks: [
    { kind: "text", prompt: "Order politely." },
    { kind: "gap", prompt: "Could I ___ a tea?", accepted: ["have"] },
  ],
};
const deniedDraft = await raw(basic, "create_draft", targetedPack, {
  "openai/locale": "ru",
});
assert.equal(deniedDraft.status, 200);
assertToolChallenge(
  (await deniedDraft.json()).result,
  "drafts lessons:read",
  "insufficient_scope",
);
assert.equal(
  (await (await raw(basic, "list_drafts", {})).json()).result.structuredContent
    .drafts.length,
  0,
);
const authorization = await authorize(
  extractWWWAuthenticateParams(deniedAnswers).scope,
  {
    read_lessons: "yes",
    read_answers: "yes",
  },
);
// A new grant must never expand an already-issued token.
assertChallenge(
  await raw(basic, "get_submitted_answers"),
  403,
  "drafts lessons:read answers:read",
  "insufficient_scope",
);
const transport = new StreamableHTTPClientTransport(new URL(resource), {
  requestInit: { headers: { Authorization: authorization } },
});
const client = new Client({ name: "dilms-roundtrip", version: "1.0" });
async function invoke(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name);
  return result.structuredContent;
}
function assertChallenge(response, status, scope, error) {
  assert.equal(response.status, status);
  assertOAuthFields(response, scope, error);
}
function assertOAuthFields(
  response,
  scope,
  error,
  expectedUrl = resourceMetadataUrl,
) {
  const parsed = extractWWWAuthenticateParams(response);
  assert.equal(parsed.scope, scope);
  assert.equal(parsed.error, error);
  assert.equal(parsed.resourceMetadataUrl?.href, expectedUrl.href);
}
function assertToolChallenge(result, scope, error, expectedUrl) {
  assert.ok(result.isError);
  assert.equal(result.structuredContent, undefined);
  const [header] = result._meta["mcp/www_authenticate"];
  assert.match(header, /error_description="[^"]+"/);
  const response = new Response(null, {
    headers: { "WWW-Authenticate": header },
  });
  assertOAuthFields(response, scope, error, expectedUrl);
}
async function raw(bearer, name, args = { lesson_id: 1 }, _meta) {
  return localFetch(resource, {
    method: "POST",
    headers: {
      Authorization: bearer,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args, _meta },
    }),
  });
}
await client.connect(transport);
try {
  assert.equal((await client.listTools()).tools.length, 10);
  const capabilities = await invoke("get_workspace");
  assert.deepEqual(capabilities.permissions, [
    "drafts",
    "lessons:read",
    "answers:read",
  ]);
  assert.ok(capabilities.read_answers && !capabilities.read_notes);
  assert.equal(capabilities.read_profile_notes, false);
  const submissions = await invoke("get_submitted_answers", { lesson_id: 1 });
  assert.equal(submissions.submissions.length, 1);
  const denied = await raw(authorization, "get_lesson_notes");
  assertChallenge(
    denied,
    403,
    "drafts lessons:read notes:read",
    "insufficient_scope",
  );
  const profile = await raw(authorization, "get_profile_notes");
  assertChallenge(
    profile,
    403,
    "drafts lessons:read profile_notes:read",
    "insufficient_scope",
  );
  const first = await invoke("create_draft", targetedPack);
  assert.equal(first.lesson_id, 1);
  assert.equal(first.id, (await invoke("create_draft", targetedPack)).id);
  assert.equal((await invoke("get_draft", { id: first.id })).blocks.length, 2);
  assert.equal((await invoke("list_drafts")).drafts.length, 1);
  const grants = await (await browser("/api/connections/")).json();
  const oauth = grants.connections.find(
    (c) => c.kind === "oauth" && c.read_answers,
  );
  assert.equal(oauth.editable, false);
  await browser("/api/connections/revoke/", { id: oauth.id });
  const expired = await raw(authorization, "get_workspace", {});
  assertChallenge(expired, 401, "drafts", "invalid_token");
  const expiredRead = await raw(authorization, "get_submitted_answers");
  assertChallenge(
    expiredRead,
    401,
    "drafts lessons:read answers:read",
    "invalid_token",
  );
  const reconnect = await raw(
    authorization,
    "get_workspace",
    {},
    { "openai/locale": "ru" },
  );
  assert.equal(reconnect.status, 200);
  assertToolChallenge(
    (await reconnect.json()).result,
    "drafts",
    "invalid_token",
  );
} finally {
  await client.close();
}
await browser("/api/logout/", {});
await browser("/api/state/");
await browser("/api/login/", { username: "admin", password: secret });
const adminToken = await authorize(initialScope + " offline_access", {
  offline_access: "yes",
});
const admin = new Client({ name: "dilms-http-admin", version: "1.0" });
await admin.connect(
  new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: adminToken } },
  }),
);
try {
  const { tools } = await admin.listTools();
  assert.equal(tools.length, 4);
  const create = tools.find((tool) => tool.name === "create_draft");
  assert.ok(!("lesson_id" in create.inputSchema.properties));
  const denied = await admin.callTool({
    name: "create_draft",
    arguments: targetedPack,
  });
  assert.equal(denied.isError, true);
  assert.equal(denied._meta?.["mcp/www_authenticate"], undefined);
} finally {
  await admin.close();
}

// Check the MCP error envelope as well as the HTTP preflight. A grant can be
// revoked between preflight and execution, and stdio skips HTTP entirely.
const [peer, service] = InMemoryTransport.createLinkedPair();
const server = serverFor(base, authorization, "teacher");
const direct = new Client({ name: "dilms-errors", version: "1.0" });
await server.connect(service);
await direct.connect(peer);
try {
  for (const [name, args, expected] of [
    ["get_workspace", {}, "drafts"],
    ["get_lesson_notes", { lesson_id: 1 }, "drafts lessons:read notes:read"],
  ]) {
    const result = await direct.callTool({ name, arguments: args });
    assertToolChallenge(result, expected, "invalid_token");
  }
} finally {
  await direct.close();
  await server.close();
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
    if (role === "teacher") {
      const denied = await local.callTool({
        name: "get_profile_notes",
        arguments: { lesson_id: 1 },
      });
      const teacherMetadata = new URL(resourceMetadataUrl);
      teacherMetadata.hostname = "teacher.localhost";
      assertToolChallenge(
        denied,
        "drafts lessons:read profile_notes:read",
        "insufficient_scope",
        teacherMetadata,
      );
    }
  } finally {
    await local.close();
  }
}
console.log(
  "MCP OAuth, permissions, SDK, retries, revocation and both desktop profiles verified.",
);
