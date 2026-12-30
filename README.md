# Repertoire Forge

A chess repertoire grown from the games you actually play. Import your Lichess or Chess.com games (or any PGN); Forge keeps the moves that worked for you, replaces the ones that didn't with Stockfish's choice, learns how to punish the mistakes your opponents keep making, and trains all of it with spaced repetition. Everything runs on your device.

[Open Repertoire Forge](https://clavum-figendi.github.io/repertoire-forge/)

![Home](docs/screens/home.png)

## How it works

1. **Import.** Enter your Lichess or Chess.com username (public games, no password) or paste/upload PGN. Your username tells Forge which side of each game is yours; for PGN it is detected from the player who appears in most games. *Sync new games* fetches only what is new.
2. **Analyse.** Each game is followed until its first mistake by either side (a move losing more than the threshold, 0.25 pawn by default). Bundled Stockfish 17.1 is the judge. An opening move it rejects still stands if it is well-known theory (Lichess Masters statistics, or your own book PGN). Only those moves are looked up, in the background, and you can train on what is settled before the last answers are in. Results are remembered, so a growing archive only analyses new positions.
3. **Your repertoire.** For every position where you were to move:
   - **Your move:** the move you played, if it was sound (your most frequent sound choice wins, and a move you added by hand goes before it). Your style stays yours.
   - **Fix:** Stockfish's move, where you erred. The move you used to play is shown so you can unlearn it.
   - **Punish:** after an opponent's mistake, the move that makes them pay.
4. **Leaks.** Your recurring mistakes ranked by how often they happen times how much they cost, and your opponents' slips with how often you punished or missed them. Every leak opens on the board or goes straight to practice.
5. **Train.** *Review* shows due positions (fixes and punishments first, then your most frequent lines, with a daily limit for new ones); play the move on the board, then grade Again/Hard/Good/Easy (keys 1–4) with the next interval shown on each button. *Play lines* plays your repertoire against the replies you meet, as often as you met them.

The **Repertoire** view shows White and Black separately: arrows for your move (green), the fix (red for the old move), punishments (gold) and opponents' replies weighted by frequency (blue). Play any move on the board to add it; a move you added can be removed again. *Look deeper* runs Stockfish, the Lichess opening explorer or Maia (opt-in human move predictions) on demand.

### The consolidated tree

Analysed lines end at the first mistake and the move that punishes it. That is what you train on, but not what you want to paste into a study or hand to a coach. Switch the Repertoire view to **Consolidated** to see the same repertoire reduced to correct moves:

- one move of yours in every position: a move you added by hand, else your repertoire move (your own sound move, or Stockfish's fix where you erred);
- every sound reply your opponents played;
- no mistakes and no refutations: a line stops before an opponent's mistake, and your own mistake is replaced by its fix;
- every branch ends on a move of yours.

**Export** (the share icon, or the button in the Repertoire view) writes it as PGN: White, Black or both; one game with variations or one game per line; optionally leaving out replies you met fewer than *n* times and commenting each fix with the move it replaces. The analysed lines, with mistakes and refutations, remain available as the other PGN content, next to the Anki `.apkg` and CSV card exports.

![Export](docs/screens/export.png)

In the Consolidated view, **Whole tree** lists the entire tree as move text with indented variations; any move jumps the board there. Opened from a position, Export can be narrowed to the lines running through it. *Play lines* can drill either the analysed lines or the consolidated tree, where only your repertoire move counts.

### Insights

Home shows review activity, recall and results by opening at a glance; **All insights** opens the full picture: a 12-week review calendar, reviews coming due over the next two weeks, the move numbers at which your games turn (your first mistakes and your opponents'), the positions you forget most often, and results for every opening you play.

![Insights](docs/screens/insights.png)

When nothing is due, **Practise ahead** runs a round over the positions due soonest without changing their schedule. PGN files dropped anywhere on the page are added; a dropped backup is restored (after confirmation). Every section has its own address, so Back, Forward and reload behave. Keys: arrows, Home and End step through a line, F flips the board; in Train, Space shows the answer, H gives a hint, 1–4 grade and U undoes the last grade; ? opens the help.

Settings hold your identity, analysis depth and threshold, opening reference and book, Maia rating, theme and board colours, and your data: JSON backup/restore (including review progress and the analysis cache).

## Run the web app

Open [Repertoire Forge on GitHub Pages](https://clavum-figendi.github.io/repertoire-forge/). Data lives in this browser's IndexedDB; download backups regularly (clearing site data deletes it). Browser storage is separate per origin, so move data between a local preview and the hosted site with a backup.

From source (Node 22+):

    npm ci
    npm test                  # unit tests (core, consolidated tree, insights, archive, drill, export, Maia)
    npm run dev
    npm run build             # static site in dist/
    npx playwright test       # browser tests; starts a dev server on :4273 (CHROMIUM_PATH=… to pick a browser)

The production build is static and needs no server or paid API. Install it as a PWA after one successful online load to use the engine, saved data and training offline. For large archives see [the three processing formats](PROCESSING.md): in the browser, a self-hosted Cloudflare Free backend, or a native command-line tool; each produces a JSON workspace you restore in Settings.

## Android

Install the APK from the [latest release](https://github.com/clavum-figendi/repertoire-forge/releases/latest), allowing installation from your browser or file manager. Package `org.repertoireforge.app`, minimum Android 8 (API 26), with Android System WebView **Chromium 120+** (modern JS, WASM, AbortSignal APIs). The web app, the engine and the Maia models are bundled, so it starts without a network; internet permission is used only for the public chess APIs and the optional cloud backend. It asks for no microphone or storage access. The system's document picker imports PGN files and saves exports, and signing in with Lichess happens in your browser.

Build it with JDK 17, Android SDK 35 and build-tools 35 (plain javac, aapt, d8, zipalign and apksigner, no Gradle):

    npm ci && npm run build
    export JAVA_HOME=/path/to/jdk17
    export ANDROID_HOME=/path/to/android-sdk
    python3 tools/build_android.py

The script signs with a development key that it makes outside the repository on first use. `node android/test-app.mjs` then uses the installed app on an emulator, as `.github/workflows/android.yml` does for every push to `main` that touches the app.

To release, raise `version` in `package.json` (Android's version code follows from it), write the notes in `RELEASE.md`, push, and once that workflow is green start **Actions → Release the Android app**. It puts the release key on the tested APK and publishes it. The key is the repository secret `FORGE_SIGNING_KEY`: the password of a PKCS #12 keystore, a colon, and the keystore in Base64. Keep a copy; without the key no update installs over an earlier version.

## Scope and caveats

- Finite-depth engine recommendations, not guaranteed optimal moves; raise the threshold or use a theory reference to keep more of your own stylistic choices.
- Only the first mistake of each game is used: later moves depend on it and would teach positions you should not reach.
- Canonical position identity uses the first four FEN fields: board, active side, castling and legal en passant. Move counters are not distinct opening cards. Repetition history is not represented by FEN alone.
- PGN branch expansion/analysis are bounded; invalid games produce warnings. Standard chess only.
- Large archives: **Skip the first moves** (Settings → Analysis) accepts opening moves unchecked. A run evaluates at most 50,000 new positions, then pauses with everything kept; **Continue** on Home resumes. Storage is split into three IndexedDB records (`workspace`, `graphs`, `caches`) so everyday saves stay small; games are stored as their moves, and positions are built from them when needed.
- The consolidated tree is only as correct as the analysis behind it: "correct" means no move lost more than your threshold at your depth. Moves you add by hand are trusted until an analysis marks them as mistakes. Transpositions appear once per move order, as PGN requires.
- **Maia predictions** are under *Repertoire → Look deeper*. Choose 2100–2800 in steps of 100 for Maia-3 5M (about 35 MB with the runtime). The selected Elo applies to both players. Maia-3 uses up to seven preceding positions from the current line. The default 2000+ group and lower groups still use Maia-2 rapid (about 106 MB with the runtime). Each model loads on demand from the app’s own origin. A prediction is an estimate of move frequency, with no guarantee of FIDE strength or accuracy at extreme ratings. Stockfish still evaluates mistakes and drills still use repertoire replies.
- **Help** opens with the ? button or the question mark key. Search for a task such as “backup”, “Maia” or “no cards”.
- Public API rate limits, CORS restrictions or outages may block online imports/theory; file import works independently. Only one thing needs a login: Lichess opens its database of players rated 2200+ to signed-in users. **Settings → Sign in with Lichess** takes you to lichess.org (OAuth 2 with PKCE, no permissions requested) and also speeds up downloads of your own games. The token stays on this device, outside of backups; signing out revokes it.
- Statistical theory sources, licenses and links are listed in SOURCES.md. No copyrighted textbook content is bundled.

GPLv3. Stockfish license/authors and dependency licenses are included.
