---
name: browser-testing
description: Test or regression-test the local Haya apps (create, collect, collaborate) in a real browser, on either the old haysto-v2 stack or the new haya-poc monorepo stack. Use whenever the user asks to check, test, verify, smoke-test or regression-test something "in the browser", on admin/dashboard/partner.haya-local.dev, or to check a branch/PR doesn't break the UI. Contains how to tell which stack is running and drive it, local login accounts for every role, customers mapped to cases, partner logins, the chrome-devtools workflow, techniques for faking API errors, and known environment quirks.
---

# Haya local browser testing

Local Docker stacks only. Everything below is test data, fine to use freely, unless the anonymised database is in use (see below).

## Which stack?

There are two local stacks. They serve the same hostnames on the same ports, so **only one can run at a time**.

| | Old stack | Monorepo |
|---|---|---|
| Code | `~/code/haysto-v2` (separate `haysto-v2-*` repos) | `~/code/haya-poc` (one repo: `services/`, `packages/js/lib_shared/`) |
| Compose project | `haysto-v2` (containers `haysto-v2-haysto-create-1`, ...) | `haya` (containers `haya-create-1`, ...) |
| Driven by | the **haysto-v2** MCP server (`haysto_*` tools) | the **haya** MCP server (`haya_*` tools), or `make` and `docker compose` in the checkout |

Each MCP server can be switched on or off in `/mcp`. If a tool you need is missing, the user may have that server switched off: ask, rather than falling back to raw commands for the wrong stack.

1. **Check what's running:** `haya_status` (monorepo) shows the checkout, its containers, and any clashing stack. Or `docker compose ls`: the project name (`haysto-v2` or `haya`) says which stack is up.
2. **Match the task:** test the stack that holds the code being tested. Work in a monorepo checkout means the monorepo; a branch in a `haysto-v2-*` repo means the old stack. If it's unclear, ask.
3. **Switching:** stop the running stack before starting the other (old: `haysto_down`; monorepo: `haya_down`). `haya_up` refuses to start while the old stack, or another checkout's stack, is running. Restarting containers is fine; ask before switching if the user might be using the other stack.

### Old stack (haysto-v2 server)

- **Status, start, stop:** `haysto_status`, `haysto_up`, `haysto_wait_healthy`, `haysto_down`, `haysto_restart`.
- **API commands and tinker:** `haysto_exec_api`. **Seeding:** `haysto_api_seed` (non-destructive seeders).
- **Logs:** `haysto_logs`, or from `~/code/haysto-v2`: `docker compose -f docker-compose.yml -f docker-compose.local.yml logs --no-color --since 30m haysto-create` (also `haysto-collect`, `haysto-collaborate`, `haysto-api`).

### Monorepo (haya server)

The haya server works on the monorepo checkout that contains the session's working directory (any clone or worktree), found by `infra/compose.yml`, `.moon/workspace.yml` and `Makefile`. Outside a checkout its tools return an error.

- **Status:** `haya_status`. A healthy stack has 10 services running: api, create, collect, collaborate, supervisor, mysql, redis, mail, seaweedfs and nginx (the `install` service exits after running). If only some are up, the apps can't be reached: run `haya_up`.
- **Start, stop:** `haya_up` (waits until the apps answer), `haya_down`, `haya_restart`, `haya_wait_healthy`. These run `make up`/`down`/`restart`, which include the root `.env` and fail if it's missing. Never read or print `.env`.
- **API commands and tinker:** `haya_exec_api` with `php artisan tinker --execute='...'`.
- **Seeding:** `haya_seed` (case, cases, deployment-safe, fact-find, permissions). A full drop and re-seed (`make fresh`, run from the checkout) has no tool, on purpose: it's a last resort.
- **Logs:** `haya_logs` (api, create, collect, collaborate, supervisor, nginx, mysql, redis, mail, seaweedfs).
- **Checks:** `haya_check` (`make check`) or `haya_moon` for any Moon task. Both start the `install` service first (pnpm install, about 30 s).
- **Without the MCP server**, from the checkout: `docker compose --project-directory . -f infra/compose.yml` (or `make dc` to print it; written as `dc` below) with `ps`, `logs` or `exec -T api ...`, and `make up`/`down`. Ready check: `curl -sk -o /dev/null -w "%{http_code}" https://admin.haya-local.dev/auth/login` returns 200, and `https://api.haya-local.dev/sanctum/csrf-cookie` returns 204.

**Anonymised database:** the monorepo can point the API at `seeded-mysql`, an anonymised copy of real data (set by `API_DB_HOST=seeded-mysql` in `.env`, with the `seeded-db` profile). If `haya_status` (or `dc ps`) shows `seeded-mysql` running, assume the API may be using it:

- The test accounts below may not exist; look users up instead (see "Finding test data").
- Treat its records as customer data: don't copy names, emails or financial details into reports, notes, fixtures or screenshots kept in the repo.
- Ask the user before changing data in it.

## Apps

| App | URL | Who logs in |
|---|---|---|
| create (staff) | https://admin.haya-local.dev | staff roles |
| collect (customer) | https://dashboard.haya-local.dev | customers |
| collaborate (partner) | https://partner.haya-local.dev | partners (staff can log in but see empty pages) |
| API | https://api.haya-local.dev | — |
| mail catcher (MailDev) | https://mail.haya-local.dev, API at `/api/email` (see "Reading emails") | — |

## Logins — password for all of these is `password`

Both stacks are seeded by the same API seeders, so the named accounts match. Faker-generated records (customer emails, extended-seeder team leaders) change on every re-seed, so look those up rather than trusting an ID or email below. Checked against the monorepo database on 23 November 2026.

**Staff (create):** role: email (user id)
- super_admin: `super.admin@haysto.com` (1). The default; sees everything, single account, no partners.
- admin: `admin@haysto.com` (8). Its contact is named "Pete Andrew", which is the name the UI shows.
- Mortgage Expert (mortgage_seller_staff): `mortgage@haysto.com` (20), `mortgage.expert@haysto.com` (21). Old stack only: `evan.parry@haysto.com` (19).
- Mortgage Advisor (mortgage_staff): `advisor@haysto.com` (14), `mortgage.advisor@haysto.com` (15)
- MA with training NOT completed: `training@haysto.com` (18). The only one; use for the training-cases view and training gates.
- PAM (pre_app_staff): `pre_app@haysto.com` (27), `pre_app.manager@haysto.com` (28)
- Case Manager: `case@haysto.com` (23), `case.manager@haysto.com` (24)
- Case Administrator: `case.administrator@haysto.com` (34)
- Insurance Specialist: `insurance@haysto.com` (11), `insurance.specialist@haysto.com` (12)
- Underwriter: `underwriter@haysto.com` (31)
- Customer Support: `support@haysto.com` (25)
- Compliance: `compliance@haysto.com` (30)
- HLP partner (hlp_partner): `hlp@haysto.com` (29)
- **Team leaders:** vary per seed (for example `is.haysto.haysto.1@haysto.com` and `ma.haysto.cmf.1@haysto.com` in the monorepo). Look them up with the team-leader query in "Finding test data".

Super admin skips many permission and role branches. When a change touches role, permission, training or "my cases" logic, also test with a non-admin role from the list.

**Customers (collect):** email → case id
- `james.phillips+client@haysto.com` → case 2 (messages, pending mortgage status-change request). There's no XSS test data in the monorepo's seeders or database (checked 23 November 2026); store a payload for the test and restore it afterwards
- `joao.matos+client@haysto.com` → case 1
- `dave.phillips+client@haysto.com` → case 3. In the monorepo seed it **has** a `first_login_at` (every seeded customer does), so it doesn't show onboarding. To see onboarding, clear it and restore it afterwards: `DB::table("users")->where("email","dave.phillips+client@haysto.com")->update(["first_login_at"=>null]);`
- Faker customers, by case (emails change on every re-seed; look up with the customer → case query):
  - case 24: documents awaiting approval, good for the document viewer and Approve/Reject (monorepo: `abbie28@example.org`; old stack: `luke.clarke@example.org`). Its 11 seeded document requests belong to random contacts who aren't on the case, so collect's badge says 11 while the page says "Nothing to upload". To test a customer upload, create a request in create (`/cases/24/documents/customer/request`) first. It also has a conveyancing quote (Jones Ltd).
  - case 32 (monorepo: `reynolds.muhammad@example.com`; old: `holmes.lilly@example.net`)
  - case 21 (monorepo: `zmorgan@example.org`; old: `bethany44@example.org`)

**Partners (collaborate)**
- `matt.dobson+partner@checkmyfile.com` (85) → Checkmyfile. **Use this one**: it has a metrics config, so analytics and loss analysis render. Logging in lands on `/analytics`.
- `super.admin+partner@haysto.com` (84) → Haysto. Logs in, but `haysto` has no entry in create's `assets/partners/data/partner-metrics.ts`, so pages are empty by design.
- `PartnerSeeder` creates partner users with an empty password. Ids 84 and 85 were set to `password` by hand, and a re-seed reverts this. If their login fails with "credentials do not match", re-set them (local DB only):
  ```
  php artisan tinker --execute='use Illuminate\Support\Facades\{DB,Hash}; DB::table("users")->whereIn("id",[84,85])->update(["password"=>Hash::make("password")]);'
  ```
  Other partner users (86–90: experian, picnic, oaknorth, persimmon, charleschurch) still have empty passwords; set them the same way if needed.
- Factory partner users (such as `florence.cook@example.net`) accept `password` but have no partners, so their pages are empty.

**Auth test user (monorepo):** `migration.auth@haysto.com` (436, case manager, home app create), made for the shared-layer migration's auth scenarios (password reset, magic link, 2FA, email verification), so those flows don't change the seeded accounts. A re-seed removes it. Create it if it's missing, and reset it after a flow (password `password`, no 2FA, verified):

```
php artisan tinker --execute='use App\Models\User; use Database\Seeders\UsersTableSeeder; User::where("email","migration.auth@haysto.com")->first() ?? UsersTableSeeder::createUserFromData(["first_name"=>"Migration","last_name"=>"Auth (CM)","email"=>"migration.auth@haysto.com","role"=>"case_manager_staff"]);'
php artisan tinker --execute='use Illuminate\Support\Facades\Hash; App\Models\User::where("email","migration.auth@haysto.com")->first()->forceFill(["password"=>Hash::make("password"),"two_factor_secret"=>null,"two_factor_recovery_codes"=>null,"two_factor_confirmed_at"=>null,"email_verified_at"=>now()])->save();'
```

**Test case (monorepo):** case 96 ("Migration Transfer"), a factory case kept for checks that change a case (stage and status changes, applicants, transfers, CX duties, bookings). Its customer is user 437 (`adams.danielle@example.com`, faker data, password `password`, verified, onboarding done). Its primary applicant is contact 749 (`migration.transfer@example.com`, no user). A re-seed removes it; recreate it with `App\Models\CaseModel::factory()->create()`. Details are in `tools/migration/before/README.md` in the checkout.

**Account switcher:** no seeded user has a second account, but one is easy to make. The API treats staff accounts whose emails differ only by a `+suffix` as one person's (`AccountSwitchService`, verified staff only). Create `migration.auth+switch@haysto.com` with `UsersTableSeeder::createUserFromData` (any staff role), set its password and `email_verified_at`, and log in as `migration.auth@haysto.com`: the header menu gains "Account Switcher". To delete the extra user afterwards, also delete its rota (`rotas.user_id`) and its contact, which reference it.

## Browser workflow (chrome-devtools MCP)

1. **Start:** `list_pages`. If it errors that the profile at `~/.cache/chrome-devtools-mcp/chrome-profile` is already in use, ask the user to close the other DevTools Chrome instance. Never kill it yourself.
2. **Sessions:** cookies are shared across `*.haya-local.dev`, so logging in or out on one app affects the others. Test each app or role in its own `new_page` with `isolatedContext: "<name>"` (such as `"create"`, `"collect"`, `"collaborate"`, `"ma"`). A new context has a cold cache, so expect the reload quirk below.
3. **Log in:** go to `/auth/login`, `take_snapshot`, `fill` Email and Password, click "Sign in". Or fill FormKit inputs from `evaluate_script`: set `input.value`, then dispatch `new Event('input', { bubbles: true })`. Pre-login console 419/401 errors are normal.
4. **Per page:** `navigate_page`, then wait about 6–10 s (an `evaluate_script` that sleeps, then returns `location.href` plus the `main` innerText), then `list_console_messages` with `types: ["error"]`. Check warnings separately, because Vue warnings are noisy (see below). Keep `evaluate_script` results small: return slices of text, not whole lists or response bodies, and don't return tokens.
5. **Checking a feature:** read `document.body.innerText` or target elements with `evaluate_script`. Use `take_screenshot` (jpeg, quality ~45) for visual checks. Modals are `[role=dialog]`. Nuxt state such as the current user: `document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$nuxt.payload.state['$suser']`. Client-side navigation: `document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$router.push('/path')`.
6. **Changing local data is fine:** submit, approve, delete and send as a test needs. Never touch production or live third-party services, and never use real customer details.
   - **But keep the database usable.** Dropping and re-seeding the database (`make fresh`) is a last resort, not a routine step, because it's slow. Prefer data that tests can share and re-run against.
   - **Missing data is never a reason to skip a test.** If a check needs data the seed doesn't have (a document request, a customer upload, a transfer request, a booking, a fee being chased, a user with a permission or setting), create it and run the check. Leave it in place afterwards unless it causes a problem (see "Clean up only what causes problems"). Prefer the app's own UI or API, which is closest to real use, and tinker otherwise. Only a live third-party call or something that only exists deployed is a reason not to run a check, and even then run everything up to that call (see "Seed and config facts" below).
   - **Seeding data for a test:** create new, self-contained records (a new case, user or document) rather than changing the shared ones listed above, or use the test case. Don't leave half-created records, and don't break records other tests rely on, such as by changing a seeded account's password, role or case status. If you must change a shared record (a permission, a setting), save the old value first and put it back.
   - **Writes have side effects:** a booking, a document request, an upload or an approval also creates messages, CX duties, activity entries and notifications. Look for rows created since the test started (`created_at`) on the case, so you know what the test left behind.
   - **Clean up only what causes problems.** Test data can stay. Delete or revert it only when leaving it would break a page or flow, change a shared account or record other tests rely on (put those back), or make a later check misleading. When you do delete, delete properly: the inbox loads soft-deleted messages (`withTrashed()`), so a soft-deleted message whose booking or document request group is gone makes the conversation return 500. Delete such messages for good once no `case_last_contacts` row references them, or leave the whole set (message and its record) in place.
   - **Destructive actions** (deleting, status changes, approvals): do them on records created for the test, not on the documented test accounts and cases.
   - **Side effects on shared accounts:** some flows write to the account even when abandoned. Starting collect's 2FA setup writes an unconfirmed 2FA secret (not enforced, because Fortify runs with `confirm: true`). Clear it afterwards: `DB::table("users")->where("email","<email>")->whereNull("two_factor_confirmed_at")->update(["two_factor_secret"=>null,"two_factor_recovery_codes"=>null]);`
   - **Note what you created or changed**, such as the IDs and how they were made, so they can be reused, and say in the report what was kept and what was removed.
7. **Logout check:** a good test for auth-state changes. It should land on `/auth/login?redirect=…` without errors.

## Techniques

**Catching toasts:** toasts (vue-toastification, `.Vue-Toastification__toast`, type in the `toast--<type>` class) disappear after a few seconds, so a check made 8 s later finds nothing. Record them as they appear, with an observer, installed with `evaluate_script` before the action, or in an `initScript` for page loads:

```js
window.__toasts = [];
new MutationObserver(() => {
  document.querySelectorAll('.Vue-Toastification__toast:not([data-seen])').forEach(toast => {
    toast.setAttribute('data-seen', '1');
    window.__toasts.push({ type: (toast.className.match(/toast--(\w+)/) || [])[1], text: toast.innerText });
  });
}).observe(document, { childList: true, subtree: true });
```

**Faking an API response:** to see how the app handles a status the local API won't produce on demand (400, 403, 409, 5xx), pass an `initScript` to `navigate_page` that replaces `window.fetch` before the app starts. ofetch calls `globalThis.fetch` on every request, so it uses the replacement. The script applies to that navigation only.

```js
(() => {
  const status = 500;
  const match = '/cases/all?'; // part of the request URL to fake
  const original = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (url.includes(match)) {
      return Promise.resolve(new Response(JSON.stringify({ message: 'Test message' }), { status, headers: { 'Content-Type': 'application/json' } }));
    }
    return original.apply(this, arguments);
  };
})();
```

**Network conditions:** `emulate` with `networkConditions: "Offline"` (connection errors) or `"Slow 3G"` (to keep requests in flight, for example to test aborts). Each `emulate` call replaces the previous settings; call it with no settings to reset. A route whose page code hasn't been loaded yet can't be opened offline, so visit it online first.

**Expired session:** set `sessionStorage.api_token` to an invalid value, then navigate client-side. The next request gets a 401.

**Reading emails:** the API's mail (password reset, magic links, verification) goes to MailDev. The monorepo runs MailDev 3, whose API is under `/api`: `curl -sk https://mail.haya-local.dev/api/email` lists messages (newest last, each with `id`, `subject`, `to`, `html`, `text`), and `/api/email/<id>` returns one. The old `/email` path returns 404 there. The old stack's image isn't pinned, so try `/api/email` first and fall back to `/email`. Mail is sent through the queue, so allow a few seconds. Links in `html` contain `&amp;`, so unescape them before following:

```
curl -sk https://mail.haya-local.dev/api/email | python3 -I -c "
import json,sys,re,html
for m in json.load(sys.stdin)[-3:]:
    print(m['id'], m['to'][0]['address'], m['subject'])
    for link in sorted(set(re.findall(r'https?://[^\s\"<>]+', m.get('html') or ''))):
        if 'haya-local' in link: print('   ', html.unescape(link))"
```

Magic links and verification emails link to `https://auth.haya-local.dev/magiclink/...`, which redirects to the user's home app at `/auth/token?redirect=...&token=...`. Reset emails link straight to `/auth/login/reset-password?token=...&email=...`.

**2FA codes:** after a user has set up 2FA, get the current code from their stored secret. A code lasts 30 s; the second value printed is the seconds into the window, so get a new one past about 50.

```
php artisan tinker --execute='$u = App\Models\User::where("email","<email>")->first(); echo app(PragmaRX\Google2FA\Google2FA::class)->getCurrentOtp(decrypt($u->two_factor_secret)), " ", now()->format("s"), "\n";'
```

A recovery code: `json_decode(decrypt($u->two_factor_recovery_codes), true)[0]`. Fill the six digit boxes from `evaluate_script` (each `input[aria-label^="Digit"]`: set `value`, dispatch `input`). The setup form (create `/auth/2fa-setup`, collect `/auth/two-factor/setup`) submits once six digits are in; the login challenge page (`/auth/two-factor/confirm`) needs its "Confirm" button.

**Typing into FormKit inputs:** currency, date, time and textarea inputs don't all react to a scripted `input` event. Focus the input with `evaluate_script`, then use `type_text` (real key presses). Dropdowns (`.formkit-selector`) open with mousedown, mouseup and click, or an `ArrowDown` keydown, and their options are `[role=option]` inside the input's `.formkit-outer`. The auto-height textarea keeps its inline `height: 56px`; read `getComputedStyle(...).height`.

**Adding files to a FilePond drop zone:** set the hidden input's files and dispatch `change`. A small valid PDF can be built in the page as a string (header, catalog, pages, page, contents stream, xref, trailer):

```js
const input = document.querySelector('.filepond--root input[type=file]');
const transfer = new DataTransfer();
transfer.items.add(new File([pdfString], 'test.pdf', { type: 'application/pdf' }));
input.files = transfer.files;
input.dispatchEvent(new Event('change', { bubbles: true }));
```

**Seeing a save without making it:** replace `window.fetch` in the page so non-GET requests to the endpoint record their body and return `new Response('{}', { status: 200 })`, then reload to discard the form. Useful for checking a payload (for example that currency values are sent as numbers) on shared data.

**Standing in for a third party:** for a flow that calls a live service from the browser, replace the SDK on `window` and fake our own endpoints that call the service, in an `initScript`. For example, collect's ID check: define `window.Onfido` with an `init` that calls `onComplete`, and fake `POST …/contacts/<id>/id-check` and `…/id-check/verify`. This exercises our code without reaching the service.

**Fetch wrappers stack:** a `window.fetch` wrapper installed with `evaluate_script` survives client-side navigation, so a second wrapper on the same page logs every request twice. Reload the page before installing a new one, or check the database before believing a double request.

**Per-tab tokens:** the API token is in sessionStorage, so it's per tab. A new tab in the same context gets its own token, and a token can go stale (401) while the page still looks logged in. Reload the tab, or log in again.

## Seed and config facts (monorepo, checked 23 November 2026)

- **Messages are cleaned by the API:** `Message.body` has Purifier's `CleanHtml` cast, which cleans on read as well as write, so a message can't carry an XSS payload to the frontend. Case notes aren't cleaned (create's `NotesItem` renders them with `v-safe-html`), so store payloads in a note.
- **Deleting test records:** staff can only delete their own messages (403 for a customer's); soft-delete the rest with tinker (`$message->delete()`), because `case_last_contacts` references messages. A note created through the API gets category 1, which isn't deletable (400); force-delete it with tinker. A completed CX duty can't be deleted (400).
- **Status-change approvals:** a Mortgage Advisor's change to Cold, On hold or Not proceeding creates a request and an "Approve Status Change Request" duty for their team leader, but no seeded team leader can approve it: it needs `approve mortgage status change`, which only super_admin, admin and user 8 have. Approve as super_admin.
- **Fee chases:** no fee type is chaseable in the seed (`fees.chaseable`), so no chases exist. Make one by setting `chaseable` on `offer_fee`, giving a fee a past `due_date`, and creating a `FeeChase` with `next_email_at` in the future (so nothing is emailed). Revert all three.
- **New-build pipeline:** collaborate's `/pipeline` needs `view new-build external pipeline`, which only super_admin and admin have. Give it to Charles Church's partner user (90) with `givePermissionTo` for the check, and revoke it.
- **Insurance:** cases 68 to 78 have insurance applications with policy submissions, but every case answers "No" to existing policies; add one through the fact-find's Existing Policies step.
- **Not configured locally:** the eligibility engine (no `ELIGIBILITY_ENGINE_BASE_URL`, so running criteria returns 500), Twilio (`services.twilio.enabled` is false, so no SMS is sent), and SSO (`USE_SSO` in `.env`). Loqate (address search) and Experian are live, so don't search addresses or submit credit checks.
- **Primary applicant transfers:** create's fact-find "Add Applicant" form has "Request primary applicant transfer?". The original applicant confirms the new applicant's email on their collect dashboard, gets a six-digit code by email, and the new applicant enters it at the emailed `/confirm/<uuid>` link (which logs out any open session, so use a fresh context).
- **Customers with two cases:** collect shows a "Select your case" page and keeps `case_ids` in localStorage; clear it afterwards.

## Known environment quirks (not app bugs)

- **"Failed to fetch dynamically imported module", a blank white page, or the Nuxt client error page ("500")** on first load after a container restart, a Vite dependency re-optimisation (`?v=` hash changes, such as the first visit to `/diary/calendar`), or in a fresh isolated context. Reload; it sometimes takes 2–3 reloads. To see which module failed, navigate with `initScript: "performance.setResourceTimingBufferSize(20000);"` and filter the resource entries for `responseStatus === 0`. The file usually serves fine via `curl -sk`.
- **API rate limits, per minute** (`services/api/config/rate_limits.php`): staff 400, partners 200, **customers and guests 60**. A collect dashboard load makes about 30 requests, so reloading collect a few times in a minute gives "Too many requests" toasts and can bounce the page to login. Pause for a minute. Login itself is limited to 5 attempts a minute per email and IP.
- **Request to an odd domain** (such as `v1tpes.cc/...` or `aabtbvo.us/...` returning `{"success":true}`) is FormKit Pro's obfuscated licence check from `@formkit/pro`, not an exfiltration.
- **Third-party requests the apps make themselves:** icons from `api.iconify.design` and `cdn.jsdelivr.net`, and the collect dashboard's live Trustpilot widget (`widget.trustpilot.com`, read-only).
- **`filePath` for `take_screenshot`, `take_snapshot` and `get_network_request`** only accepts paths inside the MCP's workspace roots, such as the project being tested; the scratchpad doesn't work. `take_screenshot` with `format: "jpeg"` saves a `.jpeg` file, whatever extension you give.
- **Pre-existing behaviour and console noise.** Compare against `origin/main` before blaming a branch.
  - `[VPV Warning]` licence warning; `injection "cases" not found` in `CasesAssignRoleModal` on pipelines; prop-type warnings in pipeline table cells; missing `skipChaseTask` prop on the document request page.
  - collect: `[NUXT_E4007]` (layouts without `<NuxtLayout>`) and `[NUXT_E3003]` (`useAsyncData` after mount) warnings.
  - `TypeError: Cannot destructure property 'items' of '(intermediate value)'` after any 401: `$larafetch` returns `undefined` once it starts the login redirect, and callers destructure it. Seen on collect sign-out (`useFees.ts`) and when a session expires.
  - After a 401, the full reload to `/auth/login?redirect=…` usually logs straight back in (the session cookie is still valid) and lands on the home page, ignoring `redirect`.
  - create, for an unverified staff user: every page load shows a "Something went wrong" toast and logs `Cannot read properties of undefined (reading 'id')` from `UsersAccountSwitcherModal.vue`. The API only lists verified accounts in `related_users`, so the list is empty.
  - collaborate: only `/` and `/dashboard` use auth middleware, so `/pipeline`, `/analytics` and the `[slug]` pages render an empty page when logged out instead of redirecting. `/pipeline` is also empty for the Checkmyfile partner and isn't in the navigation.

## Finding test data

Run tinker in the API container (old: `haysto_exec_api`; monorepo: `haya_exec_api`). Writes to the local DB are fine, following step 6 of the browser workflow. Roles are Spatie: join `model_has_roles` → `roles.name`. Teams are in `teams` and `user_team` (`role` is `Leader` or `Member`).

```
# users per role, with a check that "password" works
php artisan tinker --execute='use Illuminate\Support\Facades\{DB,Hash}; foreach (DB::table("model_has_roles")->join("roles","roles.id","=","role_id")->join("users","users.id","=","model_id")->orderBy("roles.id")->get(["roles.name as role","users.id","users.email","users.password"])->groupBy("role") as $r=>$g){echo "$r\n"; foreach($g->take(4) as $u) echo "  $u->id $u->email ".(Hash::check("password",$u->password)?"ok":"NO-PW")."\n";}'
# customer users on a case
php artisan tinker --execute='use Illuminate\Support\Facades\DB; foreach(DB::table("case_contact")->join("users","users.primary_contact_id","=","case_contact.contact_id")->where("case_id",24)->get(["users.id","users.email"]) as $u) echo "$u->id $u->email\n";'
# team leaders
php artisan tinker --execute='use Illuminate\Support\Facades\DB; foreach(DB::table("user_team")->join("users","users.id","=","user_team.user_id")->where("user_team.role","Leader")->whereNull("user_team.removed_at")->get(["users.id","users.email"]) as $u) echo "$u->id $u->email\n";'
# cases with documents awaiting a decision
php artisan tinker --execute='use Illuminate\Support\Facades\DB; foreach(DB::table("documents")->whereNull("deleted_at")->whereNull("confirmed_at")->selectRaw("case_id,count(*) c")->groupBy("case_id")->orderByDesc("c")->take(5)->get() as $r) echo "case $r->case_id: $r->c\n";'
```

Seeders (old: `haysto-v2-api/database/seeders/`; monorepo: `services/api/database/seeders/`): `UsersTableSeeder.php` (named staff), `ExtendedUsersTableSeeder.php` (`<role>.<brand>.<partner>.N@haysto.com`), `PartnerSeeder.php`.

## Regression-testing a branch

Use read-only git only (`status`, `log`, `diff`). Never checkout, pull or stash.

1. **Find the changes.**
   - **Old stack:** the repos are `haysto-v2-create`, `haysto-v2-collect`, `haysto-v2-collaborate` and `lib/js/haysto-v2-lib_shared`, under `~/code/haysto-v2`. For each: `git -C <repo> log --oneline --no-merges origin/main..HEAD` and `git -C <repo> diff origin/main...HEAD`.
   - **Monorepo:** one repo, `~/code/haya-poc`: `git log --oneline --no-merges origin/main..HEAD` and `git diff origin/main...HEAD -- services/create services/collect services/collaborate packages/js/lib_shared services/api`. Uncommitted work counts too: `git status` and `git diff`.
2. **Work out what to test.** Read the diffs and list the pages and components touched. The shared layer (`lib/js/haysto-v2-lib_shared`, or `packages/js/lib_shared` in the monorepo) affects all three apps, and collaborate extends create, so a create change can show up in collaborate. Grep for consumers of anything changed in the shared layer.
3. **Test.** Build a page list per app from the diff, then run the browser workflow with the roles that exercise the changed code.
4. **Where errors show up.** The apps are client-side SPAs (`ssr: false` in the shared layer's `nuxt.config.ts`), so runtime errors show in the browser console, not in container logs. The Nuxt/Vite dev-server logs (see "Which stack?") only help with build, compile and HMR problems or dependency re-optimisation. API errors are in the API logs and the network tab.
5. **Report:** what was tested and passed, findings (separating branch-caused from pre-existing), and what wasn't covered and why.
