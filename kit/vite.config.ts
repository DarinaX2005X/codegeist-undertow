import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  publicDir: 'public',
  server: { port: 5291, strictPort: true, host: '127.0.0.1' },
});
