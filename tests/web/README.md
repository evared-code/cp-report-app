UI test helper: `fake_supabase.js` is an in-memory stand-in for supabase-js.
Copy `app/web` to a folder, replace `lib/supabase.js` with this file in index.html,
set any values in config.js, serve it, and drive it with a browser (e.g. Playwright).
It is for testing the page logic only; it does not enforce row-level security
(that is tested in SQL against Postgres).
