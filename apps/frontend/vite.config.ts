import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const port = mode === "playground" ? 8010 : 8000;
  return {
    server: {
      proxy: {
        "/api": `http://127.0.0.1:${port}`,
        "/ws": { target: `ws://127.0.0.1:${port}`, ws: true },
      },
    },
  };
});
