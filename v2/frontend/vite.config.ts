import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const proxy = {
  '/oauth': process.env.V2_API_ORIGIN ?? 'http://127.0.0.1:8011',
  '/api/v2': process.env.V2_API_ORIGIN ?? 'http://127.0.0.1:8011',
  '/ws/v2': { target: process.env.V2_API_ORIGIN ?? 'http://127.0.0.1:8011', ws: true },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5174, strictPort: true, proxy },
  preview: { port: 4174, strictPort: true, proxy },
  test: { include: ['src/**/*.test.{ts,tsx}'], environment: 'jsdom', restoreMocks: true },
});
