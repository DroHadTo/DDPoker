# Security and privacy

Keep all player databases, browser data, secrets, logs, operator settings and test output outside source control. Deploy static files only from the published asset list. Never give a browser the full server state. Only the server evaluates hands, grants seats and enforces turns.

Table members see usernames, stacks, actions, shared chat and showdown cards. Account bios, personal notes and unrevealed cards are excluded from other players' views. A profile photo, online status, seasonal listing and using your username on the grand leaderboard are opt-in. The all-time board includes all players by random public alias, with aggregate game count, level, rating and rank. It excludes account IDs, photos, bios, direct messages, private notes, cards and individual match results. Changes to a rating can still be observed. Other players see your username during play. The default avatar is Gary. Use a password and host approval for private games. A five-character room code is an invitation, not a secret. The service rate-limits discovery attempts. Do not publish it.

The public game runs at https://ddcompanion.com/games/DDPoker. The poker session cookie is Secure, HttpOnly, host-only and scoped to /games/DDPoker. The Worker forwards only the poker cookie to the game service. The rest of DDCompanion shares this origin and must be trusted. Existing players from the old address sign in again with the same accounts.

Tournament check-ins record player IDs and timestamps for host succession. The server clears these records on completion or closure. Only the host absence countdown and role changes are shown in the room. A user's private check-in history is never part of the room view.

Sessions use random cookies with a 30-day lifetime. New logins set SameSite=Strict. Signing in on a thirteenth device retires the oldest session. Up to eight live connections per account are supported. Only the canonical website accepts authenticated requests in production. The old Worker homepage redirects to the game. Players can revoke other sessions in Profile. Signing out does not erase the account. Passwords, recovery keys and session identifiers have separate verifiers. Generate a one-time recovery key under Profile and keep it offline. Recovery invalidates other sessions. Do not post credentials, player data or recovery keys in GitHub issues. Use private vulnerability reporting when available.

All live tables, including private and password-protected games, can be watched by signed-in accounts. The watch feed contains table usernames, chip counts, bets, game status, community cards and hands shown at the table. It uses separate watch identifiers and seat labels. Private room names, invitation codes, passwords, account IDs, profile photos, chat, unseen cards, the deck and personal hand labels are excluded. The feed does not grant membership. A viewer may record what is shown.

A voluntary reveal is visible in the table, live feed and table replay. Folded and mucked cards remain private to their owner in player views. Account deletion removes the private results and public leaderboard entry. Past hands can retain usernames and server-side hand records.

The service stores messages, hand histories and reports for play and moderation. They are accessible to the operator. No end-to-end encryption is provided for chat. Optional WebRTC calls may disclose your network address to participants. Do not join calls with people you do not trust.

Operators should restrict database access, monitor free quotas, back up and test restores privately, review retained data, handle deletion requests and appoint moderators by verified player ID only. No account name or first user grants operator privileges. The hosting provider may process IP addresses and operational metadata.

Set DD_MODERATOR_ID privately on the server to the verified account ID of the operator. The default is no moderator. An assigned moderator can review submitted reports in Settings, dismiss reports or suspend and reinstate an account. Never select a moderator from an unverified username.

## Abuse prevention

The server limits sign-in attempts by network and by account. Account counters use short, independent windows for sign-in, recovery and password confirmation. They survive restarts, clear on success and are removed on account deletion. No submitted passwords or network addresses are saved in these counters. A sign-in cooldown leaves ongoing games and account recovery available. Other per-network and per-account budgets are in memory and reset on process restart.

The website checks the browser origin on game API submissions and WebSocket connections. The server validates message types and sizes. A spectator connection receives refresh notices only. Every read checks session validity and table permissions. A game action still needs a valid seat and turn. Chat, account updates, history and game actions have separate limits. These controls reduce abuse but cannot guarantee availability during an outage or a coordinated flood.

## Game integrity

The server authenticates each player and checks the room, seat, turn, hand and permitted action. The browser sends betting decisions. The server owns the shuffle, hole cards, board, blinds, chips, side pots, settlement and ratings. Hosts can manage the room. No host, co-host or player has a stack-edit or refill permission.

Each deal has a private SHA-256 checksum over its initial seats and cards, including the order of future draws. The server checks the reconstructed draw order, all 52 cards and chip balances before committing play. A failed check aborts the transaction. This detects inconsistent state. An operator with permission to change both the server and its data remains trusted. The checksum does not prove shuffle fairness to outside observers.

An account can buy in once per ring table. A seat request and any later approval must both respect the recorded balance. A person with multiple accounts could still take multiple seats. Use passwords, host approval and known participants for private games. Report suspected collusion privately without posting player records or recovery keys.

Deploy only a tested revision. Keep client files pinned to its full commit hash and verify the Worker and asset contents after publishing. Restrict repository write and deployment permissions and use multifactor authentication on operator accounts.
