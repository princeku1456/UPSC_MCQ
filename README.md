# UPSC MCQ Portal

A no-build vanilla JavaScript portal for running UPSC-style MCQ tests, with
Firebase Authentication and Firestore role-based chapter access.

- **Students** register with name + mobile, get verified by an admin, and can
  then take the chapters they have been granted.
- **Admins** manage users, approve access requests, grant/revoke chapters in
  bulk, and review an audit log — all from `admin.html`.
- **Access is enforced server-side** by Firestore security rules. Client checks
  are for UX only.

## Stack

- Vanilla JS (no bundler, no framework)
- Bootstrap 5 + Bootstrap Icons + Chart.js + toastr + Select2 + DOMPurify
- Firebase compat SDK 10.7.1 (`firebase-app-compat`, `firebase-auth-compat`,
  `firebase-firestore-compat`)

## Folder map

```
.
├── index.html            Student portal
├── admin.html            Admin panel
├── config.js             Firebase web config (non-secret)
├── access-config.js      Open chapters + validation helpers (client + Node)
├── access.js             Client-side access manager
├── auth.js               Auth, profile gate, status banners
├── quiz.js               Test-taking flow
├── practice.js           Practice-mode flow
├── dashboard.js          Student dashboard / stats
├── utils.js              Shared data, timer, charts, helpers, confirmDialog
├── styles.css            All styling
├── firestore.rules       Built rules (generated — do not edit directly)
├── firestore.rules.template  Rules source (edit this)
├── firestore.indexes.json    Firestore indexes
├── firebase.json         Firestore rules/indexes + emulator config
├── .firebaserc           Firebase project alias
├── scripts/              Node helpers (build-rules, migrate-users)
├── tests/                Firestore rules unit tests (emulator)
├── dev/                  Benchmarks and dev-only scripts
└── docs/                 Backups, plans, and reference notes
```

## Local run

There is no build step. Serve the repository root with any static server and
open `index.html` (student) or `admin.html` (admin).

```bash
npx serve .
# or, with the Firebase CLI:
firebase serve
```

The Firebase project id in `config.js` must match the project in `.firebaserc`.
Rules run against the deployed Firestore, so test against a real project or use
the emulator for the rules tests below.

## Rules tests (emulator)

Rules are written in `firestore.rules.template`, then rendered into
`firestore.rules` with the open-chapter list from `access-config.js`.

```bash
npm install
npm run build:rules    # regenerate firestore.rules from the template
npm run test:rules     # build rules + run tests/rules.test.js on the emulator
```

`npm run test:rules` starts the Firestore emulator on `127.0.0.1:8080` (see
`firebase.json`) and runs `node --test tests/rules.test.js`.

## Deploy rules

```bash
npm run deploy:rules    # runs test:rules, then deploys firestore.rules + indexes
```

Always deploy rules through this command so tests run first. Deploying a
rules change that breaks tests will not pass.

## First admin setup

Create an `admins/{uid}` document for the admin's Firebase Auth uid. Either:

- Add it manually in the Firestore console (collection `admins`, document id =
  the user's uid, any field such as `{ ok: true }`), or
- Run a small Admin SDK script (see `scripts/migrate-users.js` for the
  `serviceAccountKey.json` setup pattern).

`serviceAccountKey.json` is gitignored and must never be committed.

## How to add a test

Rules tests live in `tests/rules.test.js` and use
`@firebase/rules-unit-testing`. The test harness seeds `admins/adm` and the
users `pend`, `ver`, `sus`, and `legacy`, plus three chapters
(`Polity_Open`, `Polity_Granted`, `Polity_Locked`).

To add a test, write a new `test(...)` that uses:

- `as("ver")` / `as("adm")` / `as("pend")` — authenticated Firestore contexts
- `anon()` — unauthenticated context
- `assertSucceeds(...)` / `assertFails(...)`

Then run `npm run test:rules`.

## Security notes

- The `app_config` collection is locked down (`allow read, write: if false`).
  No secret is readable from the client.
- Chapter content (`quizzes`) has `write: false`; uploads are done via the
  Admin SDK or (future) Cloud Functions, not from the browser.
- Never commit `serviceAccountKey.json` or any API secret.
