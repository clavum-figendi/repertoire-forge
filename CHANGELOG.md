# Changelog

## 0.5.0

- Pick 2100–2800 Elo in Look deeper to run Maia-3 on the current line. The existing Maia-2 groups remain available. Each model asks before its first load in a session.
- Search Help from the ? button for examples, keyboard shortcuts and troubleshooting. Settings now fits narrow screens.

- Search Games with **/** and combine player, ECO, opening and variation terms with side, result and first mistake filters. Loading more keeps the existing rows in place.
- Reviews no longer scan every cached position when saving. Deeper Stockfish evaluations now persist even when the number of positions stays the same.
- Opening statistics ignore mistakes in hypothetical PGN variations. Missing results no longer appear as wins or losses.
- Restoring a workspace clears previous search filters and practice progress for the current session.
- **Chess rules built for bulk work** (`src/position.js`) replace chess.js in the app and the cloud worker. With 2,500 games on a desktop: importing takes 1 s instead of 33 s, analysing again from the cache 0.5 s instead of 4 s, replaying a backup 1.6 s instead of 16 s, and the games take 40% less memory. Results are the same to the letter; chess.js stays as the reference the tests play against. A Chess.com archive is read 13 times faster.
- **Games are stored without their positions.** The positions of an archive follow from its games but made up 95% of a workspace: 63 of 66 MB with 2,500 games. Now only the games are stored and kept in memory; importing, backing up and browsing games that were not analysed yet build the positions when they need them (`Archive` in `src/archive-workspace.js`), in short turns. In storage a move takes one character, and engine and opening look-ups are read only when something needs them. On a phone-speed processor that workspace opens in 0.3 s instead of 4.1 s, uses 8 MB instead of 92 MB, and a move of your own is added in 0.2 s instead of 6.7 s. Checkpoints during an import write 1 MB instead of 63 MB. Workspaces of earlier versions are read as before and rewritten once after the first start.
- Saves are sealed as soon as they are written, so closing the page right after a grade no longer risks losing it.
- **The page is repainted by difference** (`src/dom.js`). Every tap used to write the whole page anew, dialogs and all 64 squares included, and attach every listener again. Now only what changed is touched: a step through a line redraws two squares. On a phone-speed processor a step shows after 24 ms instead of 59, an answer after 19 instead of 45, Leaks after 0.12 s instead of 0.77 s.
- Stepping through the consolidated tree on a phone no longer scrolls the board out of view: only the outline scrolls.
- Long lists are laid out as they come near the screen; Leaks shows its first screen at once and fills up behind it.
- The first visit downloads a fifth less: the SQLite and zip libraries load with the first Anki export. They are part of the offline copy as before.
- The positions still to analyse are counted in short turns: a large archive that was never analysed no longer holds up the start.
- Dialogs are written when they open. Pressing `?` right after closing one works; Enter in the archive filters no longer reloads the page.
- Analysis keeps the verdict of each position (best move, score, depth) and no longer its variations, which were dropped at the next start anyway.
- **Long jobs no longer wait for timers.** Imports, analysis and backup checks work in short turns, and between two turns stood a timer: 4 ms in an open tab, a full second in a hidden one. They now yield to the browser itself, which still puts taps and painting first. With 2,500 games on a desktop, analysing again from the cache takes 0.45 s instead of 1.6 s, and an import that goes on in a hidden tab 1.1 s instead of 56 s.
- Stockfish loads when the first position needs it, so an analysis that finds everything remembered starts at once. After a question under Look deeper it stays for two minutes: the next answer takes 0.07 s instead of 0.3 s and its scores are those of a freshly loaded engine. Leaving the app gives its memory back.
- An analysis that pauses while it judges a reply to a mistake finishes that game on the next run; the reply used to count as missed.
- The build keeps private class fields as they are written. Spelled out for browsers of 2020, which lack other things the app needs, they took a fifth of the time of imports and analysis and 6 KB.
- **An update no longer downloads Maia again.** Its models and runtime, 35 to 106 MB, sat in the cache that every new version replaces. They now have one of their own, which takes over what is there.
- A loaded Maia model held 170 MB (Maia-3) to 400 MB (Maia-2) until the app was closed. It goes, like Stockfish, after two minutes without a question or when the app is left; the next prediction loads it from the offline copy in under a second on a desktop.
- **Backups hold the games, not their positions**, and games that were not analysed yet only once. With 2,500 games the file shrinks from 72 to 9 MB and is written at once instead of after building every position. The old file was over the app's own limit of 60 MB, so a backup of that size could not be restored; the limit is now 256 MB, for the large files made before. Earlier versions, such as an installed Android app, can restore the new files too; there, games that were not analysed yet show in the explorer once they are.
- An archive in a backup is checked by replaying its games, in short turns.
- The Anki export takes a third of the time (3,700 cards: 0.7 s instead of 1.9 s) and builds a database a quarter smaller: rows go in as one transaction, and the sort field holds the board's text, as Anki writes it, instead of a second copy of its HTML. Decks import and update as before.
- Chess.com months are cut into games as they stream in, no longer put together letter by letter.
- Adding a PGN to an archive changes a copy that shares every position it does not touch (`forkGraph` in `src/core.js`) instead of a full copy.
- A game whose FEN header is shortened, or names an en-passant square no pawn can use, starts from the right position in the explorer.
- A PGN file that opens with a game without moves, followed only by games from set-up positions, gives a graph that includes its start position again.
- **The first analysis no longer waits for Lichess.** Every opening position used to be looked up before Stockfish saw it, one every 1.1 s. Now Stockfish judges first and only moves it rejects are looked up, in the background, while it goes on with the next game. Thirty games take 19 s on a desktop instead of 5 min 24 s (16 look-ups instead of 295), and the first positions can be trained after 7 s, while the last answers come in; games added later join the repertoire just as soon. The same moves are accepted as before; fewer are labelled "Book move", because most never needed the book.
- Look-ups go on at the same pace in a background tab, where a page's own timers ring late, in the end only once a minute.
- If the opening reference cannot be reached, an analysis keeps every game it could finish and the rest wait for Continue; it used to end without a result. A finished repertoire that is redone with other settings stays until the new one is complete. A dropped connection gets a second try, and a rate limit a minute of rest.
- **Sign in with Lichess** (Settings, optional). Since March 2026 Lichess opens its database of players rated 2200+ to signed-in users only; signed in, you can use it as your opening reference again. Your own games download faster, too: Lichess sends 60 a second instead of 25. You sign in on lichess.org, the app asks for no permissions and never sees your password. The token stays on the device, no backup contains it, and signing out hands it back.
- The opening explorer is asked at its current address, `explorer.lichess.org`. Masters works without a login.
- **Android app.** It keeps clear of the status bar and the keyboard on Android 15 and later, where both used to cover it, follows the system's dark theme and has an icon. Back closes an open dialog before it changes the section. A sign-in with Lichess opens the browser and returns to the app. An update shows at the first start: the app no longer keeps the web version's offline copy (8 to 130 MB) in front of the files it carries. On a WebView that is too old it says so instead of loading for ever. It lets the explorer's new address through and serves Maia's runtime (`.mjs`) as a script.
- Games and Insights fit a phone's screen again. Long names of openings made both pages wider than the screen, Insights by more than half.
- Every push to `main` builds the APK and uses it on an emulator (`android/test-app.mjs`); a release publishes that very file.
- Castling counts as theory. The explorer writes it as king takes rook (`e1h1`), which never matched the move in the game.
- An analysis that ends in the background leaves you where you are: the card you are answering, the last grade to undo and the position in the explorer stay. It used to start all of them over.
- A paused analysis keeps the cards of games it has not finished, with their review progress. Games that wait are marked "unfinished" in Games.
- *Opening database* answers from what is remembered, also offline. Verdicts and look-ups are stored once, no longer a second time with every position of the repertoire.
- **Your own book PGN works.** It was read like a database, so a move needed 20 games with results behind it and an ordinary book did nothing. Now it is enough that your move is in the book; opponents' moves still have to stand up to Stockfish. Importing a book makes it the opening reference.
- "Repertoire out of date" is still there after a reload, and also comes up when a book is replaced, an added move is removed, or a setting changes while an analysis runs.
- **Moves you add by hand are told apart from your games.** Adding 2.Bc4 also marked 1.e4 e5 as added, counted them as one more game each, and put a trash button beside them that removed the addition further on. Now only the added move carries the mark and the button, and nothing on the way to it counts as a game, whether in the explorer, the consolidated tree, Leaks or line drills. Once an analysis finds the move sound, it is the one to train there, as the consolidated tree already had it.

## 0.4.0

### Fixed
- **Slow or seemingly dead start.** Every launch replayed every stored move with chess.js before drawing anything: about 18 seconds of blank page for a 2,500-game workspace on a desktop, far longer on a phone. The app's own storage is now checked for shape only (1.1 s for the same workspace); backup files are still replayed in full, in slices with progress. A loading state is in the page itself, so it is never blank.
- **A workspace that failed to load was silently replaced by an empty one** on the next save. The app now stops at a recovery screen (download a copy, retry, or start fresh) and writes nothing.
- **Analysis of larger archives could never finish.** A run threw at 20,000 positions and at 200,000 plies (about 5,000 games), losing the run and failing the same way on retry. The work limit is gone and the position limit is a per-run budget of 50,000 new evaluations: the run pauses, keeps every finished line, and Continue resumes from the cache. The analysis cache kept on load grew from 50,000 to 400,000 positions.
- **Every save rewrote the whole workspace** (60 MB in the test above), on each grade and every 15 seconds during analysis. Storage is now three records; games and caches are rewritten only when they change. Grading went from about 480 ms to about 90 ms on that workspace. Older single-record workspaces are read as before and converted on first save.
- **Service worker.** The page shell was cache-first forever, so a published update only arrived when `sw.js` itself changed, and a new worker could cache a stale page. The shell is now served from cache and revalidated in the background, stored only together with its scripts and styles, and open pages get a "new version is ready" notice. Responses are no longer held back until cached; a version bump copies files from the old cache instead of downloading 8 MB again; start-up no longer re-downloads the engine on every launch.
- Importing a large PGN froze the page (about 17 s for 2,500 games); it now runs in slices with progress and Cancel.
- The training queue sorted every card several times per repaint; it is cached.
- Leak contexts were built by replaying every line; they are read off the graph.
- PGN export read SAN by generating moves and stopped at 200,000 moves; it reads the graph and allows 2,000,000.
- A storage error notice could not be dismissed; failures in handlers were silent.

### Added
- **Skip the first moves** (Settings → Analysis, `skipPlies`): opening moves accepted without an engine check. The nearest earlier option, "Theory look-up ply", was hidden under More analysis options and only applied with an opening reference; it is relabelled.
- Leaks toolbar on one row; large numbers with thousands separators.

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
