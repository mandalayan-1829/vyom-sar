import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

// CesiumJS needs its static runtime assets (workers, widgets, assets) served from /cesium.
const cesiumSource = 'node_modules/cesium/Build/Cesium';
const cesiumTargets = ['Workers', 'ThirdParty', 'Assets', 'Widgets'].map((dir) => ({
  src: `${cesiumSource}/${dir}`,
  dest: 'cesium',
}));

export default defineConfig({
  plugins: [react(), tailwindcss(), viteStaticCopy({ targets: cesiumTargets })],
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    // CesiumJS is a large library; it is split into its own lazy chunk.
    chunkSizeWarningLimit: 4500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/cesium') || id.includes('node_modules/resium') || id.includes('node_modules/@cesium')) {
            return 'cesium';
          }
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
            return 'charts';
          }
          return undefined;
        },
      },
    },
  },
});
