# Screenshots

`node scripts/shoot.mjs` against `npm run dev`, at 1440x900, 1280x800 and 390x844 (2x). Every run checks each shot for console errors, horizontal overflow, labels that wrap and repeated board rows, and reports none. The start shots use an empty board and the board shots a fixture board, both served through Playwright routing, so no made-up crew is ever written to Blobs. One line per shot: what a judge reads in the first three seconds, then any widget or card still on screen.

| Shot | What a judge reads in 3 seconds | Widget / card left |
| --- | --- | --- |
| 01-start-1440 | "Sleighwrights" in big cut-paper letters with a stepped shadow, the pitch, "Flying as" in gold ink, one red "Take the reins / Fly for two" ticket. Top right, the laptop-and-phone drawing; under it, the kraft board tag: "No pairs have landed tonight. Be the first crew on the board." No stars on any text. | None. |
| 02-start-1280 | The same at 1280, the empty board tag clear of the rooftops. | None. |
| 03-start-phone | Title, pitch, name, a full-width ticket with real side margins, the two ink links, then sky and moon, and the empty board tag over the street. Nothing clipped. | None. |
| 04-countdown-invite-1440 | A big "3", "Get ready to steer", the "W to climb, S to dive" note by the sleigh, and the kraft invite with QR and COPY INVITE LINK. No rein panel: this player has a keyboard. | None. |
| 05-invited-phone | "Someone's handed you the brake", a pre-filled name, one red "Take the brake / Flight" ticket, "Just watch on this screen". | None. |
| 06-hint-1440 | In flight, before any key press. The W/S paper note hangs under the sleigh, the dial reads THUD, and the target Post Office has its lantern string and lit touchdown strip. The arrow is faded because the roof is already close. | None. |
| 07-flight-reins-1440 | Keys pressed, so the note has fallen away. The brake tag glows "Juniper braking" with sparks off the runners; the dial reads FEATHER. Next tag big and gold, later tags small and dim. | None. No side panel. |
| 08-flight-reins-1280 | The same at 1280: dial, "Juniper braking", lit strip and "+150" by the chimney. | None. |
| 09-brake-phone | The town on top. Below a torn cardboard edge: a paper ribbon "Next roof in 6 m" with a cut-paper sleigh closing on a house, the brass dial on FEATHER with zone names printed on its face, a slip "Wick on the reins, Climbing", and the wood HOLD TO BRAKE lever. | None. |
| 10-drawer-1280 | The crew strip unfolded into a torn paper drawer: flight code, SWAP SEATS, SOUND ON, HOW IT WORKS as stamped kraft labels, and "Leave this flight". | None. |
| 11-how-1280 | How it works on a paper sheet: copy, the wiring diagram, live numbers (tick, ping, instance, restores). | The live-numbers block is a flat tinted rectangle, the most web-app surface left. |
| 12-flight-reins-phone | Solo on a phone: "Autopilot braking" glowing on the sleigh, the dial on THUD next to it, and below the torn edge the leather strap printed DRAG UP TO CLIMB / DOWN TO DIVE between CLIMB and DIVE marks. | None. |
| 13-touchdown-1440 | A rubber stamp FIRM +200 over the roof, the gift dropping. The first tag is now punched, struck through and stamped FIRM; the next stop is gold. | None. |
| 13-touchdown-phone | The same touchdown seen from the brake phone. The done tag reads "No. 12" with FIRM stamped on it, the ribbon says "Unloading the gift", the dial reads LANDING SPEED, and the reins slip says "Holding level". | None. |
| 14-celebration-1440 | The HUD is gone; the sleigh on the last roof, paper confetti bursting, the last stamp fading. | None. |
| 14-celebration-phone | Confetti fills the full-height phone scene. | None. |
| 15-printing-phone | The brake phone is a receipt printer: a dark printer mouth with a green light, the receipt feeding out line by line, with Landings +600, Bumps 1 x -20 and Time left +147 adding up to TOTAL 727. | The printer mouth is a dark rounded bar. |
| 15-printing-note-1440 | Meanwhile on the laptop: a paper note with a tiny phone icon, "Juniper's phone is printing the receipt", over the town. | None. |
| 16-receipt-phone | The finished receipt on the phone: deliveries, the funny line in big type, the sums, TOTAL, crew lines, a SECOND CLASS stamp, "tear here" perforation, and FLY AGAIN / COPY LINK / SAVE PICTURE on the stub. | None. |
| 16-receipt-1440 | The laptop's handed-over copy (torn zigzag top), the whole receipt and stub on one 900 px screen. | None. |
| 16-receipt-1280 | The same at 1280, scrolled to the stub so the keys and stamp show. The top scrolls off. | None. |
| 17-receipt-phone-top | The top of the phone receipt: SLEIGHWRIGHTS, flight and date, the first deliveries and the running sums. | None. |
| 18-receipt-link-phone | A shared receipt link on a phone: same printout, "Down the chimney +150" line, SIGNED FOR stamp, and "Start your own flight" on the stub. | None. |
| 19-start-board-1440 | The start screen with the fixture board: five different crews, five different scores, one row each. | None. |
| 20-start-board-phone | The same board on a phone, scrolled down, with no repeated rows and no stars on the text. | None. |

What could still read as template: the flat live-numbers block in How it works and the dark rounded printer mouth. Neither is a white card or a pill. Every button is a red ticket or a stamped kraft label, and every panel is cut paper or cardboard with a hard offset shadow.
