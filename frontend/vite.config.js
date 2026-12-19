import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const DEV_API_PROXY_TARGET = 'https://voice-guard-jade.vercel.app';

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: {
    port: 5173,
    open: true,
    ...(command === 'serve'
      ? {
          proxy: {
            '/api': {
              target: DEV_API_PROXY_TARGET,
              changeOrigin: true,
              secure: true,
            },
          },
        }
      : {}),
  },
}));
