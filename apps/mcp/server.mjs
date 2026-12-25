import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  isJSONRPCRequest,
} from "@modelcontextprotocol/sdk/types.js";
import { authFailure, serverFor, challenge, execute } from "./protocol.mjs";
import { requiredScopes } from "./tools.mjs";

const configured = process.env.MCP_PUBLIC_ORIGIN;
const origins = configured
  ? [new URL(configured).origin]
  : [
      "teacher.localhost",
      "admin.localhost",
      "student.localhost",
      "localhost",
      "127.0.0.1",
    ].map((host) => "http://" + host + ":5180");
if (configured && !origins[0].startsWith("https://"))
  throw Error("HTTPS required");

// Compare the entire header to known spellings. Parsing user-supplied URLs
// and comparing only .origin would also accept credentials, paths and queries.
function matches(value, expected, hostOnly = false) {
  const url = new URL(expected);
  const canonical = hostOnly ? url.host : url.origin;
  const supplied = value?.toLowerCase();
  return (
    supplied === canonical ||
    (url.protocol === "https:" && !url.port && supplied === canonical + ":443")
  );
}

const rpcMethods = new Set([
  "initialize",
  "notifications/initialized",
  "notifications/cancelled",
  "ping",
  "tools/list",
  "tools/call",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
]);

// These optional client hints select the error envelope only. They never
// confer permissions, select an account or bypass a token check.
function wantsToolError(req, body) {
  const meta = body.params?._meta ?? {};
  return (
    Object.keys(meta).some((key) => key.startsWith("openai/")) ||
    /\bChatGPT\b/i.test(req.headers["user-agent"] ?? "")
  );
}

function deny(req, res, body, base, scopes, error) {
  const status = error === "insufficient_scope" ? 403 : 401;
  const headers = { "WWW-Authenticate": challenge(base, scopes, error) };
  if (!isJSONRPCRequest(body) || !CallToolRequestSchema.safeParse(body).success)
    return res.writeHead(status, headers).end();
  // Mixed auth permits anonymous discovery. ChatGPT needs a tool result to
  // prompt for linking, while HTTP OAuth clients need the 401/403 challenge.
  const result = authFailure(base, scopes, error ?? "invalid_token");
  const mixed = wantsToolError(req, body);
  if (mixed)
    headers["WWW-Authenticate"] = result._meta["mcp/www_authenticate"][0];
  return res
    .writeHead(mixed ? 200 : status, {
      ...headers,
      "Content-Type": "application/json",
    })
    .end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
}

export const gateway = createServer(
  { requestTimeout: 15000, headersTimeout: 10000 },
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.url === "/health" && req.method === "GET")
      return res.writeHead(200).end('{"ok": true}');
    if (req.url !== "/mcp" && req.url !== "/mcp/")
      return res.writeHead(404).end();
    // Neither arbitrary method names, request IDs, URLs nor tool material may
    // enter logs. Retain the challenge status for tool-level errors over 200.
    let method = "none";
    let denied;
    res.once("finish", () => {
      const verb = ["GET", "HEAD", "POST", "DELETE", "OPTIONS"].includes(
        req.method,
      )
        ? req.method
        : "other";
      console.info(
        `mcp http=${verb} method=${method} status=${res.statusCode}` +
          (denied ? ` challenge=${denied}` : ""),
      );
    });
    const base = origins.find((url) => matches(req.headers.host, url, true));
    if (
      !base ||
      (req.headers.origin !== undefined &&
        ![base, "https://chatgpt.com"].some((url) =>
          matches(req.headers.origin, url),
        ))
    )
      return res.writeHead(403).end();
    const auth = (req.headers.authorization ?? "").replace(
      /^Bearer +/i,
      "Bearer ",
    );
    const hasBearer = /^Bearer dilms_[A-Za-z0-9_-]{48}$/.test(auth);
    // Let OAuth discovery probes find the resource before a tool is called.
    // Anonymous POST initialize and tools/list remain available to MCP clients.
    if ((req.method === "GET" || req.method === "HEAD") && !hasBearer)
      return res.writeHead(401, { "WWW-Authenticate": challenge(base) }).end();
    if (req.method !== "POST")
      return res.writeHead(405, { Allow: "POST" }).end();
    if (
      req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
      "application/json"
    )
      return res.writeHead(415).end();
    let body;
    try {
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 300000) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      return res.writeHead(400).end();
    }
    if (!body || Array.isArray(body) || typeof body !== "object")
      return res.writeHead(400).end();
    method = rpcMethods.has(body.method) ? body.method : "other";
    let role;
    if (method === "tools/call" || (method === "tools/list" && auth)) {
      const scopes =
        method === "tools/call"
          ? requiredScopes(body.params?.name, body.params?.arguments)
          : ["drafts"];
      function reject(error) {
        denied = error ?? "missing_token";
        return deny(req, res, body, base, scopes, error);
      }
      if (!hasBearer) return reject(auth ? "invalid_token" : undefined);
      let workspace;
      try {
        workspace = await execute(base, auth, "get_workspace", {});
      } catch {
        return res.writeHead(503).end();
      }
      if (workspace.status === 401) return reject("invalid_token");
      if (
        workspace.status !== 200 ||
        !["teacher", "admin"].includes(workspace.data?.role)
      )
        return res.writeHead(403).end();
      role = workspace.data.role;
      const required = {
        "lessons:read": "read_lessons",
        "answers:read": "read_answers",
        "notes:read": "read_notes",
        "profile_notes:read": "read_profile_notes",
      };
      if (
        role === "teacher" &&
        scopes.some((s) => required[s] && !workspace.data[required[s]])
      )
        return reject("insufficient_scope");
    }
    const server = serverFor(base, auth, role);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  },
);
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  gateway.listen(8011, configured ? "0.0.0.0" : "127.0.0.1");
