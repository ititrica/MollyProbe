import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { seoDevPlugin } from './scripts/seo-vite';
export default defineConfig(({mode}) => ({
  plugins: [react(), tailwindcss(), seoDevPlugin({...loadEnv(mode, process.cwd(), ''), ...process.env})],
  build: { outDir: 'dist/client' },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq, request) => {
            // Wrangler normalizes Host; preserve only an allowlisted local frontend
            // host and overwrite any client-supplied value of this development header.
            proxyReq.removeHeader('x-mollyprobe-dev-host');
            const host = request.headers.host || '';
            if (/^(?:(?:probe|admin|rank)\.localhost|localhost|127\.0\.0\.1):(?:5173|8787)$/.test(host)) proxyReq.setHeader('x-mollyprobe-dev-host', host);
          });
        },
      },
    },
  },
}));
