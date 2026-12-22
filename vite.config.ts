import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// index.html carries the production Content-Security-Policy. The dev server needs
// an inline script (React refresh) and a websocket (hot reload), which that policy
// forbids, so the policy is widened for `vite dev` only. `vite build` and
// `vite preview` serve index.html unchanged.
function devCsp(): Plugin {
  return {
    name: 'radar-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html
        .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
        .replace('connect-src https://api.github.com', "connect-src 'self' ws: https://api.github.com");
    },
  };
}

export default defineConfig({
  base: '/dt-radar-app/',
  plugins: [react(), devCsp()],
  build: { sourcemap: false, target: 'es2022' },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
