# TikTok launch cohort

Candidate direct link: https://t.me/Wrestler_clicker_bot/app?startapp=src_tiktok

The server stores `tiktok` only when creating a new account from the exact Telegram-signed `start_param`. The dashboard or report should distinguish:

- **Tagged new accounts:** signed tagged first-touch rows.
- **Tagged accounts with saved gameplay:** those same rows with positive persisted XP. An account is counted once, not once per tap or session. Accepted manual taps and built-in auto-clicker taps are pooled; XP is not a proof of manual input. Merely opening the app, a daily gift, passive business income, and reward or purchase credits without accepted gameplay taps do not count.

Run this read-only aggregate against the Armenian production database only after confirming the production revision and route. Replace the date range with Yerevan account-creation dates (end exclusive).

```sql
WITH interval_days AS (
  SELECT DATE '2026-12-04' AS from_day, DATE '2026-12-05' AS to_day
)
SELECT count(*) AS tagged_new_accounts,
       count(*) FILTER (WHERE u.xp > 0) AS tagged_with_saved_gameplay
FROM public.users AS u CROSS JOIN interval_days AS d
WHERE u.acquisition_source = 'tiktok'
  AND u.created_at >= (d.from_day::timestamp AT TIME ZONE 'Asia/Yerevan')
  AND u.created_at < (d.to_day::timestamp AT TIME ZONE 'Asia/Yerevan');
```

This is a signup cohort with current saved XP, not the time of someone's first play, next-day retention, TikTok views or clicks, or a count of every player TikTok influences. Direct-name searches and ordinary links are untagged, and a forwarded tagged link counts as tagged no matter who shares it. The current tag is channel-wide, not per-video.

Before calling the route live: wait for the purchase/tap preservation fix or account for the undercount risk; confirm the exact URL is clickable in the intended TikTok surface; on an authorized first-time test-only Telegram account verify that the signed launch is tagged before play and a subsequent accepted tap persists after a reopen. Do not count any test-account activity as campaign traffic. Do not deploy this draft or share the route publicly based solely on the local tests.

Run the isolated tests with `node --test tests/acquisition-source.test.js`. They use synthetic signed Telegram data and a database stub; they are not a live Telegram validation.
