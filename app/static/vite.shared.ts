// One Vite setup for every Custom UI frontend in static/*: kit by alias, React deduped to app/node_modules,
// relative asset paths (Forge serves resources from a sub-path), build into static/<name>/dist.
import { defineConfig, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..');
const kitSrc = path.resolve(appRoot, '../kit/src');

export function customUi(name: string, port: number): UserConfig {
  const root = path.resolve(here, name);
  return defineConfig({
    root,
    base: './',
    plugins: [react()],
    resolve: {
      alias: {
        '@kit': kitSrc,
        '@contract': path.resolve(appRoot, 'src/api/contract.ts'),
        '@engine-types': path.resolve(appRoot, 'src/engine/types.ts'),
        // The kit sits outside app/: make its `react` imports resolve to the app's single copy.
        react: path.resolve(appRoot, 'node_modules/react'),
        'react-dom': path.resolve(appRoot, 'node_modules/react-dom'),
      },
      dedupe: ['react', 'react-dom'],
    },
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      fs: { allow: [appRoot, path.resolve(appRoot, '../kit')] },
    },
    build: {
      outDir: path.resolve(root, 'dist'),
      emptyOutDir: true,
      sourcemap: false,
      assetsInlineLimit: 0,
    },
  });
}
