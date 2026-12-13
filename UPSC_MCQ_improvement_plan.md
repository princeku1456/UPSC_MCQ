# UPSC_MCQ — Fix, Simplify and Make Hassle-Free
### Architecture, UX and implementation plan (step-wise)

**Repo reviewed:** `github.com/princeku1456/UPSC_MCQ` (main, up to merge #208, 2 Dec 2026)
**Stack:** vanilla JS + Bootstrap 5 + Firebase (Auth, Firestore compat SDK 10.7.1), no build step
**Goal:** remove daily admin hassle, remove security risks, make the student journey clear, and make the portal easy to reuse for another coaching (Adhikaari Gram).

---

## 0. How to read this plan

- Steps are in the order I recommend doing them. Do not skip ahead: Step 1 and Step 2 give the most benefit.
- Each step has: **Problem → Change → Files → Done when**.
- Effort: **S** < 0.5 day · **M** 1–3 days · **L** 4+ days.
- Existing decisions are kept: access is granted per user and stays until removed; there is **no subscription expiry layer**; payment stays **outside** the portal.

---

## 1. Current state (what is already good)

| Area | Status |
|---|---|
| Server-side lock | `firestore.rules` enforce chapter access. Client checks are only for UX. |
| Registration | Full name and mobile are mandatory, including Google first login (`ProfileGate`). |
| Roles | `pending` / `verified` / `suspended`, plus `admins/{uid}`. |
| Admin access tools | Users tab, Requests tab, Chapter Access tab (bulk add/remove one chapter for all users), access log, concurrent-edit guard. |
| Testing | Rules tests on the Firebase emulator (`tests/rules.test.js`), build script for rules, user migration script. |
| Earlier UX items | Resume prompt, submit-summary modal, pause limit and confidence handling appear to be implemented already. |

So the work now is **workflow, content operations, security hygiene, mobile polish and code health**, not access control itself.

---

## 2. Findings (shortcomings)

### 2.1 Admin hassle
| # | Finding | Evidence |
|---|---|---|
| A1 | Verify and grant are two separate actions. Approving a request for a still-pending user changes nothing visible until the admin verifies that user separately. | `admin-users.js` `setStatus`, `resolveRequest`; `canAccess` requires `verified` |
| A2 | Access is granted chapter by chapter. No bundles or presets. | `renderTree` in `admin-users.js` |
| A3 | No bulk actions (verify many users, approve all requests of one student). | Row buttons only |
| A4 | Search is email prefix or exact mobile only, not by name. | `loadPage` in `admin-users.js` |
| A5 | Students can report questions, but admins cannot see the reports. | `question_reports` written in `quiz.js`; no reader in `admin.js` / `admin.html` |
| A6 | Adding or fixing questions needs a local Node script with a service-account key. The script is git-ignored and not in the repo. | `.gitignore` lists `uploadToFirestore.js`; rules set `quizzes` write to `false` |
| A7 | `loadAllUserEmails()` downloads every user document just to fill a search list. It will get slow and costly with growth. | `admin.js` line ~47 |
| A8 | Native `confirm()` is still used for suspend, bulk actions and finishing practice. | `admin-users.js` (2), `practice.js` (1) |

### 2.2 Security and trust
| # | Finding |
|---|---|
| S1 | The Gemini API key is stored in Firestore `app_config/keys`, readable by every verified user, and used directly from the browser. Anyone verified can copy it. (`utils.js` ~270, `dashboard.js` ~422) |
| S2 | Firebase config and project ID are hard-coded in `config.js` and `.firebaserc`. Each new coaching needs code edits. (Firebase web config is not secret, but it should be one config file.) |
| S3 | Many `innerHTML` writes (about 51 in `quiz.js`, 20 in `admin.js`) and 28 inline `onclick` handlers in `index.html`. Each is a possible XSS point if content ever contains HTML. |

### 2.3 Student experience
| # | Finding |
|---|---|
| U1 | After registering and verifying email, the student sits in `pending` with no clear next step, no expected wait, no contact option. |
| U2 | Locked chapters offer "Request access" one chapter at a time. |
| U3 | Only one responsive breakpoint (`max-width: 991.98px`). The test screen, palette and tables are weak on phones. |
| U4 | No single "continue where you left off" entry on the dashboard. |

### 2.4 Code and repo hygiene
| # | Finding |
|---|---|
| H1 | `quiz.js` is about 3,400 lines: timer, scoring, rendering, review and state in one file. |
| H2 | README is one line. No setup, deploy or admin runbook. |
| H3 | Repo root holds benchmark scripts, a rules backup, `.commandcode/`, and two large plan files. |
| H4 | UI test scripts exist (`e2e_smoke.js`, `full_ui_test.js`) but are not wired to a test command or CI. |

---

## 3. Step-wise plan

## STEP 1 — Safety and clean-up (M, about 1–2 days)

**Problem:** S1, A8, H2, H3.

**Change**
1. **Gemini key.** Move the AI call behind a Firebase Cloud Function (callable). The function checks the user is verified, reads the key from Secret Manager, calls Gemini and returns the text. Then delete `app_config/keys` and set the `app_config` rule to `allow read: if false`.
   - Needs the Firebase **Blaze** plan (pay-as-you-go, small usage is usually within the free quota).
   - If you do not want Blaze yet: hide the AI Mentor card and delete the key now, and bring it back later.
2. Replace every `confirm()` with one reusable Bootstrap confirm modal: `confirmDialog({title, message, confirmLabel, danger}) → Promise<boolean>` in `utils.js`.
3. Move `*_benchmark.js`, `table_render_benchmark.js`, `benchmark_filter.js`, `firestore.rules.backup-*`, old plan files into `/docs` and `/dev`. Add `.commandcode/` to `.gitignore`.
4. Write a real `README.md`: what the portal is, folder map, local run, emulator tests, deploy rules, first-admin setup, how to add tests.

**Files:** `utils.js`, `admin-users.js`, `practice.js`, `dashboard.js`, `firestore.rules.template`, `README.md`, `.gitignore`, new `/functions` (if Blaze).

**Done when:** no key is readable from the client; searching the code for `confirm(` returns nothing; README lets a new person deploy.

---

## STEP 2 — One-click admin onboarding (M–L, about 3–4 days) — highest value

**Problem:** A1, A2, A3.

**Change**
1. **Access presets.** In `access-config.js` add:
   ```js
   const ACCESS_PRESETS = [
     { id: "gs1_all", label: "GS 1 — all chapters", subjects: ["History", "Geography"] },
     { id: "polity_pack", label: "Polity pack", chapters: ["Polity_Preamble", "Polity_Fundamental Rights"] },
   ];
   ```
   A preset can list whole subjects, single chapters, or both. Applying a preset **adds** its chapters to the user's `grantedChapters` (union). No rules change is needed, because admins can already write `grantedChapters`.
2. **"Verify and set access" panel.** On every pending user, one primary button opens a single panel: user details → pick presets and/or tick chapters → **Verify and save**. One transaction sets `status: "verified"`, `grantedChapters`, `verifiedBy/At`, and writes one `access_log` entry.
3. **Smart request approval.** When approving a request for a pending user, ask: "Also verify this user?" (default yes) and do both in one batch.
4. **Group requests by student.** Requests tab shows one row per student with their requested chapters and **Approve all / Dismiss all**.
5. **Bulk select.** Checkbox column in the Users table. Toolbar actions: **Verify selected**, **Suspend selected**, **Apply preset to selected**. Commit in chunks of 400 writes (Firestore batch limit is 500). Each bulk action goes through the confirm modal from Step 1 and writes to `access_log`.
6. Show the preset names a user has fully received (computed in the UI, not stored) so admins see "GS 1 pack" instead of "37 chapters".

**Files:** `access-config.js`, `admin-users.js`, `admin.html`, `styles.css`, `tests/rules.test.js` (add tests for bulk grant by admin and for non-admin denial).

**Done when:** onboarding a new student takes one panel and one click; 30 pending users can be verified in one action; all changes appear in the access log.

---

## STEP 3 — Faster, cheaper user lookup (S–M, about 1 day)

**Problem:** A4, A7.

**Change**
1. Add `nameLower` to user documents. Update the rules: add `nameLower` to the `create` key list and to the admin `update` allow-list, and to the "complete profile" branch (b). Write `nameLower` wherever `fullName` is saved (`completeProfile`, registration, admin edit).
2. Run a one-time migration (extend `scripts/migrate-users.js`) to backfill `nameLower` for existing users.
3. Search box: if the text has letters, run two prefix queries (`emailLower`, `nameLower`) and merge results; digits still search by mobile.
4. Delete `loadAllUserEmails()`. The Analysis tab's user picker uses the same search-as-you-type.
5. Add **Export users (CSV)**: name, email, mobile, status, created, last login, number of chapters. Admin-only, runs from the paginated query.

**Files:** `access.js`, `auth.js`, `admin-users.js`, `admin.js`, `admin.html`, `firestore.rules.template`, `scripts/migrate-users.js`, `tests/rules.test.js`.

**Done when:** admin finds a student by typing any part of the name start, email start or mobile; no full-collection read remains on admin load.

---

## STEP 4 — Content management inside the admin panel (L, about 4–5 days)

**Problem:** A5, A6.

**Change**
1. **Reports tab.** List `question_reports` (newest first) with chapter, question text, student note, status. Actions: **Open question**, **Resolve**, **Dismiss**. Add a `status` field and an `index` entry in `firestore.indexes.json`.
2. **Question editor.** From a report, or from the test analysis screen, open a form to fix question text, options, correct answer and explanation. Save through a callable Cloud Function (rules keep client writes to `quizzes` closed).
3. **Upload screen.** Admin picks a JSON file → client validates the schema (question, 4 options, answer index, explanation) → shows a preview with counts and errors → on confirm, a callable function writes `quizzes/{chapterId}` and updates the manifest (`quiz_metadata`) the same way the current local script does.
4. Both functions check the caller exists in `admins/{uid}`, validate input again on the server, and write an `access_log`-style `content_log` entry (who changed what, when).
5. Before building, read your current local upload script once, so the new function writes exactly the same document shape. The script is not in the repo, so copy it into `/scripts` (without the service-account key) as reference.
6. After this works, retire the local upload workflow and keep `serviceAccountKey.json` out of daily use.

**Files:** new `/functions`, `admin.html`, new `admin-content.js`, `admin.js`, `firestore.rules.template`, `firestore.indexes.json`.

**Done when:** a typo is fixed from the admin panel in under a minute, and a new test is added by uploading one JSON file.

---

## STEP 5 — Clear student journey (M, about 2 days)

**Problem:** U1, U2, U4.

**Change**
1. **Status card for pending users** (replaces the plain banner from `renderAccessBanner`): three ticks — *Email verified* ✓, *Details saved* ✓, *Admin approval* … — plus a contact button (WhatsApp or call link for your coaching number) and a line such as "Usually approved within a day". The number and wait text come from one config value.
2. **Request by subject.** On a locked chapter show **Request this chapter** and **Request all of <Subject>**. Implement the subject request as **one** document (`uid__subject_<name>`, with a `subject` field), not one per chapter. Reason: Firestore rules allow only a limited number of `exists()/get()` calls per batched write, so a batch of many chapter requests can be rejected. Add one rules branch for this and one test.
3. **Take Test empty state:** for pending users show "Your access is being set up" with the status card instead of a wall of padlocks.
4. **Continue card** on the dashboard: last unfinished attempt (from `quiz_progress_*`) with a **Resume** button.
5. Keep wording short and in simple English (optionally Hindi labels later).

**Files:** `auth.js` (`renderAccessBanner`), `access.js`, `quiz.js`, `dashboard.js`, `index.html`, `styles.css`, `firestore.rules.template`, `tests/rules.test.js`.

**Done when:** a new student always sees what is happening and what to do next; one tap requests a whole subject.

---

## STEP 6 — Mobile-first pass (M–L, about 3–4 days)

**Problem:** U3.

**Change**
1. Add breakpoints at 576px and 768px; test at 360px width first.
2. Test screen: question palette becomes a **bottom sheet** opened from a floating button; Previous / Next / Mark row is **sticky at the bottom**; timer stays visible in a slim top bar.
3. Tap targets at least 44×44px for options, confidence buttons and palette items.
4. Admin tables (Users, Requests) switch to **card layout** below 768px.
5. Accessibility: visible focus ring, `aria-label` on icon buttons, `aria-live` on the timer warning and toasts, contrast check in light and dark themes.
6. Move inline styles into classes using CSS variables for colours (this also helps the branding in Step 8).

**Files:** `styles.css`, `index.html`, `admin.html`, `quiz.js` (render functions only).

**Done when:** a full test can be taken one-handed on a 360px phone; Lighthouse accessibility score is 90 or more.

---

## STEP 7 — Code health and automated tests (L, about 1 week, can run alongside)

**Problem:** S3, H1, H4.

**Change**
1. Split `quiz.js` into files by job: `quiz-state.js`, `quiz-timer.js`, `quiz-scoring.js`, `quiz-render.js`, `quiz-review.js`. Move one part at a time; run the smoke test after each move. Keep script load order explicit in `index.html` (there is no bundler).
2. Replace inline `onclick="..."` with `addEventListener` or `data-action` attributes handled by one delegated listener.
3. Build DOM with `textContent` or `sanitizeHTML()`; use `innerHTML` only for fixed templates with no user or question content.
4. Make `sanitizeHTML` fail closed: if DOMPurify is not loaded, escape the text instead of returning it unchanged.
5. Wire the Playwright scripts into `npm test` and a GitHub Action that runs on every pull request: rules tests + smoke tests (login, take a test, submit, admin verify and grant).
6. Replace cache-busting `?v=` numbers with one `APP_VERSION` value used by all script tags.

**Files:** `quiz.js` and new split files, `index.html`, `utils.js`, `package.json`, new `.github/workflows/ci.yml`, `e2e_smoke.js`, `full_ui_test.js`.

**Done when:** no file is over about 800 lines; CI is green on every pull request; no inline handlers remain.

---

## STEP 8 — Ready for another coaching, e.g. Adhikaari Gram (M, about 2 days)

**Problem:** S2, white-label need.

**Change**
1. Create `brand.config.js` with: coaching name, logo path, primary and accent colours, support phone/WhatsApp, wait-time text, footer text, and the Firebase config. Remove these values from `config.js`, `index.html` and `admin.html`.
2. Colours are applied as CSS variables at load, so changing the brand needs no CSS edit.
3. Write `docs/NEW_COACHING_SETUP.md`: create a Firebase project → enable Email/Password and Google sign-in → build and deploy rules and indexes → create the first admin document → upload tests → edit `brand.config.js` → deploy hosting.
4. Add a `scripts/create-admin.js <email>` helper (Admin SDK) so creating the first admin needs no console clicking.
5. Keep the test portal structure unchanged, as decided earlier.

**Files:** new `brand.config.js`, `config.js`, `index.html`, `admin.html`, `styles.css`, `docs/`, `scripts/create-admin.js`.

**Done when:** a new coaching goes live by editing one file and following one checklist.

---

## 4. Recommended order and timeline

| Order | Step | Effort | Why this order |
|---|---|---|---|
| 1 | Step 1 — Safety and clean-up | M | Removes the key exposure; small and low risk |
| 2 | Step 2 — One-click onboarding | M–L | Biggest day-to-day admin saving |
| 3 | Step 3 — Faster user lookup | S–M | Needed before user count grows |
| 4 | Step 5 — Student journey | M | Fewer "when will I get access?" messages |
| 5 | Step 4 — Content management | L | Needs Cloud Functions set up in Step 1 |
| 6 | Step 6 — Mobile pass | M–L | Most students use phones |
| 7 | Step 8 — White-label | M | Do before the Adhikaari Gram launch |
| 8 | Step 7 — Code health | L | Runs alongside, one module at a time |

Approximate total: **4–5 weeks** of focused work, or about 3 weeks if Step 7 is spread out.

---

## 5. Rollout rules (for every step)

1. Work on a branch; open a pull request per step.
2. Run `npm run test:rules` before any rules change; deploy rules only with `npm run deploy:rules`.
3. After each deploy, test with three accounts: a new pending user, a verified user, and an admin.
4. Keep the previous rules file as a tagged commit, not a file in the repo root.
5. Never put a service-account key or API secret in the repo or in Firestore documents that clients can read.

---

## 6. Test checklist (run after each step)

**Student**
- [ ] Register with email, verify email, save name and mobile
- [ ] Google first login asks for name and mobile
- [ ] Pending user sees the status card and cannot open any locked chapter
- [ ] Verified user opens only granted chapters; request buttons work (chapter and subject)
- [ ] Resume prompt appears for an unfinished test; submit summary works; result and review show
- [ ] Works on a 360px phone in light and dark theme

**Admin**
- [ ] Search by name, email and mobile
- [ ] Verify and set access in one panel; preset adds the right chapters
- [ ] Bulk verify, bulk suspend and bulk preset apply work and are logged
- [ ] Approve all requests of one student; "also verify" works
- [ ] Remove a chapter from all users in one click still works
- [ ] Report is visible, question can be fixed, new test uploads from JSON
- [ ] CSV export opens correctly in Excel

**Security**
- [ ] A normal verified user cannot read `app_config`, `quizzes` they were not granted, or the full `users` list
- [ ] A suspended user loses access immediately
- [ ] No API key is visible in the browser's network tab or Firestore reads

---

## 7. Risks and notes

- **Blaze plan:** Steps 1 (AI call) and 4 (content functions) need Cloud Functions, which need the Blaze plan. Usage for a coaching-size portal is normally very small.
- **Rules limits:** Firestore rules allow only a limited number of document lookups per batched write. That is why subject requests are one document and why bulk admin writes are chunked.
- **No build step:** the split in Step 7 keeps plain script tags, so deployment stays simple. A bundler (Vite) can be considered later, but is not needed now.
- **Not changed on purpose:** access stays permanent until removed; no expiry layer; payment stays outside the portal; the test portal structure stays as it is.

---

## 8. File map of changes

| File | Steps |
|---|---|
| `access-config.js` | 2, 5 |
| `access.js` | 3, 5 |
| `auth.js` | 3, 5 |
| `admin-users.js` | 1, 2, 3 |
| `admin.js` | 3, 4 |
| `admin.html` | 2, 3, 4, 6, 8 |
| new `admin-content.js` | 4 |
| `index.html` | 5, 6, 7, 8 |
| `quiz.js` → split files | 5, 6, 7 |
| `dashboard.js` | 1, 5 |
| `practice.js` | 1 |
| `utils.js` | 1, 7 |
| `styles.css` | 2, 5, 6, 8 |
| `firestore.rules.template` | 1, 3, 4, 5 |
| `firestore.indexes.json` | 4 |
| `tests/rules.test.js` | 2, 3, 5 |
| `scripts/migrate-users.js` | 3 |
| new `/functions` | 1, 4 |
| new `brand.config.js`, `docs/`, `scripts/create-admin.js` | 8 |
| `package.json`, `.github/workflows/ci.yml` | 7 |
| `README.md`, `.gitignore` | 1 |
