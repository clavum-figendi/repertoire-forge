// Static help stays available offline. Only the topic text is searched.
const topics = [
  ['Play your first review', `<ol>
    <li>Try the sample games on Home or import your games by username. For PGN files, use Games.</li>
    <li>Check <b>Your username</b> below. Match the name in the PGN so Forge knows which moves are yours.</li>
    <li>Choose <b>Analyse</b> if analysis hasn’t started. Open Leaks to see the first costly move in each line.</li>
    <li>Open <b>Train → Review</b>, play your move and grade how easily you remembered it.</li>
  </ol>`],
  ['Maia-3 and Maia-2 · predict human moves', `<p>In <b>Repertoire → Look deeper</b>, pick a Maia rating and select <b>Maia (human moves)</b>. Approve the first download for each model. You can change the rating and run again on the same position.</p>
    <p><b>2100–2800</b> uses Maia-3 with the selected Elo for both players and up to seven earlier positions. Try 2300 and 2500 to compare. These are Lichess-based estimates. A high rating does not certify grandmaster strength or a FIDE equivalent.</p>
    <p><b>2000+</b> is one pooled Maia-2 group that includes stronger players. Lower groups are also Maia-2. A change across models can reflect the model as well as the rating.</p>
    <p>If …c5 shows 38%, Maia expects roughly 38 in 100 players to choose it. That percentage says nothing about who wins. Only the five most likely moves are shown.</p>`],
  ['Stockfish scores and opening database', `<p>Use <b>Stockfish</b> to compare up to three lines. +1.00 favours the side to move by about a pawn. −0.50 favours the other side by half a pawn. #3 means mate in three. Depth is measured in half-moves. Higher depth takes longer.</p>
    <p>Opening database bars show <b>White wins / draws / Black wins</b>. The played percentage measures how often the move appeared. Small samples can be misleading.</p>
    <p>The analysis asks the opening reference only about moves Stockfish rejects. If the explorer is offline, choose <b>Opening reference → None (engine only)</b> or import your own PGN book: your moves count as sound when they are in it. Online references receive the positions that are looked up.</p>
    <p>Lichess opens its database of players rated 2200+ to signed-in users only. <b>Sign in with Lichess</b> below, then choose it as your opening reference. Masters needs no login.</p>`],
  ['Why did my line stop? How do I add moves?', `<p>Analysis stops after the first mistake and its refutation. With a threshold of 25 centipawns, a loss above 0.25 pawns counts as a mistake. Positions reached in a different order share the same card.</p>
    <p>In <b>All lines</b>, play a move on the board to add it. Once an analysis finds it sound, it is the move you train there. Use the trash button beside an added move to remove it. <b>Consolidated tree</b> is read-only and keeps one choice for you and sound replies you met. Use Export to share just the current branch as PGN.</p>`],
  ['No cards, wrong colour or missing games', `<p>Check your username and training colour below. Analyse again after changing either. In Games, clear filters to see all imports. Sync skips duplicate games.</p>
    <p>If nothing is due, check the review focus, daily new-position limit and dismissed mistakes. <b>Practise ahead</b> leaves the schedule unchanged. Home → All insights shows upcoming reviews, difficult positions and results by opening.</p>`],
  ['Leaks, grading and line drills', `<p>A fix replaces your mistake. A punishment is your reply to an opponent’s mistake. Open a leak to practise it, or dismiss it to remove it from recall. Use Show dismissed to bring it back.</p>
    <p>Grade <b>Again</b> for a miss, <b>Hard</b> for difficult recall, <b>Good</b> for normal recall and <b>Easy</b> for instant recall. Each button previews the next interval. Play lines samples replies according to how often you met them.</p>`],
  ['Large archives and paused analysis', `<p>Start with a smaller batch in <b>Games → Filters and large archives</b>. Skip the first moves saves time but misses errors in those moves. Each run checks up to 50,000 new positions. Select Continue on Home to reuse earlier evaluations.</p>`],
  ['Backups, exports and privacy', `<p>Before clearing site data or switching devices, download a JSON backup in Settings. Restore replaces the current workspace, including review progress. PGN, Anki and CSV exports serve other apps and cannot restore a workspace.</p>
    <p>Signing in with Lichess is optional and happens on lichess.org. The app receives a token without any permissions, never your password. No backup contains the token, and <b>Sign out</b> revokes it.</p>`],
  ['Cloud processing', `<p>Processing runs on your device by default. Optional Cloudflare processing sends your public Lichess username and settings to the backend. It uses node-limited Stockfish without opening theory skips. Quotas apply. Resume in the same tab, restore the downloaded JSON and delete the job when finished. Chess.com imports run locally.</p>`],
  ['Keyboard shortcuts', `<p><kbd>?</kbd> opens Help. <kbd>/</kbd> searches imported games on Games.</p>
    <p><b>Repertoire</b> · ← and → step through a line, Home and End jump to the ends, F flips the board.</p>
    <p><b>Review</b> · H gives a hint, Space reveals the answer, 1–4 grade it and U undoes the last grade.</p>`],
];

export function helpMarkup() {
  return `<details class="help"><summary>Help &amp; getting started</summary>
    <input type="search" id="help-search" aria-label="Search help" placeholder="Search help · Maia, PGN, grading…">
    <p id="help-status" aria-live="polite"></p>
    <div class="help-topics">${topics.map(([title, body], i) =>
      `<details ${i === 0 ? 'open' : ''}><summary>${title}</summary>${body}</details>`).join('')}</div>
  </details>`;
}

/** Show the topics that contain every word typed; `input` is the search field. */
export function searchHelp(input) {
  const terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let count = 0;
  document.querySelectorAll('.help-topics details').forEach((section, i) => {
    const text = section.textContent.toLowerCase();
    section.hidden = !terms.every(term => text.includes(term));
    section.open = !section.hidden && (terms.length > 0 || i === 0);
    if (!section.hidden) count++;
  });
  document.querySelector('#help-status').textContent = !terms.length ? ''
    : count ? `${count} matching topic${count === 1 ? '' : 's'}` : 'No matches. Try “import”, “Maia” or “review”.';
}
