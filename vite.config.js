import { defineConfig } from 'vite';

// Discover worker-only dependencies up front. Otherwise the first opt-in
// prediction can trigger Vite's dependency optimizer and reload the page.
export default defineConfig({
  optimizeDeps: { include: ['onnxruntime-web/wasm', '@indiefoundry/maia2-onnx'] },
});
