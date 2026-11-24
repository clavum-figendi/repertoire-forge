# Repertoire Forge

A chess repertoire grown from the games you actually play. Import your Lichess or Chess.com games (or any PGN); Forge keeps the moves that worked for you, replaces the ones that didn't with Stockfish's choice, learns how to punish the mistakes your opponents keep making, and trains all of it with spaced repetition. Everything runs on your device.

[Open Repertoire Forge](https://clavum-figendi.github.io/repertoire-forge/)

![Home](docs/screens/home.png)

## How it works

1. **Import.** Enter your Lichess or Chess.com username (public games, no password) or paste/upload PGN. Your username tells Forge which side of each game is yours; for PGN it is detected from the player who appears in most games. *Sync new games* fetches only what is new.
2. **Analyse.** Each game is followed until its first mistake by either side (a move losing more than the threshold, 0.25 pawn by default). Well-known theory (Lichess Masters or 2200+ statistics, or your own book PGN) is accepted without engine time. Bundled Stockfish 17.1 checks the rest. Results are remembered, so a growing archive only analyses new positions.
3. **Your repertoire.** For every position where you were to move:
   - **Your move:** the move you played, if it was sound (your most frequent sound choice wins). Your style stays yours.
   - **Fix:** Stockfish's move, where you erred. The move you used to play is shown so you can unlearn it.
   - **Punish:** after an opponent's mistake, the move that makes them pay.
4. **Leaks.** Your recurring mistakes ranked by how often they happen times how much they cost, and your opponents' slips with how often you punished or missed them. Every leak opens on the board or goes straight to practice.
5. **Train.** *Review* shows due positions (fixes and punishments first, then your most frequent lines, with a daily limit for new ones); play the move on the board, then grade Again/Hard/Good/Easy (keys 1–4) with the next interval shown on each button. *Play lines* plays your repertoire against the replies you meet, as often as you met them.

The **Repertoire** view shows White and Black separately: arrows for your move (green), the fix (red for the old move), punishments (gold) and opponents' replies weighted by frequency (blue). Play any move on the board to add it. *Look deeper* runs Stockfish, the Lichess opening explorer or Maia-2 (opt-in, about 106 MB, predicts human moves) on demand.

Settings hold your identity, analysis depth and threshold, opening reference and book, Maia rating, theme, and your data: JSON backup/restore (including review progress and the analysis cache), PGN, Anki `.apkg` and CSV export.

## Run the web app

Open [Repertoire Forge on GitHub Pages](https://clavum-figendi.github.io/repertoire-forge/). Data lives in this browser's IndexedDB; download backups regularly (clearing site data deletes it). Browser storage is separate per origin, so move data between a local preview and the hosted site with a backup.

From source (Node 22+):

    npm ci
    npm test                  # unit tests (core, insights, archive, drill, export, Maia)
    npm run dev
    npm run build             # static site in dist/
    npx playwright test       # browser tests; starts a dev server on :4273 (CHROMIUM_PATH=… to pick a browser)

The production build is static and needs no server or paid API. Install it as a PWA after one successful online load to use the engine, saved data and training offline. For large archives see [the three processing formats](PROCESSING.md): in the browser, a self-hosted Cloudflare Free backend, or a native command-line tool; each produces a JSON workspace you restore in Settings.

## Android

Install the accompanying APK by allowing installation from your chosen file manager. Package `org.repertoireforge.app`, minimum Android 8/API 26. A current Android System WebView **Chromium 120+** is required (modern JS, WASM, AbortSignal APIs). The web app and engine are bundled; cold launch does not require hosting. Internet permission is used only for public chess APIs. The app requests no account credentials, microphone or broad storage access. System document pickers import PGN and save exports.

The APK is **development-signed**, not a Play Store production release. A stable development identity is retained outside this source package. Build/signature/asset checks are separate from Android runtime testing; consult `VERIFICATION.md` for actual results. No physical-device runtime claim is made.

Rebuild with JDK17 and Android SDK35/build-tools35 installed:

    npm ci && npm run build
    export JAVA_HOME=/path/to/jdk17
    export ANDROID_HOME=/path/to/android-sdk
    python3 tools/build_android.py

The build script uses standard javac/aapt/d8/zipalign/apksigner directly (no Gradle download). It generates a development keystore outside the repository on first use. That signing identity is not included in source or release archives.

## Scope and caveats

- Finite-depth engine recommendations, not guaranteed optimal moves; raise the threshold or use a theory reference to keep more of your own stylistic choices.
- Only the first mistake of each game is used: later moves depend on it and would teach positions you should not reach.
- Canonical position identity uses the first four FEN fields: board, active side, castling and legal en passant. Move counters are not distinct opening cards. Repetition history is not represented by FEN alone.
- PGN branch expansion/analysis are bounded; invalid games produce warnings. Standard chess only.
- **Maia predictions** are under *Look deeper* in the Repertoire view. The optional first download is about 106 MB. Settings → Maia rating selects the supported 1000–2000+ buckets, defaulting to 2000+. This is not a dedicated grandmaster model and doesn’t replace Stockfish analysis or the drill’s repertoire replies.
- Public API rate limits, CORS restrictions or outages may block online imports/theory; file import works independently. No credentials requested.
- Statistical theory sources, licenses and links are listed in SOURCES.md. No copyrighted textbook content is bundled.

GPLv3. Stockfish license/authors and dependency licenses are included.
