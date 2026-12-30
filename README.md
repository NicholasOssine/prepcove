<div align="center">

<img src="public/prepcove-mark.svg" width="72" alt="">

# PrepCove

**Forget Chessable, Lichess studies and ChessBase.<br>All your theory, one lab.**

A PGN editor, a spaced-repetition trainer, Stockfish 18 and real-time co-editing<br>in one browser tab. Free. Open source. No account needed.

[![Live](https://img.shields.io/badge/live-prepcovechess.com-2f6bff)](https://prepcovechess.com)
[![Stockfish 18](https://img.shields.io/badge/engine-Stockfish_18_WASM-111)](public/engine)
[![TypeScript](https://img.shields.io/badge/TypeScript-no_UI_framework-3178c6)](src)
[![Licence](https://img.shields.io/badge/licence-GPL--3.0--or--later-555)](LICENSE)

### [Open PrepCove →](https://prepcovechess.com)

</div>

![The PrepCove workspace: entries on the left, the board in the middle, and Stockfish 18 lines above annotated moves](docs/analysis.png)

## Built for absurd repertoires

Most trainers want a tidy little course. PrepCove wants the monster PGN you've been feeding for years.

| | |
| ---: | :--- |
| **125,000+** | lines in the largest collection tested |
| **1.6 million** | moves in that collection |
| **5.4 million** | words of notes in that collection |
| **~1.2 s** | to index 125,000 games from a 46 MB PGN\* |
| **17 bytes** | per move in the in-memory tree, before comments |
| **129 kB** | of gzipped JavaScript for the whole app, engine aside |

\* Median of five runs of the PGN indexer on a synthetic file, in Node.js 22 on a laptop Core i7-1265U. It covers finding every game and reading its headers, not parsing every move.

## What it does

**Drill it until it's automatic.** Learn new moves, review what's due, or play a line from memory. Intervals run from 4 hours to 180 days, and a move you miss goes straight back to the start.

![Practising a Caro-Kann line from memory: each correct move is confirmed and the opponent replies](docs/practice.gif)

**Find the holes before your opponent does.** Pull your recent Lichess or Chess.com games and see exactly where you left your repertoire. Then scan the Lichess or Masters database for common replies you have no answer to.

**Refactor your theory.** Split a branch into its own entry, merge entries that share a starting position, and sort everything into colour-coded groups. <kbd>Ctrl</kbd>+<kbd>Z</kbd> has your back.

**Analyse on your own hardware.** Stockfish 18 runs locally as WebAssembly, with up to five lines at once.

**Prep as a team.** Edit a collection together live, or move the board and have everyone follow along. Share by link, or publish it in Discover.

**Leave whenever you like.** PGN in, PGN out. Lichess studies import too.

Opening statistics and the gap finder need a connected Lichess account. Sharing online needs a PrepCove account, with up to 10,000 entries per online collection. Press <kbd>?</kbd> with an entry open for the keyboard shortcuts.

## Under the hood

No React. No Express. No ORM. No hosted database. Just TypeScript, typed arrays and one Node.js process.

```mermaid
flowchart TB
  subgraph browser["Your browser"]
    pgn["PGN bytes"] --> index["Game index"] --> tree["Typed-array move tree"]
    tree <--> ui["Editor and trainer"]
    ui <--> sf["Stockfish 18<br/>WASM in a Web Worker"]
    ui <--> idb[("IndexedDB")]
  end
  subgraph server["One Node.js process"]
    api["Accounts, sharing, live sync"] <--> db[("SQLite")]
    cards["Link preview images"] --- db
  end
  ui <-->|"three-way merge<br/>over long polling"| api
  ui -.->|"explorer, games, studies"| lichess["Lichess"]
```

### A move is 17 bytes

There is no object per move. A game is six parallel typed arrays, linked by index: parent, first child, next sibling, packed move, ply and flags. From-square, to-square and promotion fit in 16 bits. The arrays double as the tree grows. → [`store.ts`](src/store.ts)

### The parser works on bytes

Importing a file scans the raw `Uint8Array` for game boundaries, tracking comments, strings and escapes so an `[Event` inside a note can't split a game. Each game is parsed separately, with every move checked for legality. Comments stay as byte ranges into the original file instead of being copied out. → [`parser.ts`](src/parser.ts)

### Real-time editing merges instead of overwriting

Your browser keeps a fingerprint of every entry as it was last synced. A three-way comparison then decides, entry by entry, whether to take the other version, merge the two move trees, or keep yours. The server rejects stale writes per entry, not per collection, so one conflict doesn't block everything else. Edits made offline catch up when you reconnect. → [`sync-sig.ts`](src/sync-sig.ts), [`live-sync.ts`](src/live-sync.ts)

### The trainer thinks in positions

Cards are keyed by the position and your prepared replies, not by where they sit in the file. Reach the same position through a different move order with the same replies and it's already learned. → [`trainer.ts`](src/trainer.ts)

### Shared links draw themselves

Each shared collection gets its own preview image, rendered on the server. It finds the opening position most of the entries have in common and draws that board. → [`preview-image.mjs`](server/preview-image.mjs)

## Where your data lives

Your library and training progress are stored in your browser (IndexedDB). Clearing the browser's site data deletes them, so make a backup in **Settings → Storage** now and then: save it to a file or, with an account, online.

Online backups and any collections you put online, including private ones, are stored on the server.

## Run it locally

You need [Node.js](https://nodejs.org) 22.13 or later in the 22 series, or 24.

```sh
git clone https://github.com/NicholasOssine/prepcove.git
cd prepcove
npm ci
npm run dev
```

Open <http://localhost:5173>. This starts both the site and the account server, and creates a SQLite database at `data/prepcove.sqlite`. No configuration is needed.

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the site and the account server |
| `npm run dev:site` | Runs only the site |
| `npm run auth` | Runs only the account server |
| `npm test` | Runs the tests |
| `npm run build` | Checks types and builds the site into `dist/` |
| `npm run preview` | Serves the built site locally |
| `npm run support:reports` | Prints the latest 100 bug reports as JSON |
| `node server/read-feedback.mjs` | Lists recent feedback; add a reference to read one in full |

## Configuration

Every setting is optional for local development. To change any, copy `.env.example` to `.env`.

| Variable | Purpose |
| --- | --- |
| `PREPCOVE_ORIGIN` | The site's public address. The server rejects browser requests from any other origin. |
| `PREPCOVE_AUTH_PORT` | Account server port. Defaults to `8787`. |
| `PREPCOVE_DB_PATH` | SQLite file. Defaults to `data/prepcove.sqlite`. |
| `PREPCOVE_RESEND_API_KEY` | [Resend](https://resend.com) key for sending email. Without it, development emails are printed to the server log, and password reset is off in production. |
| `PREPCOVE_MAIL_FROM` | Sender of outgoing email |
| `PREPCOVE_MAIL_REPLY_TO` | Default reply address |
| `PREPCOVE_FEEDBACK_EMAIL` | Where feedback is emailed. It is saved in the database either way. |
| `PREPCOVE_GOOGLE_CLIENT_ID`, `PREPCOVE_GOOGLE_CLIENT_SECRET` | Turn on Google sign-in. Lichess sign-in needs no keys. |
| `VITE_PREPCOVE_API_URL` | API address used by the site. Defaults to `/api`. |
| `VITE_PREPCOVE_SUPPORT_EMAIL` | Contact address shown on the site |

`VITE_` values are built into the public site, so never put secrets in them. Rebuild after changing one.

Only the account server reads the `PREPCOVE_` values from `.env`. If you change the port or database path, also set it in your shell so that the development proxy and the two support commands use it.

## Deploying

1. Run `npm ci` and `npm run build`.
2. Run `npm run auth` as a service with `NODE_ENV=production`, and set `PREPCOVE_ORIGIN` to your `https://` address. It listens only on `127.0.0.1`.
3. Put a web server with HTTPS in front of it:
   - Send `/api/`, `/shared/`, `/u/`, `/og/`, `/discover`, `/privacy`, `/terms` and `/sitemap.xml` to the account server. It adds titles and link previews to the public pages.
   - Serve everything else from `dist/`, falling back to `index.html`.
   - Append the client's address to `X-Forwarded-For`, which the rate limits rely on.
4. Back up the SQLite database.

If you host your own copy, replace `prepcovechess.com` in `public/robots.txt` and `index.html` with your own domain.

## Code layout

The client is built with Vite. It uses [chessground](https://github.com/lichess-org/chessground) for the board and [chessops](https://github.com/niklasf/chessops) for the rules.

| Path | Contents |
| --- | --- |
| `src/main.ts` | Collection workspace: entries, moves, board and analysis |
| `src/app-shell.ts` | Pages, routing, accounts and settings |
| `src/parser.ts`, `src/store.ts`, `src/export.ts` | Reading PGN, the move tree, and writing PGN |
| `src/trainer.ts`, `src/training-view.ts` | Training logic and its interface |
| `src/repertoire-check.ts` | Comparing games with a repertoire and finding gaps |
| `src/storage.ts` | Browser storage |
| `src/live-sync.ts`, `src/account-sync.ts` | Syncing online collections |
| `server/auth-server.mjs` | Server entry point, sign-in and accounts |
| `server/sharing.mjs` | Online collections and collaboration |
| `server/pages.mjs` | Public page metadata, link previews and sitemap |

## Feedback

Use **Send feedback** or **Report a bug** on the site, or [open an issue](https://github.com/NicholasOssine/prepcove/issues). Before opening a pull request, run `npm test` and `npm run build`.

## Licence

PrepCove is licensed under the [GNU GPL v3](LICENSE) or later. Some bundled files have their own terms:

- **Stockfish 18:** GPLv3, in [`public/engine/COPYING.txt`](public/engine/COPYING.txt)
- **Piece sets:** see [the piece notice](src/assets/pieces/NOTICE.md). Staunty is CC BY-NC-SA 4.0 and can't be used commercially.
- **Preview fonts:** SIL Open Font License 1.1, described in [the font notice](server/fonts/NOTICE.md)
- **Sounds:** made from CC0 recordings, listed in [the sound credits](src/assets/sounds/CREDITS.md)
