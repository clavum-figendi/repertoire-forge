# Repertoire Forge 0.5.0: the first Android release

Repertoire Forge as an app: Stockfish 17.1 and both Maia models are inside, which makes it 122 MB. It needs Android 8 or later with Android System WebView 120 or later. The network is only used to import games and for the opening explorer.

**Do you have an earlier test APK?** It was signed with another key, so Android will not install this one over it. Download a backup first (*Settings → Backup*), uninstall the old app, install this one and restore the backup. Later versions will install over this one.

## New

- **Sign in with Lichess** (Settings, optional). It opens the database of players rated 2200+ as your opening reference and downloads your own games faster. You sign in on lichess.org; the app asks for no permissions and never sees your password.
- **Much faster analysis.** Stockfish judges first and Lichess is only asked about moves it rejects: 30 games take under 20 seconds on a desktop instead of more than 5 minutes. What is settled can be trained while the rest is looked up.
- **Quick with large archives.** 2,500 games import in about a second on a desktop instead of half a minute, and the workspace opens in a fraction of the time and memory.
- **Your own book PGN** works as an opening reference, and moves you add by hand are kept apart from your games.

The full list is in [CHANGELOG.md](https://github.com/clavum-figendi/repertoire-forge/blob/main/CHANGELOG.md).

## Made for the phone

- The app keeps clear of the status bar and the keyboard, follows the system's dark theme, and has an icon.
- Back closes an open dialog first, then goes from section to section.
- An update shows at the first start. Earlier test builds kept a copy of the web app and showed that first.

Each build is used on an emulator with Android 15 before it is released: importing, Stockfish, the opening explorer, backups and the way to Lichess and back. It has not been tested on particular phones.
