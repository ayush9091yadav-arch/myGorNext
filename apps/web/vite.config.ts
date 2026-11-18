import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API listens on PORT (default 3000) and serves everything under /v1.
const apiTarget = process.env['API_PROXY_TARGET'] ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/v1': { target: apiTarget, changeOrigin: false } } },
});
