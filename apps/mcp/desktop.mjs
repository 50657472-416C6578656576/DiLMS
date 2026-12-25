// Only the development studio is addressable by this local STDIO entry point.
import { readFile } from "node:fs/promises";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { serverFor } from "./protocol.mjs";

const role = process.argv[2];
if (!["admin", "teacher"].includes(role) || process.env.MCP_PUBLIC_ORIGIN)
  throw new Error("Specify a local profile: teacher or admin.");
const keyFile = new URL(
  "../../.local/playground/mcp-" + role + ".key",
  import.meta.url,
);
const token = (await readFile(keyFile, "utf8")).trim();
if (!/^dilms_[A-Za-z0-9_-]{48}$/.test(token))
  throw new Error("Invalid local key file.");
const server = serverFor(
  "http://" + role + ".localhost:5180",
  "Bearer " + token,
  role,
);
await server.connect(new StdioServerTransport());
