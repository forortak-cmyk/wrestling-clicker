# Wrestling Clicker cashier — release and rollback

**Decision: NO-GO until a distinct staged game passes.** Do not set a production toggle or merge a preview as a substitute for working payouts.

Confirmed: 1,000 eligible coins = 1 token, 1 token = 0.025 AMD, minimum 100,000 tokens = 2,500 AMD, and the latest explicit requirement is 100,000 accepted manual taps per paid cycle. Put exchange in Profile and the exact tap threshold in visible Help. Preserve legacy balances and requests. No existing XP, purchased coins or random rewards may be retroactively made cashable. The exact new cashable source and funding budget must be approved before enrolling real players.

## Gate 1: isolated environment
- Separate Supabase project with synthetic seed and a separate signed Telegram test account. Scope the Vercel Preview to that project alone. Existing live project has no branch configured.
- Apply the checked SQL only in that environment; verify browser users cannot execute wallet or admin functions. Link the preview feature flags there only.
- Define what makes claimed manual play eligible after anti-abuse review. Currently telemetry distinguishes the built-in auto-clicker but does not prove a player is human. Do not let the client credit the payable ledger.

## Gate 2: money movement
- Use an operator-approved, verified payout destination system. Prefer a provider reference mapped to the verified player and currency, without collecting or sending raw card numbers through Telegram. A private manual workflow can use an independently verified payout reference; the operator must execute and verify the transfer outside the preview.
- The server must bind a request to the verified destination, exact amount, and one idempotency key. Preserve the reserve while status is uncertain. An operator should record a real transfer reference once, never just click “paid” to make the test pass.
- Before onboarding, check payout-provider and age/account eligibility, applicable disclosures, cost per withdrawal, and funding as if every eligible player redeems. Do not create paid services or make financial transfers during testing.

## Gate 3: proofs before release
- In Telegram on a synthetic account: test manual and auto taps, reload, exchange, blocked at 99,999 accepted manual taps, exactly one 2,500 AMD request at the minimum, two concurrent requests, retry after response loss, and transaction verification.
- From an unrelated account: no operator queue or other user's record. From the authorized operator: test acceptance, rejection, returning the reserve, and the next-cycle reset only after confirmed settlement. Verify old flow/history unaffected.
- Keep the old flow active until these pass. Use a server-controlled allowlist for a first monitored cohort. If the queue or reconciliation breaks, close new registrations and requests; never simply hide or delete existing liabilities. Record an audit-safe roll-forward or revert the UI via deployment while retaining ledger rows for settlement.
