# Sleighwrights

Land Santa's sleigh on the rooftops. You have the reins. Your friend has the brake.

One sleigh is simulated on the server, and two people on two devices each hold half the controls. Fly three deliveries over a small paper-cut town at blue hour, land softly on the glowing houses, and get a landing receipt with what happened to every gift. Playing alone? The autopilot holds the brake until someone scans the QR code and takes it over mid-flight.

Built for Netlify Unwrapped (week 1, holiday games) on **Netlify Server**.

## How to play

- **Take the reins** starts a flight. Desktop: `W` / `S` or the arrow keys. Phone: drag the rein handle up to climb and down to dive. It springs back to the middle.
- **The brake** slows the reindeer and lets the sleigh drop. Desktop: hold `Space`. Phone: press and hold the pedal, which builds pressure over a quarter of a second.
- Touch down gently on a delivery roof (glowing chimney, gift tag, lanterns at both ends of the landing patch) for a clean landing. Land too fast and the gift still arrives, though in worse shape. Other roofs and chimneys bounce you, and the snow just lifts you back up.
- A flight is three deliveries or 75 seconds. A third device joins as a spectator, which is good for a TV.

## How Netlify Server is used

The game runs on one long-lived Node.js process at `netlify/server/index.ts`, and the gameplay depends on it:

- **Rooms live in memory.** `rooms.ts` keeps every room (code, crew, seats, sleigh state) in a `Map` inside the server process. `netlify.toml` sets `[server.scale] max = 1`, so one instance owns every sleigh, and the free plan runs exactly one.
- **A fixed 30 Hz tick loop.** One drift-corrected loop steps every room's simulation with `dt = 1/30` and broadcasts one snapshot string per room at 15 Hz. Every socket in the room receives the same bytes. The simulation in `sim.ts` is pure (no I/O, seeded randomness), so it is unit-tested and deterministic.
- **WebSockets with `upgradeWebSocket`.** Each device sends only its own input (at most 20 messages a second, only when the value changes) and gets snapshots back. Clients render at 60 fps, interpolating about 100 ms behind the newest snapshots. Your own rein handle or pedal moves instantly while the sleigh obeys the server.
- **Autopilot handover.** Until a human takes the brake seat, the server runs the autopilot brake inside the same tick. When someone joins on the brake mid-flight, the server hands it over on the next tick and tells everyone ("Brake taken by Juniper"). If they disconnect, the autopilot takes it back.
- **Restarts are handled plainly.** `onShutdown` closes every socket with code 1012. Clients reconnect at once on 1012 (otherwise they back off 1 s, 2 s, 4 s) and rejoin their room and seat. Because rooms live in memory, a replaced instance has no rooms, so the client says so and offers a new flight.
- **The flight deck** (bottom-left, collapsible) shows the measured server tick rate, your ping (ping/pong over the socket), crew connected, the real `process.uptime()` of the instance, and flights flown on it.
- **Netlify Blobs** stores only two things: landing receipts (`receipts` store, shareable at `/?receipt=ID`) and tonight's board of the 10 best flights (`board` store). Every Blobs call is wrapped so the game keeps working, from memory, when Blobs isn't available.

HTTP endpoints, all under `/api/*`: `ws` (WebSocket), `health`, `town` (the start screen's street), `board`, `receipt/:id`, `room/:code`.

## Run it locally

Needs Node.js 22.12 or newer (the tests and scripts use Node's built-in TypeScript type stripping).

```sh
npm install
npm run dev            # netlify dev --offline on http://localhost:8911
npm run typecheck      # tsc --noEmit
npm test               # simulation tests (node:test)
npm run bots           # two scripted clients fly a flight through the running server
npm run shoot          # screenshots at 1440x900 and 390x844 into shots/
```

`scripts/bots.mjs` and `scripts/shoot.mjs` take an optional base URL, for example `node scripts/bots.mjs https://your-site.netlify.app`. The bots check that both devices receive byte-identical snapshots, that the brake handover happens, that both get the same receipt id, and that the receipt can be fetched. `shoot.mjs` uses `playwright-core` with a Chromium found under `~/.cache/ms-playwright/` (or `CHROME_PATH`, or an installed Chrome).

## Project layout

```
netlify/server/index.ts     HTTP and WebSocket handler, onShutdown
netlify/server/rooms.ts     rooms, seats, autopilot handover, the 30 Hz loop
netlify/server/sim.ts       pure simulation: town, physics, landings, autopilot
netlify/server/receipts.ts  receipts and tonight's board (Netlify Blobs)
public/                     static client: no bundler, no framework
  app.js                    UI and game flow
  js/scene.js               the canvas diorama
  js/net.js                 socket, reconnect, snapshot interpolation
  js/controls.js            keyboard, rein handle, brake pedal
  js/audio.js               synthesized bells, thump and crunch
  js/qr.js                  small QR encoder for the invite link
tests/sim.test.ts           simulation tests
scripts/                    bots.mjs, shoot.mjs
```

Everything you see is drawn procedurally on a canvas, and every sound is synthesized with WebAudio. There are no image or audio files.

## Credits

- **Bricolage Grotesque** (Mathieu Triay) and **Atkinson Hyperlegible** (Braille Institute of America). Both are licensed under the SIL Open Font License 1.1 and self-hosted from the `@fontsource` packages.
- The QR encoder in `public/js/qr.js` was written for this project (MIT) from the QR code specification. No third-party code is vendored.

## License

MIT. See [LICENSE](LICENSE).
