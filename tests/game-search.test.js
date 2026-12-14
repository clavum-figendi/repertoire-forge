import test from 'node:test';
import assert from 'node:assert/strict';
import { filterGames, indexGames } from '../src/game-search.js';
import { openingStats } from '../src/insights.js';

test('Games and Insights only count slips on the played line', () => {
  const main = { game: 0, white: 'Me', black: 'Guest', result: '1-0', opening: 'English', variation: 'Anglo-Indian' };
  const graph = { lines: [main, { ...main, mistakeBy: 'you' }, { game: 1, white: 'B', black: 'me', result: '1-0', mistakeBy: 'opponent' }] };
  const { list } = indexGames(graph, graph, 'ME');
  assert.equal(list.length, 2);
  assert.equal(filterGames(list, 'indian guest', 'w', 'win', '')[0].g, main);
  assert.equal(filterGames(list, '', 'b', 'loss', 'opponent').length, 1);
  assert.equal(filterGames(list, '', '', '', 'you').length, 0);
  assert.equal(openingStats(graph.lines, graph.lines, 'me').find(o => o.side === 'w').slips, 0);
});

test('missing results and unknown players do not imply a win or loss', () => {
  const graph = { lines: [{ game: 0, white: 'Me' }, { game: 1, white: '', black: '', result: '1-0' }] };
  for (const username of ['Me', '']) {
    const { list } = indexGames(graph, graph, username);
    assert.ok(list.every(row => !row.outcome));
  }
});
