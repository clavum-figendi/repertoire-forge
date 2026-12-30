# Sources and third-party notices

## Stockfish
Bundled engine: stockfish npm 17.1.0, single-thread lite NNUE build `stockfish-17.1-lite-single-03e3232`. Upstream https://github.com/nmrugg/stockfish.js/tree/v17.1.0 ; original engine https://stockfishchess.org/ . GPLv3 full license in `public/engine/Copying.txt`, authors in `public/engine/AUTHORS`. Exact npm distribution https://registry.npmjs.org/stockfish/-/stockfish-17.1.0.tgz (npm SHA1 fe49c54a9fc0ed601d5d7e3108ed11c0522a414d). Corresponding engine source/build instructions available at the pinned upstream tag. This application is distributed under GPLv3, see LICENSE. Engine score is a finite-depth estimate, not proof of optimality.

## Opening theory options (live public data, not bundled)
- Lichess Masters explorer: https://explorer.lichess.org/masters ; documentation https://lichess.org/api ; server https://github.com/lichess-org/lila-openingexplorer . Strong over-the-board master game results; frequency and W/D/L are empirical, not objective evaluation. Default source. The analysis asks only about moves that Stockfish rejects. Calls are sequential and spaced at least 1.1s apart, pause for a minute when rate limited, and answers are kept with the workspace. API unavailability is an error, never evidence that a line is out of theory: the games concerned wait.
- Lichess rated explorer: https://explorer.lichess.org/lichess ; configured 2200/2500 rating buckets, blitz/rapid/classical. Broader coverage, online selection bias. Since March 2026 Lichess answers only signed-in users here (HTTP 401). The app signs in with OAuth 2 and PKCE (https://lichess.org/api#tag/OAuth) and requests no scope; without a sign-in it goes by answers it remembers from before.
- User-supplied legal PGN books: only import data you have rights to use. Imported occurrence counts do not establish empirical winning chances unless real result metadata is retained. Where a book has too few results to compare, your own moves count as sound because they are in it; opponents' moves are judged by Stockfish.
- Lichess opening names: https://github.com/lichess-org/chess-openings , CC0. Useful ECO classification/reference, but not by itself a statistical strong-player book. Not bundled.
- Lichess downloadable database: https://database.lichess.org/ , CC0 game data. Large public corpus; the app deliberately does not download multi-gigabyte archives automatically.
- PGN Mentor: https://www.pgnmentor.com/files.html . Public event/player PGNs useful as user-supplied reference; check terms before redistributing. Not a guarantee of textbook recommendations.
- Opening textbooks are often copyrighted. No textbook text or proprietary repertoire is bundled; use an authorized PGN export rather than scraped content.

## Game import
Lichess public username PGN export: https://lichess.org/api#tag/Games/operation/apiGamesUser .
Chess.com read-only public archives: https://support.chess.com/en/articles/9650547-published-data-api . Monthly archives are read sequentially, newest month first; games are streamed in bounded batches. All-history mode has no hidden matching-game cap. Each provider's live speed classification is preserved; Chess.com Daily is excluded. Provider availability/CORS policies may change; PGN upload remains available. No password requested; requests to Lichess carry the token of the optional sign-in, requests to others never do.

## Maia
[CSSLab Maia-2](https://github.com/CSSLab/maia2) rapid ONNX model, obtained from the [official frontend at the pinned revision](https://github.com/CSSLab/maia-platform-frontend/tree/e23a50e499b839ce85a79f9ca2cf99bb7211cc72). Model checksum, source and notices are in `public/models/maia2/`. Uses pinned IndieFoundry encoding/decoding and ONNX Runtime Web in a single-threaded browser worker. Human move likelihood is not engine optimality. The first ten plies were excluded in training; take early-opening predictions with caution.

[CSSLab Maia-3](https://github.com/CSSLab/maia3) [5M model](https://huggingface.co/UofTCSSLab/Maia3-5M), Monroe et al., [Chessformer](https://arxiv.org/abs/2605.19091). The build uses the ONNX file and encoding helpers distributed with [maia3-js 0.2.0](https://www.npmjs.com/package/maia3-js/v/0.2.0) by Cem Unuvar ([MIT notice](public/models/maia3-js-LICENSE.txt)). The [ONNX export](https://huggingface.co/cemoss17/maia3-onnx/tree/2a8295492e802fdea829cc9d30d8ad42fc3c7f72) is 22,550,022 bytes, SHA-256 `f7bd01b3e41dceb5e93eb9f4c61e9c4db8b35411effd1d8c984b006cd74bb804`. Run `node tests/maia.browser.mjs` with Chromium installed to check both models in a production build.

## Libraries
chess.js 1.4.0 BSD-2-Clause (move notation and move order in `src/position.js` follow it; it is the reference in the tests and part of the Maia encoders); sql.js 1.13.0 MIT (SQLite public domain); fflate 0.8.3 MIT. Their actual package license texts are copied into `licenses/` during packaging. Vite and Playwright are development tools only.
