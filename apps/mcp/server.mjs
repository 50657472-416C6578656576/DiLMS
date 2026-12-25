import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { serverFor, challenge, execute } from "./protocol.mjs";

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
export const gateway = createServer(
  { requestTimeout: 15000, headersTimeout: 10000 },
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.url === "/health" && req.method === "GET")
      return res.writeHead(200).end('{"ok": true}');
    if (req.url !== "/mcp" && req.url !== "/mcp/")
      return res.writeHead(404).end();
    const base = origins.find((url) => new URL(url).host === req.headers.host);
    if (
      !base ||
      (req.headers.origin &&
        ![base, "https://chatgpt.com"].includes(req.headers.origin))
    )
      return res.writeHead(403).end();
    const auth = req.headers.authorization ?? "";
    const hasBearer = /^Bearer dilms_[A-Za-z0-9_-]{48}$/.test(auth);
    // Let OAuth discovery probes find the resource before a tool is called.
    // Anonymous POST initialize and tools/list remain available to MCP clients.
    if ((req.method === "GET" || req.method === "HEAD") && !hasBearer)
      return res.writeHead(401, { "WWW-Authenticate": challenge(base) }).end();
    if (req.method !== "POST")
      return res.writeHead(405, { Allow: "POST" }).end();
    if (
      req.headers["content-type"]?.split(";")[0].trim() !== "application/json"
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
    let role;
    if (body.method === "tools/call") {
      const scopes = requiredScopes(body.params?.name, body.params?.arguments);
      if (!hasBearer)
        return res
          .writeHead(401, { "WWW-Authenticate": challenge(base, scopes) })
          .end();
      // Surface authorization failures at the HTTP layer so the host can reconnect.
      let workspace;
      try {
        workspace = await execute(base, auth, "get_workspace", {});
      } catch {
        return res.writeHead(503).end();
      }
      if (workspace.status === 401)
        return res
          .writeHead(401, {
            "WWW-Authenticate": challenge(base, scopes, "invalid_token"),
          })
          .end();
      if (workspace.status !== 200) return res.writeHead(403).end();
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
      ) {
        return res
          .writeHead(403, {
            "WWW-Authenticate": challenge(base, scopes, "insufficient_scope"),
          })
          .end();
      }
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
