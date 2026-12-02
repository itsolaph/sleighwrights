# Screenshots

`node scripts/shoot.mjs` against `npm run dev`, at 1440x900, 1280x800 and 390x844 (2x). The run also checks every shot for horizontal overflow, labels that wrap and console errors, and reports none. One line per shot: what a judge sees in the first three seconds, then any card, pill or template element still on screen.

| Shot | What a judge sees in 3 seconds | Card / pill / template left |
| --- | --- | --- |
| 01-start-1440 | A big "Sleighwrights" over a blue-hour town, the pitch, "Flying as Pip" in gold ink, one red "Take the reins / Fly for two" ticket. On the right, a little laptop-and-phone drawing of who holds what, and a kraft board tag of tonight's pairs hanging under it. The sleigh crosses the moon. | None. The ticket, the kraft tag and the links are paper or ink. |
| 02-start-1280 | The same start screen at 1280, with nothing cramped. The board tag sits clear of the rooftops. | None. |
| 03-start-phone | Title, pitch, name, a full-width ticket and two ink links, then open sky with the moon. The pairs board is a kraft tag lower down, hung above the street. | None. |
| 04-countdown-invite-1440 | A big "3" counting down, with "W to climb, S to dive" on a paper slip. The kraft invite tag with its QR and "Copy invite link" sits top right. The rein control stands on its own plate, bottom right. | None. |
| 05-invited-phone | "Someone's handed you the brake", a pre-filled name and one red "Take the brake / Flight NAPY" ticket, plus "Just watch on this screen". | None. |
| 06-flight-reins-1440 | In flight on desktop. The crew strip "Ember on reins · Juniper on brake", three gift tags with the next one gold, and a one-line clock. On the sleigh: Ember's tag above, Juniper's tag behind, and the dial. Below: the target bakery roof with its lantern strip, a bobbing arrow, "+150" by the chimney, and the "W / S or arrows" hint. The leather rein grip is on its own plate with CLIMB and DIVE clear of every building. | None. The plate is a cut, grained panel, not a rounded card. |
| 07-flight-reins-1280 | The same at 1280. The rein plate is fully visible and the CLIMB label is clear. | None. |
| 08-brake-phone | The brake seat on a phone. The top 58% is the scene. The band below has the approach strip ("Over the roof now", the sleigh closing on a house icon), the Feather / Safe / Too fast gauge with its pointer on Feather, and the big wood and brass HOLD TO BRAKE lever pressed down on its springs. | None. The gauge is an instrument panel, not a card. |
| 09-drawer-1280 | The crew strip unfolded into a torn paper drawer: flight code, "Swap seats", "Sound on", "How it works" as stamped kraft labels, and "Leave this flight". It sits top-left, nowhere near a control. | None. |
| 10-how-1280 | The How it works sheet on paper. Plain copy about one Netlify Server process, a hand-drawn wiring diagram (laptop and phone into the server, then out to the big screen, and Blobs every 2 s), and the live numbers: 30.0 Hz tick, ping, instance id and uptime, flights restored from Blobs. | The live-numbers panel is a flat tinted rectangle. It's quiet, but it's the most "web app" surface left. |
| 11-flight-reins-phone | A phone flying solo: the crew strip says "Autopilot on brake", the tags, the sleigh near the moon. The invite has folded to a small "Invite" tag now that the sleigh is flying. Below is the full-width rein grip with notches down both sides and CLIMB / DIVE. | None. |
| 12-spectator-1440 | A spectator's view of a bot crew landing on the Post Office. Lanterns, the arrow, "+150" and the dial. "You're watching this flight." in the corner. No controls. | None. |
| 13-celebration-1440 | The HUD is gone. The sleigh sits on the last roof and paper confetti bursts in the sky. | None. |
| 13-celebration-1280 | The same at 1280. | None. |
| 13-celebration-phone | Confetti fills the whole phone screen. The scene takes the full height during the ending, so there is no empty footboard. | None. |
| 14-receipt-1440 | A thermal receipt fed out of a little printer: three gifts with grades and points, flight time, bumps, TOTAL, a line for each crew member, the funniest line in big type, and a SECOND CLASS stamp tilted across the bottom. "Fly again", "Copy link" and "Save picture" are keys on the printer. | None. |
| 14-receipt-1280 | The same receipt at 1280, fully on screen with the stamp clear of the printer slot. | None. |
| 14-receipt-phone | The phone receipt scrolled to the end: headline, footer, the stamp, and the three printer keys on one row. | None. |
| 15-receipt-phone-top | The top of the same phone receipt: SLEIGHWRIGHTS, the flight and date, the first deliveries. | None. |
| 16-receipt-link-phone | A shared receipt link opened on a phone: the same printout read-only, with "Start your own flight", "Copy link" and "Save picture". | None. |
| 17-start-board-1440 | The start screen after a few flights. The kraft board lists the top pairs (all human crews; bot flights never appear). | None. |

Things a judge might still read as template: the dark rounded body of the receipt printer and the flat live-numbers panel in How it works. Neither is a white card or a pill. Every button is a ticket (red, notched, perforated stub) or a stamped kraft label, and every surface is cut paper with a hard offset shadow.
