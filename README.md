# Sleighwrights

Land Santa's sleigh on the rooftops. You have the reins. Your friend has the brake.

One sleigh is simulated on the server, and two people on two devices each hold half the controls. Fly three deliveries over a small paper-cut town at blue hour, land softly on the glowing houses, and get a landing receipt with what happened to every gift. Playing alone? The autopilot holds the brake until someone scans the QR code and takes it over mid-flight.

Built for Netlify Unwrapped (week 1, holiday games) on **Netlify Server**.

## How to play

- **Take the reins** starts a flight. Desktop: `W` / `S` or the arrow keys (a small hint under the runners shows them on the first approach). Phone: drag the leather rein grip up to climb and down to dive. It springs back to the middle, and the ropes go taut while you pull.
- **The brake** is the other seat. Phone: the wood and brass **HOLD TO BRAKE** lever, which travels under your thumb, throws sparks off the runners on every screen, and buzzes while held. Above it are two instruments: how far it is to the next roof, and a Feather / Safe / Too fast gauge for how hard you would land right now. Desktop: hold `Space`.
- **Landing grades.** Every touchdown on a delivery roof is graded by how fast you were coming in:
  - **Feather**: 300 points
  - **Firm**: 200 points
  - **Thud**: 80 points, a bonk and a wobble
  - **Chimney zone**: touch down in the red-lantern end of the roof, next to the chimney, for +150, and the gift goes straight down.
  - **Streak**: Feather plus chimney is a perfect drop. Perfect drops in a row add +100, +200, +300.
  - **Penalties and bonus**: every bounce or snow landing costs 20 points. Every second left on the clock is worth 4 points.
- **Wind.** One stretch of each town has a tailwind gust (snow streaks sideways), and the smoke over later chimneys is an updraft that lifts you. Both show on screen before you reach them.
- **Readability.** The target roof has a lantern strip, a bobbing arrow and a gift tag. The sleigh casts a shadow on whatever is below it, and the small dial above the sleigh swings from green through gold to red as the landing gets harder.
- **The ending.** A flight is three deliveries or 75 seconds. Confetti goes up, then a thermal receipt prints line by line. It lists each gift, the crew's stats and the funniest line of the flight, and a stamp (FIRST CLASS, SIGNED FOR, SECOND CLASS, HANDLE WITH CARE or RETURN TO SENDER) slams down last. Share it as a link or save it as a picture.
- Alone? The autopilot holds the brake until someone scans the QR code and takes it over mid-flight. A third device joins as a spectator, which is good for a TV.
- Tonight's board shows the top five human pairs, with solo runs on a second tab. Scripted bots never appear on it.
- Shortcuts: backtick (`` ` ``) shows the flight deck with live server numbers, `?` opens How it works, and the crew strip at the top opens a drawer with seat swap, sound and leave.

## How Netlify Server is used

The game runs on one long-lived Node.js process at `netlify/server/index.ts`, and the gameplay depends on it:

- **Rooms live in memory.** `rooms.ts` keeps every room (code, crew, seats, sleigh state) in a `Map` inside the server process. `netlify.toml` sets `[server.scale] max = 1`, so one instance owns every sleigh, and the free plan runs exactly one.
- **A fixed 30 Hz tick loop.** One drift-corrected loop steps every room's simulation with `dt = 1/30` and broadcasts one snapshot string per room at 15 Hz. Every socket in the room receives the same bytes. The simulation in `sim.ts` is pure (no I/O, seeded randomness), so it is unit-tested and deterministic.
- **WebSockets with `upgradeWebSocket`.** Each device sends only its own input (at most 20 messages a second, only when the value changes) and gets snapshots back. Clients render at 60 fps, interpolating about 100 ms behind the newest snapshots. Your own rein handle or pedal moves instantly while the sleigh obeys the server.
- **Autopilot handover.** Until a human takes the brake seat, the server runs the autopilot brake inside the same tick. When someone joins on the brake mid-flight, the server hands it over on the next tick and tells everyone ("Brake taken by Juniper"). If they disconnect, the autopilot takes it back.
- **Rooms survive a new instance.** Every 2 seconds the server writes each live room (sim state, seats, crew, stats) to the `rooms` Blobs store. It writes again on `SIGTERM` and in `onShutdown`, then closes every socket with code 1012. Clients reconnect at once on 1012 (otherwise they back off 1 s, 2 s, 4 s). When a device asks a fresh instance for a room it doesn't have, `restoreRoom` reads the snapshot back, registers the room and tells everyone "New server, same sleigh. Carry on." Saves older than 15 minutes, finished flights older than two minutes, and malformed saves are refused. `tests/rooms.test.ts` saves a room mid-flight, restores it into a new registry, and checks that the rest of the flight plays out tick for tick like one that was never interrupted.
- **The flight deck** (backtick, or the How it works sheet) shows the measured server tick rate, your ping (ping/pong over the socket), the instance id and its real `process.uptime()`, and how many flights were restored from Blobs.
- **Netlify Blobs** holds three stores: `rooms` (the live snapshots above), `receipts` (landing receipts, shareable at `/?receipt=ID`) and `board` (tonight's best flights). Every Blobs call is wrapped so the game keeps working, from memory, when Blobs isn't available.

HTTP endpoints, all under `/api/*`: `ws` (WebSocket), `health`, `town` (the start screen's street), `board`, `receipt/:id`, `room/:code`.

## Security limits

Everything below lives in `netlify/server/limits.ts` and runs in memory. One instance owns every room, so there is nothing to coordinate across instances.

- **Per socket.** Every message costs a token, whatever its type (input, ping, seat, name, deck), before it is parsed: a burst of 40, refilling at 30 a second. A real client sends at most 20 inputs a second plus a ping every 2 s. Over the limit, messages are dropped. Each drop costs a token from a second bucket (burst 60, refilling 10 a second), and when that runs out the socket is closed with 1008. A slow flood at twice the allowed rate is closed within a few seconds.
- **Seat changes and "fly again"** make the room broadcast, so they cost one more token: 3 at once, then one every 2 s per socket, and at most 6 at once, then one a second, per room.
- **Per IP.** The address comes from `x-nf-client-connection-ip`, then the first `x-forwarded-for`.
  - Creating a room: 10 at once, then one every 6 s.
  - Looking a room up by code (`/api/room/:code` or a WebSocket join): 30 at once, then one a second.
  - Lookups that miss: 10 at once, then one every 30 s. This is the limit that matters for guessing.
  - Over a limit, HTTP and WebSocket upgrades get a 429 before any socket is opened. Idle buckets are pruned, and the table never holds more than 10,000 addresses.
- **Why four-letter codes are fine.** Codes use 18 easy-to-read letters, so there are 18^4 = 104,976 of them. With 10 flights live, one address guessing at 120 misses an hour needs about 87 hours to find one. Even with the sky full (300 rooms) it takes about 3 hours, and a lucky guess only gets a spectator seat or a free seat in a stranger's sleigh.
- **Frame size.** `upgradeWebSocket` has no option for a payload cap (the underlying `ws` server keeps its default), so the server closes a socket with 1009 on its first message over 1 KB, before parsing it, and with 1003 on any binary frame. Real messages are under 100 characters.
- **Snapshot writes.** A room is written to Blobs only when its state changed since its last write and at least one device is connected to it. A paused or finished room is not written again. At most 8 writes start per 2 s window, shared out round robin. Shutdown writes every changed room at once.
- **Rooms.** At most 300 live rooms and 10 devices per room. Empty rooms are dropped after 10 minutes, or after 1 minute when the sky is full.

## Run it locally

Needs Node.js 22.12 or newer (the tests and scripts use Node's built-in TypeScript type stripping).

```sh
npm install
npm run dev            # netlify dev --offline on http://localhost:8911
npm run typecheck      # tsc --noEmit
npm test               # simulation, scoring and snapshot-restore tests (node:test)
npm run bots           # two scripted clients fly a flight through the running server
npm run shoot          # screenshots at 1440x900, 1280x800 and 390x844 into shots/ (see SHOTS.md)
```

`scripts/bots.mjs` and `scripts/shoot.mjs` take an optional base URL, for example `node scripts/bots.mjs https://your-site.netlify.app`. The bots check that both devices receive byte-identical snapshots, that the brake handover happens, that both get the same receipt id, and that the receipt can be fetched. `shoot.mjs` uses `playwright-core` with a Chromium found under `~/.cache/ms-playwright/` (or `CHROME_PATH`, or an installed Chrome).

## Project layout

```
netlify/server/index.ts     HTTP and WebSocket handler, onShutdown
netlify/server/rooms.ts     rooms, seats, autopilot handover, the 30 Hz loop
netlify/server/sim.ts       pure simulation: town, physics, landings, autopilot
netlify/server/receipts.ts  receipts and tonight's board (Netlify Blobs)
public/                     static client: no bundler, no framework
  app.js                    UI and game flow, the ending and receipt
  js/scene.js               the canvas diorama: shops, sleigh, wind, confetti
  js/paper.js               seeded cut edges for every paper surface
  js/receipt.js             the thermal receipt: lines, printing, picture
  js/net.js                 socket, reconnect, snapshot interpolation
  js/controls.js            keyboard, rein grip, brake lever, vibration
  js/audio.js               synthesized bells, chime, bonk, scrape, printer, stamp
  js/qr.js                  small QR encoder for the invite link
tests/sim.test.ts           simulation tests
tests/score.test.ts         landing grades, chimney zone, streaks, stamps, board
tests/rooms.test.ts         Blobs room snapshots and restore
scripts/                    bots.mjs, shoot.mjs
```

Everything you see is drawn procedurally on a canvas, and every sound is synthesized with WebAudio. There are no image or audio files. Motion respects `prefers-reduced-motion`: no shake or hit-stop, confetti drifts down instead of bursting, and the stamp lands without the slam.

## Credits

- **Bricolage Grotesque** (Mathieu Triay), **Atkinson Hyperlegible** (Braille Institute of America) and **Courier Prime** (Alan Dague-Greene, for Quote-Unquote Apps; used for the receipt). All three are licensed under the SIL Open Font License 1.1 and self-hosted as woff2 files from the `@fontsource` packages (`@fontsource/courier-prime` and friends).
- The QR encoder in `public/js/qr.js` was written for this project (MIT) from the QR code specification. No third-party code is vendored.

## License

MIT. See [LICENSE](LICENSE).
