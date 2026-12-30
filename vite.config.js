import { defineConfig } from 'vite';

// Discover worker-only dependencies up front. Otherwise the first opt-in
// prediction can trigger Vite's dependency optimizer and reload the page.
// Parts of the app that load on demand are named in the page, where nothing fetches them (a template is
// inert). The service worker stores a page together with every script it names, so they work offline too.
const onDemand = {
  name: 'name-on-demand-chunks',
  transformIndexHtml: { order: 'post', handler: (html, { bundle = {} }) => [{ tag: 'template', attrs: { id: 'on-demand' }, injectTo: 'body',
    children: Object.values(bundle).filter(chunk => chunk.isDynamicEntry).map(chunk => ({ tag: 'script', attrs: { type: 'module', src: './' + chunk.fileName } })) }] },
};

export default defineConfig({
  plugins: [onDemand],
  // Private fields and methods stay as written: spelled out for browsers of 2020, which lack other things the app
  // needs, they cost a fifth of every import.
  build: { target: 'es2022' },
  optimizeDeps: { include: ['onnxruntime-web/wasm', '@indiefoundry/maia2-onnx'] },
});
