# Changelog

## 0.3.0

### Added
- **Insights page** (`#/insights`, from Home): 12-week review calendar, reviews due over the next 14 days, first mistakes by move number (yours and opponents'), hardest positions, results for every opening. New calculations in `src/insights.js`: `dueForecast`, `slipsByMove`, `hardestCards`. Chart series colours are separate tokens (`--chart-1`, `--chart-2`), checked for colour-blind separation in light and dark.
- **Whole-tree outline** in the Consolidated view: the tree as move text with indented variations; every move jumps the board.
- **Branch export**: opened from a position in the explorer, the export can be limited to lines through it (`prefix` option of `repertoirePgn`).
- **Drill the consolidated tree**: Play lines offers "With mistakes" or "Correct lines only"; replies are weighted by how often they were met.
- **Practise ahead**: a round over positions that are not due, soonest first; grades do not change the schedule or the review log.
- **Drop files anywhere**: PGNs are added, a `.json` backup is restored.
- `?` opens the help; the welcome screen shows a worked example and names the export step.

### Fixed
- Searching leaks repainted the whole page on every keystroke; only the result list is repainted now.
- Result bars are built from the segments that exist (a 0% segment used to shift the bar).

## 0.2.0

### Added
- **Consolidated tree** (`src/consolidate.js`): the repertoire reduced to correct moves only. One move of yours per position (hand-added move, else repertoire card: your sound move or the engine's fix), every sound opponent reply, no mistake + refutation endings, every branch ending on your move. Browsable in Repertoire (All lines / Consolidated) and exportable as PGN.
- **Export dialog**: PGN content (consolidated or analysed lines), colour, layout (one game with variations or one game per line), minimum reply frequency, optional comment on each fix, live statistics and preview, download and copy. Anki and CSV moved here.
- PGN output now has full headers, escaped tag values, move text wrapped at 80 columns and conventional Black move numbers (`linesToPgn` in `src/core.js`).
- Home: review activity, recall and card maturity for the last 14 days; results by opening and colour with the number of games in which you slipped first; a backup reminder.
- Train: focus (fixes, punishments, one colour), hint, undo of the last grade, Space to reveal, session accuracy, "Open in Repertoire" from an answer.
- Repertoire: remove a move you added (`removeMove`), Home/End keys, F to flip.
- Games: search, paging, opening names, and a jump from a game to its slip in the explorer.
- Section addresses (`#/leaks`), so Back, Forward and reload work; page titles per section.
- Board colours (slate, wood, green).
- A prompt to analyse again after settings or lines change.

### Fixed
- Repaints after an asynchronous save could wipe text typed in the meantime (the cause of the intermittently failing username-import browser test). The interface now paints first and saves afterwards.
- A background import or analysis finishing no longer closes an open dialog or discards a half-typed field; the repaint waits until the dialog closes.
- "Flip board" switched the repertoire colour instead of turning the board.
- Hand-added moves inherited a game's verdicts (`mistakePly`, `gameId`, result…) and could be shown as mistakes; adding one move created a duplicate line for every game through the position. A misclick on the board could not be undone.
- Playing an existing move on the explorer board added it again instead of following it.
- Anki note identity depended on export order, so re-importing a deck duplicated notes; it now depends on the position only.
- PGN export wrote the whole game on one line (some importers reject lines over 255 characters).
- "Today" for the new-card allowance and the streak turned over at UTC midnight rather than the user's.
- `nextDue` spread every card into `Math.min` (stack overflow on very large sets) and counted dismissed cards.
- Restoring a backup dropped the card id and grade of each review-log entry.
- Home re-derived pending positions by replaying every new game with move generation on each repaint; the games list was quadratic in the number of lines. Both are now read off the graph and cached.
- Copy FEN failed without the asynchronous clipboard (insecure contexts, older WebViews).
- Grade keys fired together with Ctrl/Cmd/Alt shortcuts; closing Settings with Cancel kept unsaved edits in the form; dismissed leaks still counted in the navigation badge and Home preview.
- Notices no longer shift the page and dismiss themselves after eight seconds (errors stay).
