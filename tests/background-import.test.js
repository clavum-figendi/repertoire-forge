import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchArchive } from '../src/archive.js';
import { appendArchiveBatch } from '../src/archive-workspace.js';
import { importPgn } from '../src/core.js';
const emptyGraph = () => importPgn('');

// A finished, standard, rapid Lichess record with a trustworthy 8-char id and SAN moves.
function record(i) {
  const id = ('game' + String(i).padStart(4, '0')).slice(0, 8);
  return {
    id, variant: 'standard', status: 'resign', speed: 'rapid', winner: 'white',
    createdAt: 1700000000000 + i * 1000,
    players: { white: { user: { name: 'Alice' } }, black: { user: { name: 'Bob' } } },
    moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+',
    opening: { name: 'Italian Game', eco: 'C50' },
  };
}
const ndjsonLine = i => JSON.stringify(record(i)) + '\n';
const delay = ms => new Promise(r => setTimeout(r, ms));
const encoder = new TextEncoder();

// Mock fetch with a genuinely progressive NDJSON body: chunks arrive over time.
function mockStream(lines, { chunkSize = 5, gapMs = 15 } = {}) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({
    async start(controller) {
      for (let i = 0; i < lines.length; i += chunkSize) {
        controller.enqueue(encoder.encode(lines.slice(i, i + chunkSize).join('')));
        await delay(gapMs);
      }
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
  return () => { globalThis.fetch = original; };
}

test('all-history import delivers growing batches that publish incrementally', async () => {
  const total = 60;
  const restore = mockStream(Array.from({ length: total }, (_, i) => ndjsonLine(i)));
  const graph = emptyGraph();
  const published = [];
  try {
    const result = await fetchArchive('lichess', 'Alice', {
      maxGames: Infinity,
      onProgress: () => {},
      onBatch: async text => {
        const r = appendArchiveBatch(graph, text, { maxStoredPlies: 80 });
        assert.equal(r.stopped, false);
        published.push(graph.games);
        await delay(0); // yield to the event loop, as the background importer does
      },
    });
    assert.equal(result.matched, total);
    // More than one batch was published, and the visible count grew monotonically.
    assert.ok(published.length >= 2, `expected multiple batches, got ${published.length}`);
    for (let i = 1; i < published.length; i++) assert.ok(published[i] >= published[i - 1]);
    assert.equal(published.at(-1), total);
    assert.equal(graph.games, total);
    // The first batch was inspectable before the whole history arrived.
    assert.ok(published[0] > 0 && published[0] < total);
  } finally { restore(); }
});

test('cancelling a background import retains the prefix already published', async () => {
  const total = 60;
  const restore = mockStream(Array.from({ length: total }, (_, i) => ndjsonLine(i)), { chunkSize: 5, gapMs: 20 });
  const graph = emptyGraph();
  const controller = new AbortController();
  const published = [];
  try {
    await assert.rejects(fetchArchive('lichess', 'Alice', {
      maxGames: Infinity, signal: controller.signal,
      onProgress: () => {},
      onBatch: async text => {
        appendArchiveBatch(graph, text, { maxStoredPlies: 80 });
        published.push(graph.games);
        if (published.length === 1) controller.abort(); // cancel after the first visible batch
        await delay(0);
      },
    }), error => error.name === 'AbortError');
    assert.ok(graph.games > 0 && graph.games < total, `kept prefix ${graph.games}`);
    assert.equal(graph.games, published[0]);
  } finally { restore(); }
});

test('re-importing the same history deduplicates rather than duplicating games', async () => {
  const lines = Array.from({ length: 30 }, (_, i) => ndjsonLine(i));
  const graph = emptyGraph();
  let restore = mockStream(lines);
  try {
    await fetchArchive('lichess', 'Alice', { maxGames: Infinity, onBatch: async t => { appendArchiveBatch(graph, t, { maxStoredPlies: 80 }); } });
  } finally { restore(); }
  assert.equal(graph.games, 30);
  restore = mockStream(lines);
  try {
    await fetchArchive('lichess', 'Alice', { maxGames: Infinity, onBatch: async t => { appendArchiveBatch(graph, t, { maxStoredPlies: 80 }); } });
  } finally { restore(); }
  assert.equal(graph.games, 30, 'sync must not duplicate existing games');
});
