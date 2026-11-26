import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function attachProxyErrorHandler(proxy) {
  proxy.on('error', (err, _req, res) => {
    if (!res || res.headersSent) return;
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: false,
      error: `Backend API is unreachable on http://localhost:8080 (${err.code || err.message}).`,
    }));
  });
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        configure: attachProxyErrorHandler,
      },
      '/health': {
        target: 'http://localhost:8080',
        changeOrigin: true,
        configure: attachProxyErrorHandler,
      },
    },
  },
});
