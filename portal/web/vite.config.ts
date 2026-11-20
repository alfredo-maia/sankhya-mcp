import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import styleX from 'vite-plugin-stylex';

// API do portal (NestJS) em 3300; dev server faz proxy de /api -> API.
const API_TARGET = process.env.VITE_API_TARGET || 'http://127.0.0.1:3300';

export default defineConfig({
  plugins: [react(), styleX()],
  server: {
    port: Number(process.env.VITE_PORT || 5173),
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
    },
  },
});
