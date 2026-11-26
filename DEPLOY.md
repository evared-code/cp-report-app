# Putting the web app online

What you end up with:

| Piece | Where | Needed? |
|---|---|---|
| Web app (`web/`) | GitHub Pages (or any static host) | yes |
| Database, file storage, Google sign-in | Supabase project | yes |
| Rule-based grader | separate project `cp-grader-rule-based`, on a server with HTTPS | yes, for proposals |
| ML grader | separate project `cp-grader-ml`, on a server with HTTPS | optional, once trained |
| Reading handwriting with an LLM | Supabase Edge Function `read-handwriting` | optional |

Without any grader the app still works: lecturers grade everything (grader *Off*).

Before real reports: ethics approval, give each student a submission code, and decide
where the data may live. A cloud Supabase project stores the page images and grades
outside the university; choose the region nearest you (Singapore) and get PDPA/ethics
approval first, or run Supabase self-hosted on a university server (same steps; the
dashboard is on your own server).

---

## 1. Create the Supabase project

1. Sign in at supabase.com → **New project**. Name it, set a database password, choose the region.
2. Wait until it is ready. Open **Project Settings → API** and copy:
   - **Project URL** (`https://<ref>.supabase.co`)
   - **Publishable key** (Project Settings → API Keys, `sb_publishable_...`)

## 2. Create the tables

1. **SQL Editor → New query**. Paste all of `supabase/schema.sql` → **Run**.
2. Add yourself as the first coordinator (use the Google account you will sign in with):
   ```sql
   insert into public.staff(email, name, role) values ('you@gmail.com', 'Your name', 'coordinator');
   ```
   Add the other staff later from the app (**Staff → settings → Staff**).
3. Check **Storage**: a private bucket `reports` exists.

## 3. Turn on Google sign-in

In Google Cloud Console (console.cloud.google.com):

1. Create or pick a project → **APIs & Services → OAuth consent screen**: set it up (External, app name, your email). While testing, add staff emails as test users.
2. **Credentials → Create credentials → OAuth client ID → Web application**.
   - **Authorized JavaScript origins**: your site address (step 5), e.g. `https://<github-user>.github.io`, and `http://localhost:8000` for testing.
   - **Authorized redirect URIs**: `https://<ref>.supabase.co/auth/v1/callback` (copy it from Supabase's Google provider page).
3. Copy the **Client ID** and **Client secret**.

In Supabase:

4. **Authentication → Sign In / Providers → Google**: enable, paste Client ID and secret, **Save**.
5. **Authentication → URL Configuration**:
   - **Site URL**: your site address, e.g. `https://<github-user>.github.io/cp-report-app/`
   - **Redirect URLs**: add the same address and `http://localhost:8000/`.

## 4. Point the web app at your project

Edit `web/config.js`:

```js
window.APP_CONFIG = { supabaseUrl: "https://<ref>.supabase.co", supabasePublishableKey: "sb_publishable_..." };
```

The publishable key is meant to be public; the row-level security in `schema.sql` protects the data.
Never put the **service_role** key in the web app.

Try it on your computer:

```
cd web
python3 -m http.server 8000
```

Open http://localhost:8000 → **Submit** a test report with a made-up code → **Staff** → sign in with Google → open the report.

## 5. Put the site online (GitHub Pages)

1. Create a GitHub repository (private is fine on a paid plan; Pages on a free plan needs a public repo — the code has no secrets).
2. Push this folder to it:
   ```
   cd cp-report-app
   git init && git add . && git commit -m "First version"
   git branch -M main
   git remote add origin https://github.com/<you>/cp-report-app.git
   git push -u origin main
   ```
3. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
   The workflow `.github/workflows/pages.yml` publishes `web/` on every push.
4. The address is shown in **Actions → Deploy web app**, e.g. `https://<you>.github.io/cp-report-app/`.
   Put that exact address in Google (step 3.2, origin without the path) and Supabase (step 3.5).

Other hosts work the same way: upload the files in `web/` (Netlify, Vercel, Cloudflare Pages, or a university web server).

## 6. Reading handwriting with an LLM (optional)

The Edge Function `read-handwriting` takes the page images from Storage, sends them to a
vision LLM, and saves the text. The LLM itself runs elsewhere (a university server, or an
outside service such as OpenAI, Gemini, Anthropic, Hugging Face or Z.ai); it must accept
images and answer at `<address>/chat/completions` (OpenAI-compatible).

1. Put the function on Supabase. Either way works:
   - **GitHub Action (automatic)**: `.github/workflows/functions.yml` deploys it on every push
     that changes `supabase/functions/`, and can be run by hand (Actions → Deploy Edge Function →
     Run workflow). Set it up once:
     1. supabase.com → your account (top right) → **Access Tokens** → **Generate new token**,
        name it `github-actions`, copy it (it is shown once).
     2. GitHub → this repository → **Settings → Secrets and variables → Actions**:
        - *Secrets* → **New repository secret**: `SUPABASE_ACCESS_TOKEN` = the token;
          `SUPABASE_PROJECT_ID` = the `xxxx` in `https://xxxx.supabase.co`.
        - *Variables* → **New repository variable**: `SITE_ORIGIN` = `https://<you>.github.io`.
     3. **Actions → Deploy Edge Function → Run workflow** for the first deploy.
     The token can manage your Supabase projects: keep it only in GitHub secrets, and revoke it
     under Access Tokens if it leaks.
   - **Dashboard (by hand)**: Edge Functions → **Deploy a new function → Via Editor** → paste
     `supabase/functions/read-handwriting/index.ts` → name it `read-handwriting` → Deploy; then
     Edge Functions → **Secrets**: `ALLOWED_ORIGIN` = `https://<you>.github.io`.
2. In the app, the coordinator: **Staff → Grader, LLM and staff settings → LLM connections →
   Add an LLM**: name, where it runs, address (e.g. `https://router.huggingface.co/v1`), a model
   that reads images, tick **reading handwriting** and **Approved** → **Save**.
3. Keys. All are kept encrypted in **Supabase Vault**; the app shows only the last 4 characters
   and nobody can read a key back:
   - each lecturer or TA can save **their own key** under **Staff → My LLM keys**;
   - the coordinator can save a **shared key** on the LLM's settings card for staff without one;
   - the function uses the caller's own key first, then the shared key. (Advanced: a key in a
     Supabase secret named in *Server secret name* is used last.)
4. Open a report → **Read the handwriting with** → choose the LLM → **Read handwriting**.
   Check the text against the pages.

Only approved LLMs can be used, so report pages go only where the ethics approval allows.
Photos only for now; PDFs are refused (ask for photos, or type the text).

## 7. Connect the graders

Each grader is its own project. Put it online first (its README, *Put it online*), then
add it in the app.

1. **Rule-based** (`cp-grader-rule-based`): Render blueprint or a university server.
   Set `ALLOW_ORIGINS` to your site's origin, e.g. `https://<you>.github.io`.
2. In the app: **Staff → Grader, LLM and staff settings → Add a grader service**:
   key `rule_based`, kind Rule-based, its HTTPS address → **Test** (shows name, version
   and case types) → **Add grader** → choose it under **Grader used for proposals**.
3. **ML** (`cp-grader-ml`), once a model is trained on exported lecturer decisions: same
   steps with key `ml`, kind ML. Switching graders changes nothing in the app; every
   proposal keeps the name and version of the grader that made it.

## 8. Training data for the ML grader (optional)

**Staff → Training data for ML graders** (coordinator only):

- add past reports graded on paper, after confirming consent or ethics approval;
- students may also tick an optional box when they submit; only those reports are offered;
- put reports in train or test and **lock the split** before any training (it cannot be undone);
- download `train.csv`, `test.csv` and a manifest for `cp-grader-ml` (see its README).

Training reports never appear in **Status**, and cannot be released.

## 9. Check before students use it

- [ ] A test submission appears under **Staff**, and its page images open.
- [ ] **Ask the grader** gives a proposal for every part that has text (the grader service answers).
- [ ] A Google account that is not on the staff list cannot see anything.
- [ ] A TA can type text and ask the grader, but cannot save levels or release.
- [ ] **Status** with a code shows nothing until a lecturer releases the grade.
- [ ] The PDF downloads and Thai comments look right.
- [ ] Students were given their submission codes and told not to write patient names or HN.
- [ ] Ethics approval is in place for real reports.

## If something goes wrong

- *Google says redirect_uri_mismatch*: the redirect URI in Google must be exactly `https://<ref>.supabase.co/auth/v1/callback`.
- *Back on the site but not signed in*: the site address is missing from Supabase **Redirect URLs**.
- *“not on the staff list”*: add the exact Google email to `public.staff`.
- *Upload fails*: the file is over 15 MB or not JPG/PNG/WEBP/PDF.
- *Cannot reach the grader*: the service is asleep (free Render plan: wait a minute and try again), not on HTTPS, or its `ALLOW_ORIGINS` does not include the site address.
