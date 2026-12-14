// Use the pinned runtime-independent helpers to avoid bundling a second 25 MB ONNX runtime.
import { buildHistoryTokens, resolveHistory, getMoveToIndex, mirrorMove, softmax } from '../node_modules/maia3-js/dist/web/index.js';
import maia3Url from '../node_modules/maia3-js/models/maia3_5m.onnx?url';
import { modelFor, models } from './maia-ratings.js';
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import { createMaia } from '@indiefoundry/maia2-onnx';

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href };
// Resolve the public Maia-2 file relative to either src/ (dev) or assets/ (build).
const maia2Url = new URL('../models/maia2/maia_rapid.onnx', self.location.href);
let loaded;

async function loadModel(version) {
  const response = await fetch(version === 3 ? maia3Url : maia2Url);
  if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status})`);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== models[version].bytes) throw new Error('Maia model size mismatch; file is missing or incomplete');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if (hash !== models[version].hash) throw new Error('Maia model integrity check failed');
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  if (version === 3) return { version, session, predict: (fen, elo, history) => predict3(session, fen, elo, history) };
  // CSSLab's original export names the policy head logits_maia; the npm
  // adapter's re-export calls it logits_move. Encoding/vocabulary are identical.
  const model = createMaia({
    Tensor: ort.Tensor,
    session: { async run(feeds) {
      const result = await session.run(feeds);
      return { logits_move: result.logits_maia, logits_value: result.logits_value };
    } },
  });
  return { version, session, async predict(fen, elo) {
    const prediction = await model.predict(fen, elo, elo);
    return prediction.moves.map(({ uci, p }) => ({ uci, probability: p }));
  } };
}

// Only the move policy is needed. Skip the extra candidate evaluation batch.
async function predict3(session, fen, rating, priorFens) {
  const boards = resolveHistory({ fen, priorFens }), board = boards.at(-1);
  const elo = new ort.Tensor('int64', BigInt64Array.of(BigInt(rating)), [1]);
  const result = await session.run({
    tokens: new ort.Tensor('float32', buildHistoryTokens(boards), [1, 64, 96]),
    self_elo: elo, oppo_elo: elo,
  }, ['logits_move']);
  const indices = getMoveToIndex();
  const moves = board.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || ''));
  const probabilities = softmax(moves.map(uci => {
    const index = indices.get(board.turn() === 'b' ? mirrorMove(uci) : uci);
    if (index === undefined) throw new Error('Unknown Maia-3 move ' + uci);
    return result.logits_move.data[index];
  }));
  return moves.map((uci, i) => ({ uci, probability: probabilities[i] }))
    .sort((a, b) => b.probability - a.probability);
}

// Serialize inference; avoid overlapping session.run and extra memory spikes.
let queue = Promise.resolve();
self.onmessage = ({ data: { id, fen, rating = 2000, priorFens = [] } }) => {
  queue = queue.then(async () => {
    try {
      const version = modelFor(rating);
      if (loaded?.version !== version) {
        await loaded?.session.release();
        loaded = undefined;
        loaded = await loadModel(version);
      }
      const moves = await loaded.predict(fen, rating, priorFens);
      if (Math.abs(moves.reduce((sum, m) => sum + m.probability, 0) - 1) > 1e-5 || moves.some(({ probability }) => !Number.isFinite(probability) || probability < 0 || probability > 1)) {
        throw new Error('Maia returned invalid probabilities');
      }
      self.postMessage({ id, moves });
    } catch (error) {
      self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
  });
};
