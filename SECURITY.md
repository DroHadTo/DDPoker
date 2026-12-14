# Security and privacy

Keep all player databases, browser data, secrets, logs, operator settings and test output outside source control. Deploy static files only from the published asset list. Never give a browser the full server state. Only the server evaluates hands, grants seats and enforces turns.

Table members see usernames, stacks, actions, shared chat and showdown cards. Account bios, personal notes and unrevealed cards are excluded from other players' views. A profile photo, online status and ranking are opt-in. The default avatar is Gary. Use a password and host approval for private games. A room link is an invitation. Do not publish it.

The public game runs at https://ddcompanion.com/games/DDPoker. The poker session cookie is Secure, HttpOnly, host-only and scoped to /games/DDPoker. The Worker forwards only the poker cookie to the game service. The rest of DDCompanion shares this origin and must be trusted. Existing players from the old address sign in again with the same accounts.

Tournament check-ins record player IDs and timestamps for host succession. The server clears these records on completion or closure. Only the host absence countdown and role changes are shown in the room. A user's private check-in history is never part of the room view.

Sessions use random, expiring cookies. Passwords, recovery keys and session identifiers have separate verifiers. Generate a one-time recovery key under Profile and keep it offline. Recovery invalidates other sessions. Do not post credentials, player data or recovery keys in GitHub issues. Use private vulnerability reporting when available.

The service stores messages, hand histories and reports for play and moderation. They are accessible to the operator. No end-to-end encryption is provided for chat. Optional WebRTC calls may disclose your network address to participants. Do not join calls with people you do not trust.

Operators should restrict database access, monitor free quotas, back up and test restores privately, review retained data, handle deletion requests and appoint moderators by verified player ID only. No account name or first user grants operator privileges. The hosting provider may process IP addresses and operational metadata.

Set DD_MODERATOR_ID privately on the server to the verified account ID of the operator. The default is no moderator. An assigned moderator can review submitted reports in Settings, dismiss reports or suspend and reinstate an account. Never select a moderator from an unverified username.
