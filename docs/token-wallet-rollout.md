# Wallet integration: release gate
This draft mounts the new interface inside the existing Profile and Withdrawal screens. The game's existing withdrawal and history remain unchanged until an authenticated load explicitly returns `features.tokenWallet: true`. No server code enables that flag today. The in-game Help view states the required manual taps; the Withdrawal screen has an immediately visible Help link, not a progress counter.

The UI expects authenticated actions `tokenWalletStatus`, `tokenExchange`, and `tokenRequestWithdrawal`. Each success returns `ok`, `enabled`, `exchangeableTokens`, `tokenBalance`, `milliDram`, `canRequest`, and `pending`. Mutations carry an idempotency key only. The server must use an authenticated, explicitly enrolled player ID, never client-provided amounts or a client flag. Keep withdrawals disabled until a secure payout destination exists. No card details belong in the new client flow or in notifications.

Do not enable the flag until:
- The user confirms scope of cashable coin sources, treatment of existing balances, and payout rounding supported by the payment rail. The confirmed minimum is 2,500 AMD.
- A separate server-accepted manual tap counter exists. The current saved XP pools manual and auto-clicker taps; it cannot be backfilled as manual activity. Never accept a client manual count as proof of payable activity.
- Coin debit, token credit, reserve, and settlement are transactional and idempotent. Rejection releases the reserve without resetting progress. Success clears the cycle only after payment confirmation. Prevent double-use of balances with legacy routes. Test concurrent actions and retry outcomes with synthetic accounts before enabling.
- The separately tracked existing balances and payout requests are preserved. Check that purchased or chance-derived coins cannot enter the new cash path without an explicit policy and compliance review.

The ledger/service modules implement the policy and transactional contract for a future persistence adapter; no API routes, production database transaction adapter, or payment provider are connected. Tests cover same-key retry and competing operations on an isolated serialized transaction store, not concurrency in production Postgres. The trusted-ingest method is deliberately not exposed to web clients.
