import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const local = mode === "playground";
  const port = local ? 8010 : 8000;
  // Preserve the browser origin: a token for one local hostname cannot be used on another.
  const backend = { target: `http://127.0.0.1:${port}`, changeOrigin: false };
  return {
    server: {
      proxy: {
        ...(local
          ? {
              "/mcp": { target: "http://127.0.0.1:8011", changeOrigin: false },
              "/oauth/": { ...backend },
              "/.well-known/": { ...backend },
            }
          : {}),
        "/api": backend,
        "/ws": { target: `ws://127.0.0.1:${port}`, ws: true },
      },
    },
  };
});
