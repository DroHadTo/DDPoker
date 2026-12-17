# DDPoker

A free multiplayer poker lounge for play chips. Chips have no cash value. There are no purchases, subscriptions or upgrades.

[Play DDPoker](https://ddcompanion.com/games/DDPoker) · [Privacy and security](SECURITY.md) · [Rights and attribution](NOTICE.md)

The code is publicly visible for inspection. All rights to original code, brand and artwork are reserved. No reuse license is granted.

## Invitations and player records

Share the link from **Invite friends**, for example `https://ddcompanion.com/games/ddpoker/A7K3M`. The code combines five random letters and digits. The lobby accepts the link or the code. Invitations open the game, keep the room selection through sign-in, and respect room passwords, club membership and seat approval. Older links still work. Short codes are easy to share and should be treated as public identifiers. Use approval and a password for private games.

[Grand leaderboard](https://ddcompanion.com/games/DDPoker#leaderboard) is public. It shows rank, alias, skill level, result count and rating. Players can opt in to using their username via **Profile**. The monthly public tournament list is a separate opt-in feature. In **Statistics**, each player can review private results, placement history, achievements and rating changes. A recovery key can be generated in **Profile**. Store it privately before you lose access.

- Every player starts at 1,000. Each completed tournament contributes one finish, including private events. Each regular hand counts separately by net chips, with equal finishes sharing a place.
- Each result is compared with every other human in that game using their starting Elo ratings. The average difference between actual and expected outcomes is multiplied by 40 in tournaments or 8 in a regular hand and rounded. A tie is half a win. Bot-only practice contributes to personal results and leaves ratings unchanged.
- Skill is provisional before five rated games, then Bronze below 1,000, Silver from 1,000, Gold from 1,100, Platinum from 1,200 and Diamond from 1,350. These are entertainment ratings. Private play, repeated opponents and small samples can affect them.
- Existing archived hands and completed tournaments are imported once. An unfinished tournament earns its rating only when it ends.

## Live games and hand strength

Signed-in players can open **Watch live** in the lobby and choose a public or private game. The feed shows table usernames, stacks, bets, the community cards and hands turned face up. Spectators can switch tournament tables. Watching grants no seat, invitation, chat, replay or host privileges. Private tables restrict participation. Their lobby listing uses a separate watch identifier and hides the room name and invitation code.

From the flop through the river, your hand label shows the best hand you can make with the current board. Each board is evaluated separately. In Omaha this uses exactly two pocket cards and three community cards. The label makes no prediction about opponents.

Percentages appear only during a face-up all-in with betting closed and cards still to come. They estimate the share of the main pot, including ties, split boards and qualifying low hands. Side pots and odd chips are excluded. Before the flop, ≈ marks 4,000 simulated boards. From the flop on, the browser counts every possible remaining runout using only exposed cards. The server deals each remaining street five seconds apart. A showdown stays visible for 20 seconds and a hand won by folds for 15, so every revealed hand and payout can be read before the next deal. A host can lengthen the hold up to two minutes. Tap a winning amount for details, including returned bets.

## What other players see

At an all-in showdown every live hand is tabled. In other contested showdowns, the final river aggressor shows first, or the first live seat left of the dealer on a checked river. All pot winners show, including side and split pots. Other live players can show or muck. When everyone else folds, the winner can keep their cards private. Folded hands stay hidden. The house rules follow [Poker TDA rules 13–19](https://www.pokertda.com/view-poker-tda-rules/) with automated tabling and settlement.

**Show cards** reveals the entire hand to the table, live viewers and players reviewing the replay. **Muck** keeps it private. Doing nothing also keeps optional cards private. Tap your cards or the board to enlarge them.

## Table chips

Each ring table allows one initial buy-in per account within the table's starting limits. Nobody can edit a stack or refill it. Leave a seat and the server sets aside your remaining chips for that table, even if they fall outside the initial limits. Returning restores exactly that amount. If you run out, start or join another game. At older tables, a previous exit without a recorded balance also requires a new game. Add practice bots before the first deal. Each bot has a difficulty of Easy, Medium or Hard. Easy plays loose and passive, Medium uses balanced ranges with some position and bluffing, and Hard plays tight-aggressive with pot-odds and draw awareness. The host picks the tier when adding a bot and can change it until the first deal; a bot without a stored tier plays Medium. Every tier sees only its own hole cards and the public table, never another hand or the undealt deck.

## Tournaments

Choose **Tournaments → New tournament**. Select the maximum number of players and seats per table. Multi-table events support up to 100 players and 3–10 seats per table. A two-seat heads-up freezeout is also available through Create Table with a two-player field. Invite players and resolve requests, then choose **Start tournament**.

The blind countdown shows the next level and freezes during breaks. New blinds apply at the next deal. The tournament form and every Create Table form include the blind schedule editor directly, with no hidden toggle: per-level small blind, big blind, optional ante and a level length in minutes, hands or both, plus add, duplicate, delete, reorder and presets. A schedule built here replaces the old doubling timer. Each level ends on whichever bound is reached first and the last level repeats until one player holds every chip. Seats are shuffled at the first deal. All tables play one hand each per round. At the end of each round, the server combines tables whenever the remaining players fit and balances table sizes to within one player. Chips and time banks travel with the player. Use the trophy to see standings, moves and results. Entries lock at the start. A disconnected player's clock continues and the server checks or folds on timeout. A player can rejoin through the same invitation or My Tables.

### Tournament hosts

The creator hosts that event. For 14 players choose a field of at least 14 and 10 seats per table. Share one invitation. Everyone signs in, joins the same tournament and starts at one of two tables of seven. The tables combine between rounds once ten or fewer players remain.

- Open **Table options → Manage hosts**. Select a player, then **Make co-host** to let them approve or decline entries, start play and pause or resume. Only the current host can assign roles. Multiple co-hosts are allowed.
- Use **Transfer host** to hand over immediately, including mid-hand or after elimination. This passes the role without moving chips or changing anyone's seat. An eliminated host can watch and continue managing the event.
- If the host stops checking in for 90 seconds, a connected co-host takes priority, followed by the longest-connected active player. Keep the tournament open in the foreground. Putting a phone to sleep can interrupt check-ins. If nobody qualifies, the server waits for an eligible player to reconnect.
- Hands and clocks continue without the host. A deliberate pause applies after the current hands and stays in place until a host or co-host resumes. Returning after a handoff does not restore the old role.
- Host controls apply only within that event. They never grant access to hidden cards, private profiles, deck order, stack edits or results changes.

Monthly UTC standings count public freezeouts with at least four players and no bots. One point per opponent outlasted and five bonus points for first place. Listing your rank is optional. Rankings are for entertainment, with no prizes.

## Local play on Windows

1. Extract the ZIP to a folder you can write to. Keep the entire DDPoker folder together.
2. With Node.js 24 or newer installed, double-click **Start DDPoker.cmd**. No package installation is required. If the local server is already running, skip this step.
3. Open [DDPoker on this computer](http://127.0.0.1:4173). Keep the server window open while you play. Press Ctrl+C in that window to stop a manually launched server.
4. Choose **Create account**. Pick a username and a password you do not use elsewhere. Gary appears automatically if you skip the photo. You can change your picture and bio in your profile. Leave all seats before changing your username.
5. Try **Practice with bots** in the empty public lobby. To set your own rules, choose **Create table**, add at least one opponent with **Add bot**, then select **Start game**.

For a second human player, use a different browser or a private window on the same computer. Open the table invitation in that window and create a separate account. If host approval is enabled, accept the request in the host window.

## Host a game

- Start with six seats, 5/10 blinds and 1,000 chips. Choose a private table to share by invitation, or list it in the local public lobby. A table password and host approval are optional.
- Choose No-Limit Texas Hold’em, Pot-Limit Omaha or Omaha Hi-Lo. Omaha requires exactly two hole cards and three board cards. The low hand in Hi-Lo needs five distinct ranks of eight or lower, with aces low.
- Set the action timer and time bank. Optional settings include antes, straddles, bomb pots, double boards and running it twice. Build the blind schedule with **Add level**, **Duplicate** or a preset, and remove or reorder any level. Leave both minutes and hands at zero only on the last level. The table shows the current level, the next level and the time or hands left, and the timer icon opens the whole schedule.
- A showdown holds the table longer than a hand won by folds so every revealed hand, its rank and its best five stay readable. The player's own cards remain visible during the result, and the winning five on the board is highlighted. Optional settings lengthen the hold or table every showdown hand. The history button keeps a hand log that survives the next deal, with payouts, revealed hands and the action sequence.
- In a ring game, use the host controls between hands to manage players, transfer hosting or close the table. Review the ledger and export it as CSV. Hand history lets you step through past hands.
- Chat docks beside the table on wide screens and below it on phones, so cards, the pot and the action stay visible while typing. Voice and camera are optional and require browser permission. Direct peer connections can fail across different networks. There is no relay service.

## Local data and testing

The local launcher binds to 127.0.0.1. Only this computer can open it, including tables marked public. A link containing that address will not reach the game from another phone or computer.

The server stores accounts, sessions, game state, messages, reports and hands in the **data** folder beside server.js. Keep that folder private. Stop the server before backing up the entire folder. The ZIP contains no player data. Create a recovery key in Profile and save it privately. Using it resets your password and signs out every device.

To run from a terminal in this folder, use `node server.js`. Run `npm test` (or `npm.cmd test` in PowerShell) for the engine and multiplayer session tests. The tests use temporary storage.

The edge build uses a Cloudflare Worker and a SQLite-backed Durable Object scoped to the DDPoker community. The worker serves a fixed list of public assets pinned to the deployed Git revision. Public and local accounts are independent. The hosted version depends on provider quotas and network availability. For a free service, avoid any paid plan or usage upgrades.

The visual theme uses the supplied Doginal Dogs art and Gary avatar. Bundled Lucide icon licensing is in LUCIDE-LICENSE.txt.
