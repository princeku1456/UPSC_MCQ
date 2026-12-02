# UPSC_MCQ — Locked Chapters & Admin-Controlled Access
### Implementation plan (step-wise, backend + UI enforcement)

Repo analysed: `princeku1456/UPSC_MCQ` (vanilla JS, Firebase Auth + Firestore, compat SDK 10.7.1, no build step).

**Revision 4 (scope confirmed):** this plan is final. Access is **granted and removed by an admin and stays until removed**. There are no expiry dates or payment records in the portal. Added: a **Chapter Access** admin tab with a one-click **"Remove access for all users"** for any chapter, with undo (Step 9.4). `subscription-gap-analysis.md` was a separate study of a time-limited subscription model; it is kept for reference only and is **not part of this plan**.

**Revision 3:** fixed a bug in my earlier rules. Retry tests (`retry_…` ids) would have been rejected when saving results, and auto-bookmarks from Revision / Retry tests would have failed. Both are corrected in Step 2 and Step 8.9.

**Revision 2:** registration and first-time Google sign-in now collect **full name and mobile number**. Without them an account has no access at all, and this is enforced by the Firestore rules, not just the form (Steps 2, 5, 7).

---

## 0. How this works (read this first)

Your app has no server of its own. The "backend" is **Firestore**, and the only code that runs on Google's servers and cannot be tampered with from a browser is **Firestore Security Rules**. So:

| Layer | Job | Can a user bypass it? |
|---|---|---|
| **Firestore Security Rules** (`firestore.rules`) | The real lock. Decides who can read each `quizzes/{chapterId}` document. | **No.** Runs on Google's servers. |
| `users/{uid}` document | Stores `status` and `grantedChapters`. Only admins can write these two fields (enforced by rules). | No, rules block it. |
| `AccessManager` (client) | Shows lock icons, hides buttons, purges cache. | Yes, with DevTools. That is fine, because it is UX only. The rules still deny the data. |
| `access-config.js` | The list of chapters open to everyone. A build script copies it into the rules. | Editing it in DevTools changes only the UI. The server uses the generated copy. |

**Design rule: every UI check has a matching rule on the server. If they ever disagree, the server wins.**

### What users can and cannot do after this ships

| Actor | Open chapters | Granted chapters | Other locked chapters |
|---|---|---|---|
| Not signed in / email not verified | No | No | No |
| Signed in and verified, but **no full name / mobile saved yet** | No | No | No (must complete the profile form first) |
| `pending` user | Yes | No (grants are ignored until verified) | No |
| `verified` user | Yes | Yes | No |
| `suspended` user | No | No | No (cannot read anything) |
| Admin (`admins/{uid}`) | Yes | Yes | Yes |

### Decisions fixed in this plan

1. **Scope:** only **Take Test** (`quizzes/`) is locked. Practice mode keeps working for any active user.
2. **Pending users** can take open chapters. Grants only take effect once an admin sets `status = "verified"`.
3. **Existing users** are migrated as `verified`, with grants for every chapter they have already attempted. They are asked for their full name and mobile number on their next login, and have no access until they save them.
4. **Revoked access** also blocks reviewing old attempts of that chapter, because review reloads the questions.
5. **Grants do not expire.** Expiry can be added later with an `expiresAt` map.
6. **Enforcement is Firestore rules only.** No Cloud Functions, so the project can stay on the free Spark plan.
7. **Name and mobile are mandatory** for every account, whether it signs up with email/password or Google. A profile without both is treated as no profile: the rules deny everything.
8. **Mobile format:** Indian mobile numbers, stored as `+91XXXXXXXXXX` (10 digits starting with 6–9). The form shows a fixed `+91` prefix. The rules accept any valid international `+` number, so other countries can be added later by changing only the form.
9. **Users cannot edit name or mobile once saved.** Only an admin can correct them (a typo, or a number change). This stops someone changing identity after being verified.
10. **The mobile number is collected, not OTP-verified.** SMS verification needs Firebase phone auth, which needs the paid Blaze plan. The admin can phone a user while verifying them.
11. **Access is permanent until an admin removes it.** The admin can remove one chapter from one user (Manage access) or remove one chapter from **every** user at once (Chapter Access tab, Step 9.4). Removing a chapter from everyone has no effect on chapters listed in `OPEN_CHAPTERS`; those are closed by editing the JS list.

---

## 1. Data model

```
users/{uid}                                  (created by the user once, then admin-controlled)
  email, emailLower
  fullName:        string, 2–80 chars, required
  mobile:          string, "+91XXXXXXXXXX", required
  status:          "pending" | "verified" | "suspended"
  grantedChapters: string[]                  full chapterIds, e.g. "Polity_Preamble"
  createdAt, lastLoginAt                     server timestamps
  verifiedBy, verifiedAt                     set by admin
  accessUpdatedBy, accessUpdatedAt           set by admin on every grant change

access_requests/{uid}__{chapterId}           (user creates, admin approves/deletes)
  uid, email, chapterId, status:"open", createdAt

access_log/{auto}                            (append-only, admin only)
  adminUid, targetUid, action, added[], removed[], at

admins/{uid}                                 (unchanged; created by hand in the console)
```

**chapterId format** (already used everywhere in your code): `subjectKey.replace(/\s+/g, "_") + "_" + chapterKey`.
This formula is repeated inline in `quiz.js`. We centralise it as `chapterIdOf()` (Step 1).

---

## 2. Step-by-step implementation

### STEP 0 — Preparation (30 min)

1. Create a branch: `git checkout -b feature/access-control`.
2. **Back up Firestore** (Firebase Console → Firestore → Import/Export, or `gcloud firestore export gs://<bucket>/backup-before-access`).
3. **Save a copy of your current rules** (Console → Firestore → Rules → copy to `firestore.rules.backup-YYYYMMDD`). We cannot see them in the repo, and this is your rollback.
4. Check that **every admin** has a document at `admins/{uid}` (the plan relies on it).
5. Install tooling (Java 11+ is required for the emulator):

```bash
npm i -D firebase-tools @firebase/rules-unit-testing
```

6. Add `firebase.json`, `.firebaserc`, and `firestore.indexes.json` at the repo root:

```json
// firebase.json
{
  "firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" },
  "emulators": { "firestore": { "host": "127.0.0.1", "port": 8080 }, "ui": { "enabled": false } }
}
```
```json
// .firebaserc
{ "projects": { "default": "upsc-mcq-app" } }
```
```json
// firestore.indexes.json  (needed by the admin Users tab, Requests panel and the Chapter Access recent-runs list)
{
  "indexes": [
    { "collectionGroup": "users", "queryScope": "COLLECTION",
      "fields": [ { "fieldPath": "status", "order": "ASCENDING" }, { "fieldPath": "createdAt", "order": "DESCENDING" } ] },
    { "collectionGroup": "access_requests", "queryScope": "COLLECTION",
      "fields": [ { "fieldPath": "status", "order": "ASCENDING" }, { "fieldPath": "createdAt", "order": "ASCENDING" } ] },
    { "collectionGroup": "access_log", "queryScope": "COLLECTION",
      "fields": [ { "fieldPath": "action", "order": "ASCENDING" }, { "fieldPath": "at", "order": "DESCENDING" } ] }
  ],
  "fieldOverrides": []
}
```

7. Add scripts to `package.json`:

```json
"scripts": {
  "build:rules":  "node scripts/build-rules.js",
  "test:rules":   "npm run build:rules && firebase emulators:exec --only firestore \"node --test tests/\"",
  "deploy:rules": "npm run test:rules && firebase deploy --only firestore:rules,firestore:indexes"
}
```

**Done when:** backup exists, old rules are saved, `npx firebase --version` works.

---

### STEP 1 — Shared config: `access-config.js` (new file, 20 min)

Single source of truth for open chapters, the id formula, and a rollout switch.

```js
// access-config.js — loaded by index.html AND admin.html (and required by Node scripts)

// Chapters anyone with an active account can take. FULL chapterIds (Subject_Chapter).
const OPEN_CHAPTERS = [
  // "Polity_Preamble",
  // "History_Mauryan Empire",
];

// Rollout switch for the CLIENT only. The server rules always enforce.
// Keep false until cutover day (Step 11), then set true.
const ACCESS_ENFORCEMENT = false;

const OPEN_CHAPTER_SET = new Set(OPEN_CHAPTERS);

function chapterIdOf(subjectKey, chapterKey) {
  return subjectKey.replace(/\s+/g, "_") + "_" + chapterKey;
}

// ---- contact-field validators (used by the form, the profile modal, the admin editor and the tests) ----
// Returns "+91XXXXXXXXXX" or null. Accepts "98765 43210", "+91 98765-43210", "09876543210", "919876543210".
function normalizeMobile(raw) {
  let d = String(raw || "").replace(/[\s\-().]/g, "");
  if (d.startsWith("+91")) d = d.slice(3);
  else if (d.startsWith("0091")) d = d.slice(4);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? "+91" + d : null;
}

// Returns an error message, or null when valid. Letters, spaces and . ' - only (also keeps HTML out of names).
function cleanFullName(raw) { return String(raw || "").trim().replace(/\s+/g, " "); }
function validateFullName(raw) {
  const n = cleanFullName(raw);
  if (n.length < 2)  return "Please enter your full name.";
  if (n.length > 80) return "Name is too long (maximum 80 characters).";
  if (!/^[\p{L}][\p{L}\p{M} .'’-]*$/u.test(n)) return "Name can contain letters, spaces, . ' and - only.";
  return null;
}

if (typeof module !== "undefined") module.exports = { OPEN_CHAPTERS, chapterIdOf, normalizeMobile, validateFullName, cleanFullName };
```

Then replace the inline formula everywhere in `quiz.js`:

```bash
grep -n 'replace(/\\s+/g, "_")' quiz.js dashboard.js utils.js practice.js
```
(currently in `renderSubjects`, `renderChapters`, `loadQuiz`, `generateRevisionTest`, and possibly `openRevisionModal`). Replace each with `chapterIdOf(subject, chapterKey)`.

**Done when:** the grep shows no inline copies left and the app behaves exactly as before.

---

### STEP 2 — Firestore rules: the real lock (2–3 h)

#### 2.1 Template: `firestore.rules.template`

`/*__OPEN_CHAPTERS__*/` is replaced by the generator.

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // ---------- identity helpers ----------
    function signedIn()   { return request.auth != null; }
    function emailOk()    { return signedIn() && request.auth.token.email_verified == true; }
    function isAdmin()    { return signedIn() && exists(/databases/$(database)/documents/admins/$(request.auth.uid)); }
    function userPath(uid){ return /databases/$(database)/documents/users/$(uid); }
    function hasProfile() { return exists(userPath(request.auth.uid)); }
    function profile()    { return get(userPath(request.auth.uid)).data; }

    // contact details are mandatory: a profile without a valid name AND mobile counts as "no profile"
    function validName(v)   { return v is string && v.size() >= 2 && v.size() <= 80 && v.matches('^[^\\s].*[^\\s]$'); }
    function validMobile(v) { return v is string && v.matches('^\\+[1-9][0-9]{9,14}$'); }
    function hasContact()   { return hasProfile() && 'fullName' in profile() && 'mobile' in profile(); }

    // pending or verified, with contact details on file (suspended / incomplete profiles are NOT active)
    function isActive()   { return emailOk() && hasContact() && profile().status in ['pending', 'verified']; }
    function isVerified() { return isActive() && profile().status == 'verified'; }

    // ---------- chapter access ----------
    function openChapters() { return [ /*__OPEN_CHAPTERS__*/ ]; }

    function canReadChapter(chapterId) {
      return (isActive() && (
                chapterId in openChapters()
                || (isVerified() && chapterId in profile().grantedChapters)))
             || isAdmin();
    }

    // ---------- users ----------
    match /users/{uid} {
      allow get:  if (emailOk() && request.auth.uid == uid) || isAdmin();
      allow list: if isAdmin();

      // CREATE: own profile only, as pending, no grants, and name + mobile REQUIRED and valid.
      // Needs only signedIn() (not emailOk) so registration can save the details before the email
      // is verified. An unverified account still reads nothing, because isActive() needs emailOk().
      allow create: if signedIn() && request.auth.uid == uid
        && request.resource.data.keys().hasOnly(['email','emailLower','fullName','mobile','status','grantedChapters','createdAt','lastLoginAt'])
        && request.resource.data.keys().hasAll(['email','emailLower','fullName','mobile','status','grantedChapters','createdAt','lastLoginAt'])
        && validName(request.resource.data.fullName)
        && validMobile(request.resource.data.mobile)
        && request.resource.data.status == 'pending'
        && request.resource.data.grantedChapters.size() == 0
        && request.resource.data.email == request.auth.token.email
        && request.resource.data.emailLower == request.auth.token.email.lower()
        && request.resource.data.createdAt == request.time
        && request.resource.data.lastLoginAt == request.time;

      allow update:
        // (a) the user may only touch their own lastLoginAt
        if (emailOk() && request.auth.uid == uid
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['lastLoginAt'])
            && request.resource.data.lastLoginAt == request.time)
        // (b) the user may COMPLETE a missing name/mobile (migrated users, failed registration save),
        //     and may not change them once both exist
        || (emailOk() && request.auth.uid == uid
            && !('fullName' in resource.data && 'mobile' in resource.data)
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['fullName','mobile'])
            && request.resource.data.keys().hasAll(['fullName','mobile'])
            && validName(request.resource.data.fullName)
            && validMobile(request.resource.data.mobile))
        // (c) admin: status, grants, bookkeeping fields, and corrections to name/mobile; nothing else
        || (isAdmin()
            && request.resource.data.diff(resource.data).affectedKeys()
                 .hasOnly(['status','grantedChapters','verifiedBy','verifiedAt','accessUpdatedBy','accessUpdatedAt','fullName','mobile'])
            && request.resource.data.status in ['pending','verified','suspended']
            && request.resource.data.grantedChapters is list
            && request.resource.data.grantedChapters.size() <= 1000
            && (!('fullName' in request.resource.data) || validName(request.resource.data.fullName))
            && (!('mobile' in request.resource.data) || validMobile(request.resource.data.mobile)));

      allow delete: if false;   // prevents delete-and-recreate tricks; remove users from the console
    }

    // ---------- admins ----------
    match /admins/{uid} {
      allow get: if signedIn() && request.auth.uid == uid;
      allow list, write: if false;
    }

    // ---------- the protected content ----------
    match /quizzes/{chapterId} {
      allow get: if canReadChapter(chapterId);
      allow list: if isAdmin();      // nobody can enumerate/scrape the collection
      allow write: if false;         // uploads use the Admin SDK (bypasses rules)
    }

    // manifest (subject/chapter names + counts, no questions) and practice content
    match /quiz_metadata/{doc} {
      allow read:  if isActive() || isAdmin();
      allow write: if false;
    }
    match /practice_mcqs/{doc} {
      allow read:  if isActive() || isAdmin();
      allow write: if false;
    }

    // Gemini key: verified users only (see residual risk R5)
    match /app_config/{doc} {
      allow read:  if isVerified() || isAdmin();
      allow write: if false;
    }

    // ---------- user data ----------
    match /results/{id} {
      allow create: if isActive()
        && request.resource.data.userId == request.auth.uid
        && (request.resource.data.chapterId.matches('(revision|retry)_.*')   // synthetic ids made by Revision / Retry tests
            || canReadChapter(request.resource.data.chapterId));
      allow get, list: if isAdmin() || (signedIn() && resource.data.userId == request.auth.uid);
      allow update, delete: if isAdmin();
    }
    match /practiceResult/{id} {
      allow create: if isActive() && request.resource.data.userId == request.auth.uid;
      allow get, list: if isAdmin() || (signedIn() && resource.data.userId == request.auth.uid);
      allow update, delete: if isAdmin();
    }
    match /chapter_stats/{chapterId} {
      allow read: if isActive() || isAdmin();
      allow create, update: if isAdmin() || (isActive() && canReadChapter(chapterId));
      allow delete: if isAdmin();
    }
    match /bookmarks/{id} {
      // No chapter check on purpose: auto-bookmarks from Revision / Retry / Practice tests carry synthetic ids
      // (revision_123, retry_123, ...), and a chapter check would make the whole batch fail.
      allow create: if isActive() && request.resource.data.userId == request.auth.uid;
      allow get, list, delete: if isAdmin() || (signedIn() && resource.data.userId == request.auth.uid);
      allow update: if false;
    }
    match /question_reports/{id} {
      allow create: if isActive() && request.resource.data.userId == request.auth.uid;
      allow read, update, delete: if isAdmin();
    }

    // ---------- access workflow ----------
    match /access_requests/{reqId} {
      allow create: if isActive()
        && request.resource.data.keys().hasOnly(['uid','email','chapterId','status','createdAt'])
        && request.resource.data.uid == request.auth.uid
        && request.resource.data.status == 'open'
        && request.resource.data.createdAt == request.time
        && reqId == request.auth.uid + '__' + request.resource.data.chapterId
        && !(request.resource.data.chapterId in openChapters())
        && exists(/databases/$(database)/documents/quizzes/$(request.resource.data.chapterId)); // real chapters only
      allow get, list: if isAdmin() || (signedIn() && resource.data.uid == request.auth.uid);
      allow update, delete: if isAdmin();
    }
    match /access_log/{id} {
      allow create: if isAdmin();
      allow read: if isAdmin();
      allow update, delete: if false;
    }

    // Everything not matched above is denied by default.
  }
}
```

Review notes:

- `isAdmin()` does not require `email_verified`, so an admin on an unverified-email password account is not locked out.
- **Name and mobile are enforced here, not only in the form.** `isActive()` requires `hasContact()`, so a Google user who closes the profile popup, or an old user who has not filled the form yet, can read nothing (not even open chapters or the manifest). The rules also check the shape: name 2–80 characters, mobile `+` followed by 10–15 digits.
- The form is stricter than the rules (Indian 10-digit numbers, letters-only names). That is deliberate: the rules are the safety net, the form is the friendly check.
- `canReadChapter` puts `isAdmin()` last, so students do not pay for an extra `exists()` lookup on every allowed read.
- `get()` / `exists()` lookups in rules are billed as document reads. Expect about +1 read per chapter fetch. Verify in the Firestore usage dashboard after launch. Repeated lookups of the same document inside one evaluation are deduplicated.
- **Before deploying, compare this file with your saved old rules** for any collection I did not list (`results`, `chapter_stats`, `bookmarks`, `practiceResult`, `question_reports`, `quiz_metadata`, `practice_mcqs`, `app_config`, `admins` came from your code). Keep any extra collection you use.

#### 2.2 Generator: `scripts/build-rules.js`

```js
const fs = require("fs");
const path = require("path");
const { OPEN_CHAPTERS } = require("../access-config.js");

function render(openChapters, template) {
  const seen = new Set();
  for (const id of openChapters) {
    if (typeof id !== "string" || !id.trim()) throw new Error("Empty/invalid chapter id in OPEN_CHAPTERS");
    if (id.includes("/")) throw new Error(`"/" is not allowed in a Firestore doc id: ${id}`);
    if (seen.has(id)) throw new Error(`Duplicate open chapter: ${id}`);
    seen.add(id);
  }
  const list = openChapters.map((id) => JSON.stringify(id)).join(", ");
  return template.replace("/*__OPEN_CHAPTERS__*/", list);
}

const template = fs.readFileSync(path.join(__dirname, "..", "firestore.rules.template"), "utf8");
if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, "..", "firestore.rules"), render(OPEN_CHAPTERS, template));
  console.log(`firestore.rules written (${OPEN_CHAPTERS.length} open chapters)`);
}
module.exports = { render, template };
```

Commit **both** `firestore.rules.template` and the generated `firestore.rules`, so every change shows up in a diff.

**Done when:** `npm run build:rules` produces a valid `firestore.rules`.

---

### STEP 3 — Rules tests on the emulator (2–3 h)

Do this **before any client work**. These tests prove the lock holds. Run: `npm run test:rules`.

`tests/rules.test.js` (note: `context.firestore()` returns the compat API in `@firebase/rules-unit-testing`; check its README for your installed version if the call style differs):

```js
const { test, before, after, beforeEach } = require("node:test");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { render, template } = require("../scripts/build-rules.js");

let env;
const as = (uid, claims = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@x.com`, email_verified: true, ...claims }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const ts = () => require("firebase/compat/app").default.firestore.FieldValue.serverTimestamp();
const CONTACT = { fullName: "Test User", mobile: "+919876543210" };
const newProfile = (uid, over = {}) => ({
  email: `${uid}@x.com`, emailLower: `${uid}@x.com`, ...CONTACT,
  status: "pending", grantedChapters: [], createdAt: ts(), lastLoginAt: ts(), ...over,
});

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-upsc",
    firestore: { rules: render(["Polity_Open"], template), host: "127.0.0.1", port: 8080 },
  });
});
after(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("admins/adm").set({ ok: true });
    await db.doc("users/pend").set({ email: "pend@x.com", ...CONTACT, status: "pending",   grantedChapters: ["Polity_Granted"] });
    await db.doc("users/ver").set({  email: "ver@x.com",  ...CONTACT, status: "verified",  grantedChapters: ["Polity_Granted"] });
    await db.doc("users/sus").set({  email: "sus@x.com",  ...CONTACT, status: "suspended", grantedChapters: ["Polity_Granted"] });
    // legacy = migrated user who has not been asked for name/mobile yet
    await db.doc("users/legacy").set({ email: "legacy@x.com", status: "verified", grantedChapters: ["Polity_Granted"] });
    for (const id of ["Polity_Open", "Polity_Granted", "Polity_Locked"])
      await db.doc(`quizzes/${id}`).set({ questions: [] });
  });
});

// ---- reading chapters ----
test("anonymous cannot read any chapter",          () => assertFails(anon().doc("quizzes/Polity_Open").get()));
test("unverified email cannot read open chapter",  () => assertFails(as("ver", { email_verified: false }).doc("quizzes/Polity_Open").get()));
test("user without profile cannot read",           () => assertFails(as("ghost").doc("quizzes/Polity_Open").get()));
test("pending reads open chapter",                 () => assertSucceeds(as("pend").doc("quizzes/Polity_Open").get()));
test("pending cannot read a granted chapter",      () => assertFails(as("pend").doc("quizzes/Polity_Granted").get()));
test("verified reads open chapter",                () => assertSucceeds(as("ver").doc("quizzes/Polity_Open").get()));
test("verified reads granted chapter",             () => assertSucceeds(as("ver").doc("quizzes/Polity_Granted").get()));
test("verified cannot read ungranted chapter",     () => assertFails(as("ver").doc("quizzes/Polity_Locked").get()));
test("suspended cannot read open chapter",         () => assertFails(as("sus").doc("quizzes/Polity_Open").get()));
test("suspended cannot read granted chapter",      () => assertFails(as("sus").doc("quizzes/Polity_Granted").get()));
test("admin reads any chapter",                    () => assertSucceeds(as("adm").doc("quizzes/Polity_Locked").get()));
test("verified cannot LIST quizzes (no scraping)", () => assertFails(as("ver").collection("quizzes").get()));
test("nobody can write quizzes (even admin)",      () => assertFails(as("adm").doc("quizzes/Polity_Locked").set({ questions: [1] })));

// ---- privilege escalation ----
test("user cannot self-verify",       () => assertFails(as("pend").doc("users/pend").update({ status: "verified" })));
test("user cannot grant themselves",  () => assertFails(as("ver").doc("users/ver").update({ grantedChapters: ["Polity_Locked"] })));
test("user cannot delete profile",    () => assertFails(as("ver").doc("users/ver").delete()));
test("user may update lastLoginAt",   () => assertSucceeds(as("ver").doc("users/ver").update({ lastLoginAt: ts() })));
test("user cannot read others",       () => assertFails(as("ver").doc("users/pend").get()));
test("user cannot list users",        () => assertFails(as("ver").collection("users").get()));
// ---- profile creation (registration + Google first login) ----
test("valid new profile succeeds",             () => assertSucceeds(as("new1").doc("users/new1").set(newProfile("new1"))));
test("registration: unverified email can save profile", () => assertSucceeds(as("new2", { email_verified: false }).doc("users/new2").set(newProfile("new2"))));
test("unverified email still reads nothing",   () => assertFails(as("new2", { email_verified: false }).doc("quizzes/Polity_Open").get()));
test("new profile must be pending",            () => assertFails(as("new3").doc("users/new3").set(newProfile("new3", { status: "verified" }))));
test("new profile cannot carry grants",        () => assertFails(as("new4").doc("users/new4").set(newProfile("new4", { grantedChapters: ["Polity_Locked"] }))));
test("new profile without name is rejected",   () => { const p = newProfile("new5"); delete p.fullName; return assertFails(as("new5").doc("users/new5").set(p)); });
test("new profile without mobile is rejected", () => { const p = newProfile("new6"); delete p.mobile;   return assertFails(as("new6").doc("users/new6").set(p)); });
test("bad mobile is rejected",                 () => assertFails(as("new7").doc("users/new7").set(newProfile("new7", { mobile: "12345" }))));
test("mobile with letters is rejected",        () => assertFails(as("new8").doc("users/new8").set(newProfile("new8", { mobile: "+91abcdefghij" }))));
test("blank / 1-char name is rejected",        async () => {
  await assertFails(as("new9").doc("users/new9").set(newProfile("new9", { fullName: "   " })));
  await assertFails(as("new9").doc("users/new9").set(newProfile("new9", { fullName: "A" })));
});
test("81-char name is rejected",               () => assertFails(as("new10").doc("users/new10").set(newProfile("new10", { fullName: "A".repeat(81) }))));
test("cannot create profile for someone else", () => assertFails(as("new11").doc("users/other").set(newProfile("new11"))));
test("email must match the account",           () => assertFails(as("new12").doc("users/new12").set(newProfile("new12", { email: "someone@else.com", emailLower: "someone@else.com" }))));

// ---- incomplete profiles (no name/mobile) ----
test("legacy user without contact cannot read open chapter", () => assertFails(as("legacy").doc("quizzes/Polity_Open").get()));
test("legacy user without contact cannot read granted chapter", () => assertFails(as("legacy").doc("quizzes/Polity_Granted").get()));
test("legacy user can complete contact",       () => assertSucceeds(as("legacy").doc("users/legacy").update(CONTACT)));
test("legacy user cannot complete with a bad mobile", () => assertFails(as("legacy").doc("users/legacy").update({ fullName: "Ravi Kumar", mobile: "999" })));
test("legacy user cannot complete with only a name",  () => assertFails(as("legacy").doc("users/legacy").update({ fullName: "Ravi Kumar" })));
test("legacy user can read after completing",  async () => {
  await assertSucceeds(as("legacy").doc("users/legacy").update(CONTACT));
  await assertSucceeds(as("legacy").doc("quizzes/Polity_Granted").get());
});
test("legacy user cannot slip a status change into completion", () => assertFails(as("legacy").doc("users/legacy").update({ ...CONTACT, status: "verified", grantedChapters: ["Polity_Locked"] })));

// ---- contact is locked once saved ----
test("user cannot change saved name",          () => assertFails(as("ver").doc("users/ver").update({ fullName: "Someone Else" })));
test("user cannot change saved mobile",        () => assertFails(as("ver").doc("users/ver").update({ mobile: "+919123456789" })));
test("admin can correct name and mobile",      () => assertSucceeds(as("adm").doc("users/ver").update({ fullName: "Corrected Name", mobile: "+919123456789" })));
test("admin cannot set an invalid mobile",     () => assertFails(as("adm").doc("users/ver").update({ mobile: "abc" })));

test("admin can verify",              () => assertSucceeds(as("adm").doc("users/pend").update({ status: "verified", verifiedBy: "adm", verifiedAt: ts() })));
test("admin cannot set bogus status", () => assertFails(as("adm").doc("users/pend").update({ status: "god" })));
test("admin cannot edit email",       () => assertFails(as("adm").doc("users/pend").update({ email: "other@x.com" })));
\1test("admin can remove one chapter from 400 users in a single batch", async () => {
  // Also checks that a big admin batch stays inside Firestore's per-request rules-lookup limit.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore(); const seed = db.batch();
    for (let i = 0; i < 400; i++)
      seed.set(db.doc(`users/bulk${i}`), { email: `b${i}@x.com`, ...CONTACT, status: "verified", grantedChapters: ["Polity_Granted", "Polity_Locked"] });
    await seed.commit();
  });
  const FV = require("firebase/compat/app").default.firestore.FieldValue;
  const db = as("adm"); const batch = db.batch();
  for (let i = 0; i < 400; i++)
    batch.update(db.doc(`users/bulk${i}`), { grantedChapters: FV.arrayRemove("Polity_Locked"), accessUpdatedBy: "adm", accessUpdatedAt: FV.serverTimestamp() });
  batch.set(db.collection("access_log").doc(), { action: "bulk_revoke", chapterId: "Polity_Locked", runId: "r1" });
  await assertSucceeds(batch.commit());
});
test("non-admin cannot remove a chapter from other users", () => assertFails(as("ver").doc("users/pend").update({ grantedChapters: [] })));

// ---- results ----
test("result for locked chapter denied",    () => assertFails(as("ver").collection("results").add({ userId: "ver", chapterId: "Polity_Locked" })));
test("result for granted chapter ok",       () => assertSucceeds(as("ver").collection("results").add({ userId: "ver", chapterId: "Polity_Granted" })));
test("revision result ok",                  () => assertSucceeds(as("ver").collection("results").add({ userId: "ver", chapterId: "revision_123" })));
test("retry result ok",                     () => assertSucceeds(as("ver").collection("results").add({ userId: "ver", chapterId: "retry_123" })));
test("synthetic-id bookmark ok",            () => assertSucceeds(as("ver").collection("bookmarks").add({ userId: "ver", chapterId: "revision_123", text: "q" })));
test("result with someone else's uid denied", () => assertFails(as("ver").collection("results").add({ userId: "pend", chapterId: "Polity_Open" })));
test("cannot read others' results",         async () => {
  await env.withSecurityRulesDisabled((c) => c.firestore().doc("results/r1").set({ userId: "pend", chapterId: "Polity_Open" }));
  await assertFails(as("ver").doc("results/r1").get());
  await assertSucceeds(as("pend").doc("results/r1").get());
});

// ---- access requests ----
test("request for real locked chapter ok",   () => assertSucceeds(as("pend").doc("access_requests/pend__Polity_Locked").set({
  uid: "pend", email: "pend@x.com", chapterId: "Polity_Locked", status: "open", createdAt: ts() })));
test("request for non-existent chapter denied", () => assertFails(as("pend").doc("access_requests/pend__Nope").set({
  uid: "pend", email: "pend@x.com", chapterId: "Nope", status: "open", createdAt: ts() })));
test("request for open chapter denied",      () => assertFails(as("pend").doc("access_requests/pend__Polity_Open").set({
  uid: "pend", email: "pend@x.com", chapterId: "Polity_Open", status: "open", createdAt: ts() })));
test("user cannot approve own request",      async () => {
  await env.withSecurityRulesDisabled((c) => c.firestore().doc("access_requests/ver__Polity_Locked").set({ uid: "ver", chapterId: "Polity_Locked", status: "open" }));
  await assertFails(as("ver").doc("access_requests/ver__Polity_Locked").delete());
});

// ---- audit log ----
test("only admin writes access_log",         async () => {
  await assertSucceeds(as("adm").collection("access_log").add({ action: "x" }));
  await assertFails(as("ver").collection("access_log").add({ action: "x" }));
});
```

**Done when:** all tests pass. Any failure here is a security hole. Fix the rules, not the tests. If the 400-user batch test fails, set `BULK_CHUNK` to 20 in Step 9.4 (it is the only value that depends on this limit).

---

### STEP 4 — Migrate existing users (`scripts/migrate-users.js`, 1.5 h)

Runs locally with the Admin SDK and your `serviceAccountKey.json` (already in `.gitignore`).
It is a dry run by default, safe to re-run, and never overwrites an existing profile.

```js
// node scripts/migrate-users.js            -> dry run, prints a report
// node scripts/migrate-users.js --apply    -> writes
const admin = require("firebase-admin");
admin.initializeApp({ credential: admin.credential.cert(require("../serviceAccountKey.json")) });
const db = admin.firestore();
const APPLY = process.argv.includes("--apply");

(async () => {
  // 1. valid chapter ids from the manifest
  const manifest = (await db.doc("quiz_metadata/quiz_manifest").get()).data() || {};
  const valid = new Set();
  for (const [subject, chapters] of Object.entries(manifest))
    for (const key of Object.keys(chapters)) valid.add(subject.replace(/\s+/g, "_") + "_" + key);

  // 2. chapters each user has already attempted (one pass, only two fields)
  const attempted = new Map();
  const res = await db.collection("results").select("userId", "chapterId").get();
  res.forEach((d) => {
    const { userId, chapterId } = d.data();
    if (!userId || userId === "guest" || !valid.has(chapterId)) return;
    if (!attempted.has(userId)) attempted.set(userId, new Set());
    attempted.get(userId).add(chapterId);
  });

  // 3. every Auth user with a verified email
  let created = 0, skipped = 0, unverified = 0, pageToken;
  let batch = db.batch(), n = 0;
  do {
    const page = await admin.auth().listUsers(1000, pageToken);
    for (const u of page.users) {
      if (!u.email || !u.emailVerified) { unverified++; continue; }   // they create their own pending profile after verifying
      const ref = db.doc(`users/${u.uid}`);
      if ((await ref.get()).exists) { skipped++; continue; }
      const now = admin.firestore.FieldValue.serverTimestamp();
      batch.create(ref, {
        email: u.email, emailLower: u.email.toLowerCase(),   // fullName / mobile are left out on purpose: each user is asked at next login
        status: "verified",
        grantedChapters: [...(attempted.get(u.uid) || [])].sort(),
        createdAt: now, lastLoginAt: now, verifiedBy: "migration", verifiedAt: now,
      });
      created++;
      if (APPLY && ++n === 400) { await batch.commit(); batch = db.batch(); n = 0; }
    }
    pageToken = page.pageToken;
  } while (pageToken);
  if (APPLY && n) await batch.commit();

  console.log({ mode: APPLY ? "APPLIED" : "DRY RUN", created, skipped, unverified });
})();
```

Note: in dry-run mode `batch.create` is queued but never committed, so nothing is written.

**Done when:** a dry run looks right (counts match your Auth user count), then `--apply` on a staging copy or after a backup. You run it again at cutover (Step 11) to catch anyone who registered in between.

---

### STEP 5 — Client: `access.js` (new file, 2.5 h)

Loaded after `utils.js` (needs `IDB` and `DataManager`) and before `auth.js`. Uses `firebase.firestore()` directly, because `auth.js` defines its own `db` later.

What changed from the first draft: the profile is **no longer created automatically**. A user with no profile (new Google user) or an incomplete one (migrated user) is in the state `needsProfile`, and `completeProfile()` is the only way out of it.

```js
/* access.js — client-side access state. UX + cache hygiene only. Firestore rules are the authority. */

class AccessDeniedError extends Error {
  constructor(chapterId) { super("ACCESS_DENIED:" + chapterId); this.name = "AccessDeniedError"; this.chapterId = chapterId; }
}

const AccessManager = (() => {
  const fdb = () => firebase.firestore();
  const blank = () => ({
    uid: null, ready: false, isAdmin: false, status: null,
    profile: null, profileComplete: false,
    granted: new Set(), requests: new Set(),
  });
  let st = blank(), unsub = null, resolveReady, readyPromise;
  const listeners = new Set();
  const newReady = () => { readyPromise = new Promise((r) => (resolveReady = r)); };
  newReady();
  const emit = () => listeners.forEach((fn) => { try { fn(st); } catch (e) { console.error(e); } });

  function canAccess(chapterId) {
    if (!ACCESS_ENFORCEMENT) return true;
    if (!st.ready) return false;
    if (st.isAdmin) return true;
    if (!st.profileComplete) return false;                       // no name/mobile on file = no access
    if (!st.status || st.status === "suspended") return false;
    if (OPEN_CHAPTER_SET.has(chapterId)) return true;
    return st.status === "verified" && st.granted.has(chapterId);
  }

  // true while the user must fill in the name/mobile form (Google first login, migrated users)
  const needsProfile = () => ACCESS_ENFORCEMENT && st.ready && !st.isAdmin && !st.profileComplete;

  // shared device safety: never let user B see user A's cached questions / half-finished quizzes
  async function purgeOnUserSwitch(uid) {
    const last = localStorage.getItem("access_last_uid");
    if (last && last !== uid) {
      await DataManager.invalidateCacheByPrefix("quiz_questions_");
      DataManager.cache.quizzes = {};
      Object.keys(localStorage).filter((k) => k.startsWith("quiz_progress_")).forEach((k) => localStorage.removeItem(k));
    }
    localStorage.setItem("access_last_uid", uid);
  }

  // drop cached questions for chapters the user can no longer open (revoked / suspended / downgraded)
  async function purgeInaccessible() {
    const keys = await IDB.getAllKeys();
    for (const k of keys) {
      if (typeof k !== "string" || !k.startsWith("quiz_questions_")) continue;
      const id = k.slice("quiz_questions_".length);
      if (!canAccess(id)) { await IDB.delete(k); delete DataManager.cache.quizzes[id]; }
    }
  }

  async function loadMyRequests() {
    try {
      const q = await fdb().collection("access_requests").where("uid", "==", st.uid).get();
      st.requests = new Set(q.docs.map((d) => d.data().chapterId));
    } catch (e) { console.warn("requests load failed", e); }
  }

  async function init(user) {
    stop(); newReady(); st = blank(); st.uid = user.uid;
    await purgeOnUserSwitch(user.uid);

    const adm = await fdb().collection("admins").doc(user.uid).get().catch(() => null);
    st.isAdmin = !!(adm && adm.exists);
    if (st.isAdmin) { st.ready = true; resolveReady(); emit(); return; }

    await new Promise((resolve) => {
      let first = true;
      unsub = fdb().collection("users").doc(user.uid).onSnapshot(
        async (snap) => {
          const d = snap.exists ? snap.data() : null;
          st.profile = d;
          st.status = d ? d.status : null;
          st.granted = new Set((d && d.grantedChapters) || []);
          st.profileComplete = !!(d && !validateFullName(d.fullName) && normalizeMobile(d.mobile) === d.mobile);
          st.ready = true;
          await purgeInaccessible();
          if (first) {
            first = false;
            if (st.profileComplete) {
              snap.ref.update({ lastLoginAt: firebase.firestore.FieldValue.serverTimestamp() }).catch(() => {});  // best effort
              await loadMyRequests();
            }
            resolve(); resolveReady();
          }
          emit();
        },
        (err) => {
          console.error("access listener error", err);
          st.ready = true; st.status = null; st.profileComplete = false;
          if (first) { first = false; resolve(); resolveReady(); }
          emit();
        }
      );
    });
  }

  function stop() { if (unsub) { unsub(); unsub = null; } st = blank(); newReady(); }

  // Saves name + mobile. Creates the profile (new Google user) or completes it (migrated user).
  // Throws an Error with a user-readable message on bad input or a server refusal.
  async function completeProfile(rawName, rawMobile) {
    const nameError = validateFullName(rawName);
    if (nameError) throw new Error(nameError);
    const mobile = normalizeMobile(rawMobile);
    if (!mobile) throw new Error("Enter a valid 10-digit mobile number (it starts with 6, 7, 8 or 9).");
    const fullName = cleanFullName(rawName);

    const user = firebase.auth().currentUser;
    const ref = fdb().collection("users").doc(user.uid);
    const FV = firebase.firestore.FieldValue;
    try {
      const snap = await ref.get();
      if (snap.exists) await ref.update({ fullName, mobile });
      else await ref.set({
        email: user.email, emailLower: user.email.toLowerCase(), fullName, mobile,
        status: "pending", grantedChapters: [], createdAt: FV.serverTimestamp(), lastLoginAt: FV.serverTimestamp(),
      });
    } catch (e) {
      if (e.code === "permission-denied") throw new Error("Could not save your details. Please check them and try again.");
      throw e;
    }
    user.updateProfile({ displayName: fullName }).catch(() => {});   // keeps Firebase Auth's name in step
    // the live listener sees the new document and flips profileComplete to true
  }

  async function requestAccess(chapterId) {
    const FV = firebase.firestore.FieldValue;
    try {
      await fdb().collection("access_requests").doc(`${st.uid}__${chapterId}`).set({
        uid: st.uid, email: firebase.auth().currentUser.email, chapterId, status: "open", createdAt: FV.serverTimestamp(),
      });
      st.requests.add(chapterId); emit();
      return "sent";
    } catch (e) {
      if (e.code === "permission-denied") { st.requests.add(chapterId); emit(); return "exists"; } // doc already exists -> update denied
      throw e;
    }
  }

  return {
    init, stop, canAccess, needsProfile, completeProfile, requestAccess,
    whenReady: () => readyPromise,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    state: () => st,
    hasRequested: (id) => st.requests.has(id),
  };
})();
```

**Done when:** loaded in `index.html`, and with `ACCESS_ENFORCEMENT = true` locally, `AccessManager.state()` shows `profileComplete: false` for a user whose profile has no name or mobile, and `canAccess()` returns false for every chapter.

---

### STEP 6 — Client: harden `utils.js` (45 min)

Two problems in your current code:

- `fetchWithCache` catches **every** error and returns `null`, so a `permission-denied` currently shows up as "Quiz questions not found!". That hides the real reason.
- `fetchQuizQuestions` has no access check.

```js
// utils.js — fetchWithCache: add an opt-in 5th parameter
async fetchWithCache(key, fetcher, ttl = 86400000, forceRefresh = false, rethrowDenied = false) {
    // ...unchanged cache-read part...
    try {
        const data = await fetcher();
        // ...unchanged...
    } catch (error) {
        if (rethrowDenied && error && error.code === "permission-denied") throw error;   // NEW
        console.error(`Error fetching data for "${key}":`, error);
    }
    return null;
},

// utils.js — fetchQuizQuestions
async fetchQuizQuestions(chapterId) {
    // Guard is skipped on admin.html (AccessManager is not loaded there; rules still apply).
    if (typeof AccessManager !== "undefined") {
        await AccessManager.whenReady();
        if (!AccessManager.canAccess(chapterId)) throw new AccessDeniedError(chapterId);
    }
    if (this.cache.quizzes[chapterId]) return this.cache.quizzes[chapterId];

    let data;
    try {
        data = await this.fetchWithCache(
            `quiz_questions_${chapterId}`,
            async () => {
                const doc = await getDb().collection("quizzes").doc(chapterId).get();
                return doc.exists ? doc.data().questions : null;
            },
            86400000, false, /* rethrowDenied */ true
        );
    } catch (e) {
        if (e && e.code === "permission-denied") throw new AccessDeniedError(chapterId);
        throw e;
    }
    if (data) this.cache.quizzes[chapterId] = data;
    return data;
},
```

Also: `performMorningSync()` already clears `quiz_questions_` on every login. Keep it. It means a revoked user's cache is also cleared at next login, in addition to the live purge in Step 5.

**Done when:** with `ACCESS_ENFORCEMENT = true` locally, calling `DataManager.fetchQuizQuestions("<locked id>")` rejects with `AccessDeniedError`.

---

### STEP 7 — Client: registration, Google sign-in and `auth.js` (4 h)

Three ways into the app, one rule: **nobody gets past this step without a saved full name and mobile number.**

| Way in | What happens |
|---|---|
| Email + password, new account | Register form asks for name and mobile. They are saved with the account, before the verification email is clicked. |
| Google, first time | No profile exists yet, so a blocking "Complete your profile" popup asks for name (pre-filled from Google) and mobile. |
| Existing or migrated user | Profile exists but has no name/mobile, so the same popup appears at next login. |

The rules (Step 2) are the real gate. The popup is how the user gets through it.

**7.1 Register form: `index.html`**

Add two fields inside `#auth-form`, **above** the email field. They are visible only in Register mode.

```html
<div class="mb-3 text-start register-only d-none">
  <label for="auth-fullname" class="form-label text-muted small fw-bold">Full Name</label>
  <input type="text" class="form-control form-control-lg" id="auth-fullname"
         autocomplete="name" maxlength="80" placeholder="As on your ID" />
</div>
<div class="mb-3 text-start register-only d-none">
  <label for="auth-mobile" class="form-label text-muted small fw-bold">Mobile Number</label>
  <div class="input-group">
    <span class="input-group-text">+91</span>
    <input type="tel" class="form-control form-control-lg" id="auth-mobile"
           inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="98765 43210" />
  </div>
  <div class="small text-muted mt-1">The admin may call this number to verify your account.</div>
</div>
```

In `setAuthMode(mode)` add one line so the fields follow the Login/Register switch:

```js
document.querySelectorAll(".register-only").forEach((el) => el.classList.toggle("d-none", mode !== "register"));
```

**7.2 Registration handler: `auth.js`**

Replace the `if (isRegistering) { ... }` branch of the `auth-form` submit handler.

`registrationInProgress` stops `onAuthStateChanged` (7.4) from signing the new, still unverified user out before their details are saved.

```js
let registrationInProgress = false;      // top level of auth.js

// inside the submit handler:
if (isRegistering) {
  const nameError = validateFullName(document.getElementById("auth-fullname").value);
  if (nameError) { showInlineError(nameError); return; }
  const mobile = normalizeMobile(document.getElementById("auth-mobile").value);
  if (!mobile) { showInlineError("Enter a valid 10-digit mobile number (it starts with 6, 7, 8 or 9)."); return; }
  const fullName = cleanFullName(document.getElementById("auth-fullname").value);

  registrationInProgress = true;
  auth.createUserWithEmailAndPassword(email, pass)
    .then(async (cred) => {
      const u = cred.user;
      const FV = firebase.firestore.FieldValue;
      try {
        await u.updateProfile({ displayName: fullName });
        await firebase.firestore().collection("users").doc(u.uid).set({
          email: u.email, emailLower: u.email.toLowerCase(), fullName, mobile,
          status: "pending", grantedChapters: [], createdAt: FV.serverTimestamp(), lastLoginAt: FV.serverTimestamp(),
        });
      } catch (e) {
        // Not fatal: the profile popup asks again at first login (7.3), and the rules deny access until it is saved.
        console.warn("Profile save deferred to first login", e);
      }
      await u.sendEmailVerification();
      toastr.success("Account created! Please verify your email (check spam folder), then login.");
      document.getElementById("auth-password").value = "";
      setAuthMode("login");
      await auth.signOut();
    })
    .catch((err) => handleAuthError(err))
    .finally(() => { registrationInProgress = false; });
}
```

**7.3 "Complete your profile" popup (Google first login, migrated users)**

Markup, anywhere in `index.html` next to your other modals. It cannot be dismissed with the backdrop or Esc.

```html
<div class="modal fade" id="profileModal" data-bs-backdrop="static" data-bs-keyboard="false"
     tabindex="-1" aria-labelledby="profileModalTitle" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered">
    <div class="modal-content">
      <form id="profile-form" novalidate>
        <div class="modal-header"><h5 class="modal-title" id="profileModalTitle">Complete your profile</h5></div>
        <div class="modal-body">
          <p class="text-muted small">We need your name and mobile number to verify your account.
             If they ever need changing, contact the admin.</p>
          <div class="mb-3">
            <label for="profile-fullname" class="form-label small fw-bold">Full Name</label>
            <input type="text" class="form-control" id="profile-fullname" maxlength="80" autocomplete="name" />
          </div>
          <div class="mb-2">
            <label for="profile-mobile" class="form-label small fw-bold">Mobile Number</label>
            <div class="input-group">
              <span class="input-group-text">+91</span>
              <input type="tel" class="form-control" id="profile-mobile" inputmode="numeric" maxlength="14" autocomplete="tel-national" />
            </div>
          </div>
          <div id="profile-error" class="text-danger small" role="alert"></div>
        </div>
        <div class="modal-footer justify-content-between">
          <button type="button" class="btn btn-link text-muted" id="profile-signout-btn">Sign out</button>
          <button type="submit" class="btn btn-primary-custom" id="profile-save-btn">Save and continue</button>
        </div>
      </form>
    </div>
  </div>
</div>
```

Logic, in `auth.js`:

```js
const ProfileGate = (() => {
  // Resolves only after the details are saved. Signing out reloads the page instead.
  function show(user) {
    return new Promise((resolve) => {
      const $ = (id) => document.getElementById(id);
      const modal = bootstrap.Modal.getOrCreateInstance($("profileModal"));
      $("profile-fullname").value = user.displayName || "";     // Google name pre-filled, editable
      $("profile-mobile").value = "";
      $("profile-error").textContent = "";

      $("profile-form").onsubmit = async (e) => {
        e.preventDefault();
        $("profile-error").textContent = "";
        $("profile-save-btn").disabled = true;
        try {
          await AccessManager.completeProfile($("profile-fullname").value, $("profile-mobile").value);
          modal.hide();
          resolve(true);
        } catch (err) {
          $("profile-error").textContent = err.message;
          $("profile-save-btn").disabled = false;
        }
      };
      $("profile-signout-btn").onclick = () => { modal.hide(); logoutUser(); };
      modal.show();
    });
  }
  return { show };
})();
```

`signInWithGoogle()` itself does not change. The gate runs from `onAuthStateChanged` (7.4), so it also covers a Google user who closes the tab and comes back later.

**7.4 `onAuthStateChanged`: refresh the token, load access, show the gate**

The `email_verified` claim is baked into the ID token. Without a refresh, a user who just verified their email is rejected by the rules for up to an hour.

```js
auth.onAuthStateChanged((user) => {
  if (user) {
    if (registrationInProgress) return;                  // NEW: the register handler is still saving the profile
    user.reload().then(async () => {
      const freshUser = auth.currentUser;
      if (freshUser && !freshUser.emailVerified) { /* unchanged: sign out, show login */ return; }

      await freshUser.getIdToken(true);                  // NEW: pick up email_verified=true
      currentUser = freshUser;
      await AccessManager.init(freshUser);               // NEW: live access listener
      if (AccessManager.needsProfile()) {                // NEW: no name/mobile yet
        hideGlobalLoader();
        await ProfileGate.show(freshUser);               // blocks until saved
      }
      updateUIForLogin();
      showDashboard();
      performMorningSync();                              // after the gate: the manifest read needs a complete profile
      hideGlobalLoader();
    }).catch(/* unchanged */);
  } else {
    AccessManager.stop();                                // NEW
    /* unchanged logout branch */
  }
});
```

**7.5 React to access changes (banner + suspension)**

```js
AccessManager.onChange((s) => {
  renderAccessBanner(s);
  if (s.status === "suspended") { toastr.error("Your account has been suspended. Contact the admin."); logoutUser(); }
});

function renderAccessBanner(s) {
  const el = document.getElementById("access-banner");
  if (!el || !ACCESS_ENFORCEMENT) return;
  if (s.isAdmin || s.status === "verified") { el.classList.add("d-none"); return; }
  el.classList.remove("d-none");
  el.textContent = s.status === "pending"
    ? "Your account is waiting for admin approval. You can take the open chapters now; other chapters unlock after approval."
    : "We could not load your access. Please refresh the page.";
}
```

**7.6 Shared-device logout.** Your `config.js` turns on Firestore offline persistence, which stores documents on the device. Clear it on logout:

```js
async function logoutUser() {
  await auth.signOut();
  try { await firebase.firestore().terminate(); await firebase.firestore().clearPersistence(); } catch (e) { console.warn(e); }
  location.reload();
}
```

**7.7 Rollout switch.** While `ACCESS_ENFORCEMENT = false` (before cutover), the popup never appears and a failed profile save during registration is ignored. At cutover it switches on for everyone.

**Done when:**

- A brand-new email account cannot register without a valid name and mobile, and its `users/{uid}` doc has both, with `status: "pending"`.
- A brand-new Google account sees the popup, cannot close it, and after saving gets `status: "pending"` and the banner.
- A migrated user sees the popup once, then never again.

---

### STEP 8 — Client: UI in `quiz.js`, `index.html`, `styles.css` (4 h)

**8.1 `index.html`**

- Banner, directly under the navbar: `<div id="access-banner" class="alert alert-warning text-center rounded-0 mb-0 d-none" role="status"></div>`
- Scripts, in this order (bump all `?v=` values so cached old JS is not served):

```html
<script src="config.js?v=1.1"></script>
...
<script src="utils.js?v=1.7"></script>
<script src="access-config.js?v=1.0"></script>   <!-- NEW -->
<script src="access.js?v=1.0"></script>          <!-- NEW -->
<script src="auth.js?v=1.4"></script>
<script src="quiz.js?v=2.6"></script>
```

**8.2 `renderSubjects`**: on each subject card show unlocked progress, e.g. `3 of 12 chapters unlocked` (count `chapterIdOf(...)` ids where `AccessManager.canAccess(id)`).

**8.3 `renderChapters`**: for each chapter, compute `locked = !AccessManager.canAccess(fullChapterId)` and render a different card:

```js
if (locked) {
  const requested = AccessManager.hasRequested(fullChapterId);
  actionHtml = requested
    ? `<button class="btn btn-outline-secondary w-100" disabled><i class="bi bi-hourglass-split me-1"></i>Request sent</button>`
    : `<button class="btn btn-outline-primary w-100 request-btn"><i class="bi bi-lock-fill me-1"></i>Request access</button>`;
  statusChip = '<span class="badge bg-dark"><i class="bi bi-lock-fill"></i> Locked</span>';
  scoreHtml = "";               // hide Review/Retake: review needs the questions
}
col.querySelector(".request-btn")?.addEventListener("click", async (e) => {
  e.target.disabled = true;
  try { await AccessManager.requestAccess(fullChapterId); toastr.success("Request sent to the admin."); renderChapters(subjectKey); }
  catch { e.target.disabled = false; toastr.error("Could not send the request."); }
});
```

Also add `.is-locked` styling in `styles.css`:

```css
.chapter-card.is-locked { opacity: .8; border: 1px dashed var(--border-color) !important; }
```

**8.4 Live updates.** When an admin grants access, the lock should open without a refresh:

```js
let testView = null;                         // set to "subjects" in renderSubjects, "chapters" in renderChapters
AccessManager.onChange(() => {
  const visible = document.getElementById("test-selection-section")?.style.display !== "none";
  if (!visible) return;
  testView === "chapters" ? renderChapters(currentChapterSubject) : renderSubjects();
});
```

**8.5 `loadQuiz`**: guard at the very top, **after** `currentChapterId` is computed and **before** `showStartModal`. This covers every entry point, including Start, Retake, Resume and Review.

```js
await AccessManager.whenReady();
if (!AccessManager.canAccess(currentChapterId)) {
  toastr.warning("This chapter is locked. Request access from the chapter list.");
  return showTestSelection();
}
```

And in the existing `catch` of `loadQuiz`, handle the server-side denial (stale tab, tampered client):

```js
} catch (e) {
  if (e && e.name === "AccessDeniedError") {
    document.getElementById("startQuizModal") && bootstrap.Modal.getInstance(document.getElementById("startQuizModal"))?.hide();
    toastr.error("You do not have access to this chapter.");
    return showTestSelection();
  }
  /* existing handling */
}
```

**8.6 Revision tests** (these fetch many chapters at once, so they were a bypass candidate):

- `openRevisionModal`: render locked chapters' checkboxes as `disabled` with a lock icon and the label "Locked".
- `generateRevisionTest`: filter the checked boxes by `AccessManager.canAccess(...)` and wrap each `fetchQuizQuestions` in `try/catch`. On `AccessDeniedError`, skip that chapter and show one toast ("Skipped locked chapters"). If nothing is left, stop.

**8.7 In-progress chapters**: in `getInProgressChapterIds()`, drop ids that fail `canAccess` so locked chapters never show "Continue".

**8.8 Other `loadQuiz(` call sites** (`quiz.js` around lines 396, 969, 2722, and `dashboard.js` review buttons): no code change needed, since the guard in 8.5 covers them. Open each one in testing to confirm.

**8.9 Retry tests (existing bug found during review).** `retryFiltered()` sets `currentChapterId = "retry_" + Date.now()`, and `saveResultToCloud` only skips `chapter_stats` for ids starting with `revision_`. So every retry test today creates a junk `chapter_stats/retry_<timestamp>` document with its own leaderboard. Fix it, otherwise the new rules will also reject that write:

```js
// quiz.js, saveResultToCloud
if (!currentChapterId.startsWith("revision_") && !currentChapterId.startsWith("retry_")) {
```

**8.10 Access removed while a student is taking the test.** The questions are already on the screen, so the student can finish and see the score. Saving the result is refused by the rules (the chapter is no longer readable). Say so clearly instead of showing a generic failure. In the `catch` of `db.collection("results").add(...)` in `saveResultToCloud`:

```js
if (e && e.code === "permission-denied") {
  toastr.warning("Your access to this chapter was removed while you were taking the test, so this result was not saved.");
  return;                      // no retry button: retrying would be refused again
}
```

**Done when:** a pending user sees locks on everything except open chapters, can request access, and cannot start, retake, resume, review or batch-revise a locked chapter.

---

### STEP 9 — Admin dashboard: Users and Chapter Access tabs (`admin.html`, new `admin-users.js`, 9–11 h)

**9.1 `admin.html`**

- Load `access-config.js` before `utils.js`, and `admin-users.js` after `admin.js`.
- Add a tab bar inside `#admin-dashboard-section`: **Analysis** (existing content) | **Users** | **Requests (n)** | **Chapter Access**.
- Users tab markup: filter buttons (Pending / Verified / Suspended / All), one search box (email prefix, or a mobile number), a table with columns **Name, Email, Mobile, Status, Registered, Last login, Chapters, Actions**, and a "Load more" button.
- Modal `#access-modal`: header with the user's email and status; two small inputs `#access-fullname` and `#access-mobile` (so the admin can correct contact details); a search box; a container `#access-tree`; footer with Save / Cancel.

**9.2 `admin-users.js`**

All user-controlled text (email, full name, mobile) is inserted with `textContent`, never `innerHTML`. A hostile name rendered in the admin page would otherwise run script in an admin session.

```js
/* admin-users.js */
const AdminUsers = (() => {
  const PAGE = 25;
  let filter = "pending", lastDoc = null, current = null;   // current = { uid, loadedAtMs, draft:Set, data }
  const FV = () => firebase.firestore.FieldValue;
  const me = () => firebase.auth().currentUser.uid;
  const $ = (id) => document.getElementById(id);

  function badge(status) {
    const s = document.createElement("span");
    s.className = "badge " + ({ pending: "bg-warning text-dark", verified: "bg-success", suspended: "bg-danger" }[status] || "bg-secondary");
    s.textContent = status; return s;
  }
  function btn(label, cls, fn) { const b = document.createElement("button"); b.className = "btn btn-sm " + cls; b.textContent = label; b.onclick = fn; return b; }

  async function loadPage(reset) {
    if (reset) { lastDoc = null; $("users-body").replaceChildren(); }
    let q = db.collection("users");
    const term = $("users-search").value.trim().toLowerCase();
    if (term && /^[+\d][\d\s\-+()]*$/.test(term)) q = q.where("mobile", "==", normalizeMobile(term) || "invalid");   // digits -> exact mobile
    else if (term) q = q.orderBy("emailLower").startAt(term).endAt(term + "\uf8ff");                                   // letters -> email prefix
    else {
      if (filter !== "all") q = q.where("status", "==", filter);
      q = q.orderBy("createdAt", "desc");
    }
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.limit(PAGE).get();
    snap.forEach((d) => $("users-body").appendChild(row(d.id, d.data())));
    lastDoc = snap.docs[snap.docs.length - 1] || null;
    $("users-more").classList.toggle("d-none", snap.size < PAGE);
  }

  function row(uid, u) {
    const tr = document.createElement("tr");
    const cell = (node) => { const td = document.createElement("td"); td.append(node); tr.appendChild(td); };
    cell(u.fullName || "—");                       // plain text only, never innerHTML
    cell(u.email || "");
    const phone = document.createElement("span");
    if (/^\+\d{10,15}$/.test(u.mobile || "")) { const a = document.createElement("a"); a.href = "tel:" + u.mobile; a.textContent = u.mobile; phone.append(a); }
    else phone.textContent = "—";
    cell(phone);
    cell(badge(u.status));
    cell(u.createdAt ? u.createdAt.toDate().toLocaleDateString() : "—");
    cell(u.lastLoginAt ? u.lastLoginAt.toDate().toLocaleDateString() : "—");
    cell(String((u.grantedChapters || []).length));
    const actions = document.createElement("div"); actions.className = "d-flex gap-1";
    if (u.status !== "verified") actions.append(btn("Verify", "btn-success", () => setStatus(uid, u, "verified")));
    if (u.status !== "suspended") actions.append(btn("Suspend", "btn-outline-danger", () => setStatus(uid, u, "suspended")));
    actions.append(btn("Manage access", "btn-primary", () => openAccess(uid)));
    cell(actions);
    return tr;
  }

  async function setStatus(uid, u, status) {
    if (status === "suspended" && !confirm(`Suspend ${u.email}? They lose access to everything immediately.`)) return;
    const batch = db.batch();
    batch.update(db.collection("users").doc(uid), {
      status, verifiedBy: me(), verifiedAt: FV().serverTimestamp(),
    });
    batch.set(db.collection("access_log").doc(), { adminUid: me(), targetUid: uid, action: "status:" + status, added: [], removed: [], at: FV().serverTimestamp() });
    await batch.commit();
    toastr.success(`${u.email}: ${status}`);
    loadPage(true); refreshBadge();
  }

  // ---------- manage access modal ----------
  async function openAccess(uid) {
    const snap = await db.collection("users").doc(uid).get();
    const data = snap.data();
    current = { uid, data, loadedAtMs: data.accessUpdatedAt ? data.accessUpdatedAt.toMillis() : 0, draft: new Set(data.grantedChapters || []) };
    $("access-modal-title").textContent = data.email;       // textContent only
    $("access-fullname").value = data.fullName || "";
    $("access-mobile").value = data.mobile || "";
    if (data.status !== "verified") toastr.warning("This user is not verified yet. Grants take effect only after you verify them.");
    await renderTree();
    bootstrap.Modal.getOrCreateInstance($("access-modal")).show();
  }

  async function renderTree() {
    const manifest = await DataManager.fetchQuizManifest();
    const tree = $("access-tree"); tree.replaceChildren();
    for (const subject of Object.keys(manifest).sort()) {
      const ids = Object.keys(manifest[subject]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((k) => ({ key: k, id: chapterIdOf(subject, k) }));
      const box = document.createElement("div"); box.className = "mb-3";
      const head = document.createElement("label"); head.className = "fw-bold d-block";
      const all = document.createElement("input"); all.type = "checkbox"; all.className = "form-check-input me-2";
      const grantable = ids.filter((c) => !OPEN_CHAPTER_SET.has(c.id));
      all.checked = grantable.length > 0 && grantable.every((c) => current.draft.has(c.id));
      all.onchange = () => { grantable.forEach((c) => (all.checked ? current.draft.add(c.id) : current.draft.delete(c.id))); renderTree(); };
      head.append(all, subject); box.append(head);
      ids.forEach((c) => {
        const l = document.createElement("label"); l.className = "d-block ms-4";
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.className = "form-check-input me-2";
        const open = OPEN_CHAPTER_SET.has(c.id);
        cb.checked = open || current.draft.has(c.id); cb.disabled = open;
        cb.onchange = () => (cb.checked ? current.draft.add(c.id) : current.draft.delete(c.id));
        l.append(cb, c.key, open ? " (open for everyone)" : ""); box.append(l);
      });
      tree.append(box);
    }
    // typo guard for the open list
    const known = new Set(Object.entries(manifest).flatMap(([s, ch]) => Object.keys(ch).map((k) => chapterIdOf(s, k))));
    const unknown = OPEN_CHAPTERS.filter((id) => !known.has(id));
    if (unknown.length) toastr.warning("access-config.js lists chapters not in the manifest: " + unknown.join(", "));
  }

  async function saveAccess() {
    const ref = db.collection("users").doc(current.uid);
    const logRef = db.collection("access_log").doc();
    const next = [...current.draft].filter((id) => !OPEN_CHAPTER_SET.has(id)).sort();

    // optional contact corrections made by the admin
    const contact = {};
    const nameIn = $("access-fullname").value, mobIn = $("access-mobile").value;
    if (nameIn.trim() && cleanFullName(nameIn) !== (current.data.fullName || "")) {
      const err = validateFullName(nameIn); if (err) return toastr.error(err);
      contact.fullName = cleanFullName(nameIn);
    }
    if (mobIn.trim() && normalizeMobile(mobIn) !== (current.data.mobile || "")) {
      const m = normalizeMobile(mobIn); if (!m) return toastr.error("Invalid mobile number.");
      contact.mobile = m;
    }
    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const d = snap.data();
        const nowMs = d.accessUpdatedAt ? d.accessUpdatedAt.toMillis() : 0;
        if (nowMs !== current.loadedAtMs) throw new Error("CHANGED");           // another admin edited meanwhile
        const prev = new Set(d.grantedChapters || []);
        tx.update(ref, { grantedChapters: next, ...contact, accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() });
        tx.set(logRef, {
          adminUid: me(), targetUid: current.uid, action: "access_update", contactChanged: Object.keys(contact),
          added: next.filter((x) => !prev.has(x)), removed: [...prev].filter((x) => !next.includes(x)),
          at: FV().serverTimestamp(),
        });
      });
      toastr.success("Access saved. The user sees it instantly.");
      bootstrap.Modal.getInstance($("access-modal")).hide(); loadPage(true);
    } catch (e) {
      if (e.message === "CHANGED") { toastr.error("Someone else changed this user. Reloading."); openAccess(current.uid); }
      else { console.error(e); toastr.error("Save failed."); }
    }
  }

  // ---------- requests ----------
  async function loadRequests() {
    const snap = await db.collection("access_requests").where("status", "==", "open").orderBy("createdAt").limit(100).get();
    const body = $("requests-body"); body.replaceChildren();
    // look up each requester's name and mobile once
    const uids = [...new Set(snap.docs.map((d) => d.data().uid))];
    const profiles = {};
    await Promise.all(uids.map(async (id) => { const p = await db.collection("users").doc(id).get(); profiles[id] = p.exists ? p.data() : {}; }));
    snap.forEach((d) => {
      const r = d.data(); const p = profiles[r.uid] || {}; const tr = document.createElement("tr");
      [p.fullName || "—", r.email, p.mobile || "—", r.chapterId, r.createdAt ? r.createdAt.toDate().toLocaleString() : ""]
        .forEach((t) => { const td = document.createElement("td"); td.textContent = t; tr.appendChild(td); });
      const td = document.createElement("td"); td.className = "d-flex gap-1";
      td.append(btn("Approve", "btn-success", () => resolveRequest(d.id, r, true)), btn("Dismiss", "btn-outline-secondary", () => resolveRequest(d.id, r, false)));
      tr.appendChild(td); body.appendChild(tr);
    });
    $("requests-count").textContent = snap.size >= 100 ? "99+" : String(snap.size);
  }

  async function resolveRequest(id, r, approve) {
    const batch = db.batch();
    if (approve) batch.update(db.collection("users").doc(r.uid), {
      grantedChapters: FV().arrayUnion(r.chapterId), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp(),
    });
    batch.delete(db.collection("access_requests").doc(id));
    batch.set(db.collection("access_log").doc(), { adminUid: me(), targetUid: r.uid, action: approve ? "request_approved" : "request_dismissed", added: approve ? [r.chapterId] : [], removed: [], at: FV().serverTimestamp() });
    await batch.commit(); toastr.success(approve ? "Approved" : "Dismissed"); loadRequests();
  }

  async function refreshBadge() {
    const s = await db.collection("users").where("status", "==", "pending").limit(100).get();
    $("pending-count").textContent = s.size >= 100 ? "99+" : String(s.size);
  }

  function init() {
    document.querySelectorAll("[data-user-filter]").forEach((b) => (b.onclick = () => { filter = b.dataset.userFilter; $("users-search").value = ""; loadPage(true); }));
    $("users-search").addEventListener("input", debounce(() => loadPage(true), 350));
    $("users-more").onclick = () => loadPage(false);
    $("access-save-btn").onclick = saveAccess;
    loadPage(true); loadRequests(); refreshBadge();
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  return { init };
})();
```

**9.3 Wire it into `admin.js`**

- In the `onAuthStateChanged` success branch (after `showDashboard(); await loadSubjects();`) call `AdminUsers.init();`.
- **Replace `loadAllUserEmails()`** (it scans the entire `results` collection on every admin load) with a query on `users`, ordered by `emailLower`. This cuts reads and also lists users who have never taken a test.
- Keep `admins/{uid}` as the only admin check.

The requests table gets matching columns: **Name, Email, Mobile, Chapter, Requested, Actions**.

**Done when:** an admin can see each user's name and mobile, search by email or by mobile number, verify a pending user, correct a mistyped number, open the modal, tick a subject (all its chapters), save, and the student's lock icons disappear within a second without a refresh. A second admin editing the same user at the same time gets the "changed" error rather than silently overwriting.

### 9.4 Chapter Access tab: remove a chapter from every user in one click

**What it does.** The admin picks a subject and chapter. The tab shows how many users currently hold that chapter and the first 25 names. One red button, **Remove access for all users**, takes the chapter away from all of them. Students see the lock return live (their listener fires and the cached questions are purged).

**How it works.** Grants live in each user's `grantedChapters` array, so the tab finds every holder with `where("grantedChapters", "array-contains", chapterId)` and removes the id with `arrayRemove`. Firestore allows 500 writes per batch, so it works in **chunks of 400**.

- Each chunk is **one atomic batch**: 400 user updates plus **one `access_log` entry that lists exactly those user ids**, all sharing a `runId`.
- It **loops until the query returns nobody**, then runs a **verification query**. If anyone still holds the chapter (for example an admin granted it mid-run), it says so and the admin clicks again.
- **Safe to re-run.** If the browser closes halfway, running it again only finds the users who still have the chapter.
- **Typed confirmation.** The admin must type the chapter key exactly before the button works.
- **Undo.** The log has the user ids, so **Undo** gives the chapter back to exactly those users with `arrayUnion`. The recent-runs table keeps the Undo button.
- **Open chapters are protected.** If the chapter is listed in `OPEN_CHAPTERS`, removing grants would change nothing, so the button is disabled and a note explains how to close it (edit the JS list, deploy rules and site).
- The same update writes `accessUpdatedAt`, so an admin who has that user's Manage access dialog open gets the "someone else changed this user" message instead of silently overwriting.
- Open **access requests** for that chapter stay in the Requests queue; the admin dismisses them there.

**Markup** (inside `#admin-dashboard-section`, as the fourth tab; the confirm dialog goes with your other modals):

```html
<div id="tab-chapter-access" class="d-none">
  <div class="row g-2 mb-3">
    <div class="col-md-5"><select id="ca-subject" class="form-select" aria-label="Subject"></select></div>
    <div class="col-md-7"><select id="ca-chapter" class="form-select" aria-label="Chapter"></select></div>
  </div>
  <div id="ca-open-warning" class="alert alert-info d-none">
    This chapter is open for everyone through <code>access-config.js</code>, so removing individual grants changes nothing.
    To close it, remove it from <code>OPEN_CHAPTERS</code>, then deploy the rules and the site.
  </div>
  <div class="card mb-4"><div class="card-body">
    <div class="fw-bold mb-2" id="ca-count">Select a chapter</div>
    <ul id="ca-list" class="small text-muted mb-3"></ul>
    <button id="ca-revoke-btn" class="btn btn-danger" disabled>Remove access for all users</button>
    <div id="ca-result" class="mt-3" role="status"></div>
  </div></div>
  <h6 class="fw-bold">Recent bulk removals</h6>
  <table class="table table-sm align-middle"><tbody id="ca-runs"></tbody></table>
</div>

<div class="modal fade" id="ca-confirm-modal" tabindex="-1" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
    <div class="modal-header"><h5 class="modal-title">Remove access for all users?</h5></div>
    <div class="modal-body">
      <p id="ca-confirm-text"></p>
      <label for="ca-confirm-input" class="form-label small fw-bold">Type the chapter key to confirm</label>
      <input id="ca-confirm-input" class="form-control" autocomplete="off" />
    </div>
    <div class="modal-footer">
      <button type="button" class="btn btn-light" data-bs-dismiss="modal">Cancel</button>
      <button type="button" class="btn btn-danger" id="ca-confirm-btn" disabled>Remove for everyone</button>
    </div>
  </div></div>
</div>
```

**Logic** (add to `admin-users.js`; all user text goes in with `textContent`):

```js
const ChapterAccess = (() => {
  const BULK_CHUNK = 400;                      // set to 20 only if the Step 3 batch test fails
  const $ = (id) => document.getElementById(id);
  const FV = () => firebase.firestore.FieldValue;
  const me = () => firebase.auth().currentUser.uid;
  let manifest = null, chapterId = null, chapterKey = "";

  const holders = (n) => db.collection("users").where("grantedChapters", "array-contains", chapterId).limit(n);

  async function init() {
    manifest = await DataManager.fetchQuizManifest();
    const subj = $("ca-subject");
    subj.replaceChildren(new Option("Select subject…", ""));
    Object.keys(manifest).sort().forEach((s) => subj.add(new Option(s, s)));
    subj.onchange = fillChapters;
    $("ca-chapter").onchange = refresh;
    $("ca-revoke-btn").onclick = openConfirm;
    $("ca-confirm-input").oninput = () => { $("ca-confirm-btn").disabled = $("ca-confirm-input").value.trim() !== chapterKey; };
    $("ca-confirm-btn").onclick = revokeForAll;
    loadRecentRuns();
  }

  function fillChapters() {
    const sel = $("ca-chapter"); sel.replaceChildren(new Option("Select chapter…", ""));
    const s = $("ca-subject").value;
    if (s) Object.keys(manifest[s]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).forEach((k) => sel.add(new Option(k, k)));
    refresh();
  }

  async function refresh() {
    $("ca-result").replaceChildren(); $("ca-list").replaceChildren();
    const s = $("ca-subject").value, k = $("ca-chapter").value;
    if (!s || !k) { chapterId = null; $("ca-count").textContent = "Select a chapter"; $("ca-revoke-btn").disabled = true; return; }
    chapterId = chapterIdOf(s, k); chapterKey = k;
    const isOpen = OPEN_CHAPTER_SET.has(chapterId);
    $("ca-open-warning").classList.toggle("d-none", !isOpen);
    const snap = await holders(1000).get();
    $("ca-count").textContent = snap.empty
      ? "No user has been granted this chapter."
      : `${snap.size >= 1000 ? "1000+" : snap.size} user(s) have been granted this chapter.`;
    snap.docs.slice(0, 25).forEach((d) => {
      const u = d.data(); const li = document.createElement("li");
      li.textContent = `${u.fullName || "—"} · ${u.email || ""} · ${u.mobile || ""}`;
      $("ca-list").appendChild(li);
    });
    $("ca-revoke-btn").disabled = isOpen || snap.empty;
  }

  function openConfirm() {
    $("ca-confirm-text").textContent = `This removes "${chapterKey}" from every user who has it. They lose access immediately. You can undo it afterwards.`;
    $("ca-confirm-input").value = ""; $("ca-confirm-btn").disabled = true;
    bootstrap.Modal.getOrCreateInstance($("ca-confirm-modal")).show();
  }

  async function revokeForAll() {
    const id = chapterId, key = chapterKey;
    bootstrap.Modal.getInstance($("ca-confirm-modal")).hide();
    $("ca-revoke-btn").disabled = true;
    const runId = db.collection("access_log").doc().id;
    const say = (t) => { $("ca-result").textContent = t; };
    let total = 0;
    try {
      for (let pass = 0; pass < 100; pass++) {                       // 100 x 400 = 40,000 users maximum per click
        const snap = await db.collection("users").where("grantedChapters", "array-contains", id).limit(BULK_CHUNK).get();
        if (snap.empty) break;
        const uids = [], batch = db.batch();
        snap.forEach((d) => {
          uids.push(d.id);
          batch.update(d.ref, { grantedChapters: FV().arrayRemove(id), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() });
        });
        batch.set(db.collection("access_log").doc(), {
          adminUid: me(), action: "bulk_revoke", chapterId: id, runId, targetUids: uids, added: [], removed: [id], at: FV().serverTimestamp(),
        });
        await batch.commit();                                          // 400 updates + 1 log entry, all or nothing
        total += uids.length; say(`Removed from ${total} user(s)…`);
      }
      const left = await db.collection("users").where("grantedChapters", "array-contains", id).limit(1).get();
      if (!left.empty) { say(`Removed from ${total} user(s), but someone still has it (granted during the run?). Click again to finish.`); toastr.warning("Not finished. Run it again."); }
      else { say(`Done. "${key}" removed from ${total} user(s). Nobody has it any more.`); toastr.success("Access removed for everyone."); }
    } catch (e) {
      console.error(e);
      say(`Stopped after ${total} user(s). Nothing is lost: click the button again to continue.`);
      toastr.error("Bulk removal was interrupted.");
    } finally { refresh(); loadRecentRuns(); }
  }

  async function undo(runId, id) {
    if (!confirm("Give this chapter back to everyone it was removed from in that run?")) return;
    const logs = await db.collection("access_log").where("runId", "==", runId).where("action", "==", "bulk_revoke").get();
    const uids = logs.docs.flatMap((d) => d.data().targetUids || []);
    let restored = 0;
    try {
      for (let i = 0; i < uids.length; i += BULK_CHUNK) {
        const part = uids.slice(i, i + BULK_CHUNK), batch = db.batch();
        part.forEach((uid) => batch.update(db.collection("users").doc(uid),
          { grantedChapters: FV().arrayUnion(id), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() }));
        batch.set(db.collection("access_log").doc(), {
          adminUid: me(), action: "bulk_restore", chapterId: id, runId, targetUids: part, added: [id], removed: [], at: FV().serverTimestamp(),
        });
        await batch.commit(); restored += part.length;
      }
      toastr.success(`Restored for ${restored} user(s).`);
    } catch (e) {
      // most likely a student profile was deleted in the console since; remove that id from the log run and retry
      console.error(e); toastr.error(`Restored ${restored} user(s), then stopped. See the console.`);
    }
    loadRecentRuns(); refresh();
  }

  async function loadRecentRuns() {
    const snap = await db.collection("access_log").where("action", "in", ["bulk_revoke", "bulk_restore"]).orderBy("at", "desc").limit(60).get();
    const runs = new Map();                                            // runId -> summary
    snap.forEach((d) => {
      const l = d.data(); const r = runs.get(l.runId) || { chapterId: l.chapterId, revoked: 0, restored: false, at: l.at };
      if (l.action === "bulk_revoke") r.revoked += (l.targetUids || []).length; else r.restored = true;
      runs.set(l.runId, r);
    });
    const body = $("ca-runs"); body.replaceChildren();
    runs.forEach((r, runId) => {
      const tr = document.createElement("tr");
      [r.at ? r.at.toDate().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", r.chapterId, `${r.revoked} user(s)`].forEach((t) => {
        const td = document.createElement("td"); td.textContent = t; tr.appendChild(td);
      });
      const td = document.createElement("td");
      if (r.restored) td.textContent = "Restored";
      else { const b = document.createElement("button"); b.className = "btn btn-sm btn-outline-secondary"; b.textContent = "Undo"; b.onclick = () => undo(runId, r.chapterId); td.appendChild(b); }
      tr.appendChild(td); body.appendChild(tr);
    });
  }

  return { init };
})();
```

**Wire it up.** In `admin.js`, right after `AdminUsers.init();` call `ChapterAccess.init();`, and show `#tab-chapter-access` when its tab is clicked (same pattern as the other tabs).

**Done when:**
- Choosing a chapter shows how many users hold it and the first 25 names. The button is disabled when nobody holds it, or when the chapter is in `OPEN_CHAPTERS` (with the explanation shown).
- The confirm button stays disabled until the chapter key is typed exactly.
- After confirming, every holder loses the chapter, their locks return live without a refresh, and the tab says nobody has it any more.
- **Undo** restores exactly those users. Closing the browser mid-run and running it again finishes the job.

---

### STEP 10 — End-to-end verification (3 h)

#### 10.1 Manual tamper tests (run in the student site's DevTools console)

Because `firebase` is a global in your pages, these hit the real backend exactly as an attacker would.

```js
// A. Read a locked chapter directly, bypassing the UI                 -> must fail
firebase.firestore().collection("quizzes").doc("<LockedChapterId>").get().then(console.log).catch(e => console.log(e.code));
//    expect: permission-denied

// B. Scrape the whole collection                                       -> must fail
firebase.firestore().collection("quizzes").get().catch(e => console.log(e.code));

// C. Promote yourself                                                  -> must fail
const uid = firebase.auth().currentUser.uid;
firebase.firestore().doc("users/" + uid).update({ status: "verified" }).catch(e => console.log(e.code));
firebase.firestore().doc("users/" + uid).update({ grantedChapters: ["<LockedChapterId>"] }).catch(e => console.log(e.code));

// D. Delete your profile and recreate it                               -> delete must fail
firebase.firestore().doc("users/" + uid).delete().catch(e => console.log(e.code));

// E. Tamper the open list in the UI, then click the locked chapter     -> UI opens, data still denied
OPEN_CHAPTER_SET.add("<LockedChapterId>");   // then click Start: expect the "You do not have access" toast

// F. Skip the form: create your own profile with no name / mobile / a fake mobile  -> must fail
const U = firebase.firestore.FieldValue.serverTimestamp(), em = firebase.auth().currentUser.email;
firebase.firestore().doc("users/" + uid).set({ email: em, emailLower: em.toLowerCase(), status: "pending", grantedChapters: [], createdAt: U, lastLoginAt: U }).catch(e => console.log(e.code));
firebase.firestore().doc("users/" + uid).set({ email: em, emailLower: em.toLowerCase(), fullName: "X Y", mobile: "12345", status: "pending", grantedChapters: [], createdAt: U, lastLoginAt: U }).catch(e => console.log(e.code));

// G. Change your name or mobile after they were saved                          -> must fail
firebase.firestore().doc("users/" + uid).update({ mobile: "+919000000000" }).catch(e => console.log(e.code));

// H. Google user with no profile yet: read an OPEN chapter                      -> must fail (no contact on file)
firebase.firestore().collection("quizzes").doc("<OpenChapterId>").get().catch(e => console.log(e.code));
```

Repeat A with a **pending** user who has a grant, a **suspended** user, and a **verified** user without that grant.

#### 10.2 Playwright scenarios (extend `e2e_smoke.js` / `full_ui_test.js`)

| # | Scenario | Expected |
|---|---|---|
| 1 | Register, verify email, first login | `users/{uid}` created as `pending`; banner visible |
| 2 | Pending user opens an open chapter | Quiz starts |
| 3 | Pending user sees a locked chapter | Lock badge and "Request access"; no Start button |
| 4 | Click "Request access" twice | One request doc; second click shows "Request sent" |
| 5 | Admin verifies the user | Banner disappears live |
| 6 | Admin grants a chapter | Lock opens live, no refresh; quiz starts |
| 7 | Admin revokes it | Lock returns live; IndexedDB `quiz_questions_<id>` is gone |
| 8 | Revoked user opens a saved "Continue" quiz | Blocked with the locked message |
| 9 | Revision test with a mix of open, granted and locked chapters | Locked ones disabled; test generated from the rest |
| 10 | Admin suspends the user while the user is online | User is signed out with a toast |
| 11 | Log out, log in as a different user on the same browser | No cached questions or half-finished quiz progress from the previous user |
| 12 | Admin opens any chapter in the student UI | Everything unlocked |
| 13 | Two admins edit the same user | Second save shows the "changed" error |
| 14 | Full name set directly in Firestore (bypassing the form) to `<img src=x onerror=alert(1)>` | Shown as plain text in the admin table |
| 15 | Register with empty name, then with a 9-digit mobile | Inline error; no account is created |
| 16 | Register with a valid name and `98765 43210` | Account created; `users/{uid}` has `fullName` and `mobile: "+919876543210"`; verification email sent |
| 17 | Register, but block the profile write (offline test) | Account still created; popup appears at first verified login and blocks until saved |
| 18 | First-time Google login | Popup with the Google name pre-filled; cannot close it with Esc or backdrop; chapters unreachable until saved |
| 19 | Google login, close the popup by signing out, log in again | Popup appears again; no access in between |
| 20 | Migrated user (verified, no name/mobile) logs in | Popup once; after saving, grants work and the popup never returns |
| 21 | Admin searches a user by mobile number and by email prefix | Correct row found in both cases |
| 22 | Admin corrects a user's mobile | Saved; user sees no change in access; `access_log` records `contactChanged` |
| 23 | Grant one chapter to 3 test users, then Chapter Access → remove for all | Count shows 3; after confirming all 3 locks return live; verification says nobody has it |
| 24 | Try the button with the wrong text in the confirm box | Confirm button stays disabled |
| 25 | Select a chapter that is in `OPEN_CHAPTERS` | Button disabled, explanation visible; students still have access |
| 26 | Undo the removal from scenario 23 | Exactly those 3 users have the chapter again |
| 27 | Seed 1,000 users with the chapter (emulator or staging), run the removal | Finishes in 3 chunks, verification passes, one log entry per chunk with its user ids |
| 28 | A student is mid-test when the chapter is removed | Student finishes and sees the score; clear "not saved" message; no retry button |

**Done when:** all 28 pass and A–H return `permission-denied` as described.

---

### STEP 11 — Rollout and cutover (half a day, in this order)

The order matters. **If the rules go live before users have profiles, everyone is locked out.**

| # | Action | Safe because |
|---|---|---|
| 1 | Merge the client code with `ACCESS_ENFORCEMENT = false`; deploy the site | The UI behaves as before. Profile creation errors are tolerated while old rules are in place. |
| 2 | Deploy the admin Users tab | Admins can start seeing users. |
| 3 | `node scripts/migrate-users.js` (dry run), review the report, then `--apply` | Existing users now have `verified` profiles with grants. |
| 4 | Create two test accounts (one pending, one verified with one grant) | Used for the final smoke test. |
| 5 | **Cutover:** re-run `migrate-users.js --apply` (catches newcomers), set `ACCESS_ENFORCEMENT = true`, bump script versions, deploy the site | UI locks switch on. |
| 6 | `npm run deploy:rules` (runs the test suite, then deploys rules and indexes) | Server-side lock goes live. |
| 7 | Run Step 10.1 and a quick pass of 10.2 against production with the test accounts | Confirms the lock holds. |
| 8 | Watch Firestore usage and the rules allow/deny counts for 24–48 h | Spots unexpected denials early. |

**What your existing students will see at cutover:** after their next login they get the "Complete your profile" popup once (name and mobile). Until they save it they can reach nothing, including chapters they already had. Send them a short message before cutover ("you'll be asked for your name and mobile number the next time you log in") so it does not look like a bug.

**Rollback:** redeploy the saved old rules (`firebase deploy --only firestore:rules` using the backup file). The new client keeps working because open rules are a superset. If the problem is only the UI, set `ACCESS_ENFORCEMENT = false` and redeploy the site.

**Stale tabs:** users with an old page open will see "You do not have access" on locked reads until they refresh. The new error toasts and the bumped `?v=` versions limit the confusion.

---

### STEP 12 — Operations runbook

| Task | How |
|---|---|
| Verify a new user | Admin → Users → Pending → Verify |
| Give access to chapters | Users → Manage access → tick chapters or a whole subject → Save |
| Approve a request | Admin → Requests → Approve |
| Revoke chapters | Manage access → untick → Save (takes effect live; cache purged) |
| Remove one chapter from **every** user | Admin → Chapter Access → pick the chapter → **Remove access for all users** → type the chapter key → confirm. Undo stays available in the "Recent bulk removals" table. A chapter that is in `OPEN_CHAPTERS` must be closed by editing that list instead. |
| Block a user completely | Users → Suspend (reads of everything are denied, user is signed out) |
| Make a chapter open for everyone | Edit `OPEN_CHAPTERS` in `access-config.js` → `npm run deploy:rules` → deploy the site. Deploy the rules first so the UI never shows "open" while the server still denies. |
| Make a chapter locked again | Remove it from `OPEN_CHAPTERS` → deploy the site, then the rules. Grant it to anyone who should keep it. |
| Add a new admin | Console → create `admins/{uid}` (nothing in the app can do this by design) |
| Upload new chapters | Same Admin SDK upload as today; they are locked by default |
| Remove a user's data | Firebase Console (the rules forbid client deletes of `users/`) |
| Audit | `access_log` collection (who changed what, when) |

---

## Appendix A — Corner-case register

| Corner | How it is handled |
|---|---|
| User just verified email but token still says unverified | `getIdToken(true)` after `reload()` (Step 7.1) |
| Reading a locked chapter via the Firestore API/DevTools | Rules deny; tested (Step 3, Step 10.1) |
| Scraping the whole `quizzes` collection | `list` is admin-only |
| Self-promotion to verified / granting self chapters | Rules allow only admins to write `status` and `grantedChapters` |
| Delete profile and recreate | Deletes are forbidden; creates must be `pending` with no grants |
| Creating a profile with extra or forged fields | `hasOnly` / `hasAll`, email must match the token, `createdAt == request.time` |
| Pending user holds grants from before verification | Ignored until `status == "verified"` |
| Suspended user | Denied everything, including open chapters and the manifest; signed out live |
| Editing `OPEN_CHAPTERS` in DevTools | Only the UI changes; the server uses the generated list |
| Typo or duplicate in `OPEN_CHAPTERS` | Generator throws; admin modal warns about ids missing from the manifest |
| Open list and rules drifting apart | One source file, generated rules, committed diff, tests render from the same function |
| Fake results for a locked chapter polluting leaderboards | `results` create requires `canReadChapter` (revision ids excepted) |
| Spam access requests for made-up chapters | Request rule requires the chapter doc to exist; doc id is `uid__chapterId` so one request per chapter |
| Revision test mixing locked chapters | Modal disables them; the generator re-filters and handles `AccessDeniedError` |
| Resume / retake / review of a revoked chapter | Single guard in `loadQuiz`, plus server denial |
| Revoked user keeps cached questions | Live purge on every access change, plus the existing cache wipe at login |
| Shared device: user B sees user A's cache or quiz progress | Purge on uid change; `clearPersistence()` on logout |
| Admin sees locks when previewing student UI | `AccessManager` treats admins as fully unlocked |
| Admin account has an unverified email | `isAdmin()` does not require `email_verified` |
| Two admins editing the same user | Transaction compares `accessUpdatedAt`; the second admin gets a clear error |
| XSS via user email or full name in the admin page | Rendered with `textContent` only |
| `permission-denied` shown as "questions not found" | `rethrowDenied` in `fetchWithCache` plus `AccessDeniedError` |
| `utils.js` is also loaded by `admin.html` | Guard checks `typeof AccessManager !== "undefined"` |
| Stale tab after cutover | Bumped script versions, clear error toasts, rollback switch |
| Cost increase from rule lookups | About +1 read per chapter fetch; check usage after launch |
| Missing composite indexes | `firestore.indexes.json` deployed with the rules |
| Typo in admin-granted chapter id | Admin UI builds ids from the manifest, so they cannot be typed by hand |
| Google user closes the popup or the tab | No profile or an incomplete one means the rules deny everything; the popup returns at the next login |
| Skipping the form with DevTools (creating a profile without name/mobile) | `create` requires both fields and checks their shape; tested (Step 3, Step 10.1 F) |
| Fake or garbage mobile numbers | Form normalises to `+91` plus 10 digits starting 6–9; rules require `+` and 10–15 digits |
| Name / mobile edited after verification | Users cannot change them (rules); admin can, and the change is logged |
| Registration: profile save fails after the account is created | Account still works; popup appears at first verified login |
| Registration: `onAuthStateChanged` signs the new user out before the details are saved | `registrationInProgress` flag skips that handler during registration |
| Registered account never verifies its email | Its profile doc exists but is unreadable and grants nothing; admin sees it as pending |
| Name containing HTML or script | Form allows letters, spaces and `. ' -` only; admin UI uses `textContent` anyway (tested with direct writes) |
| Mobile used in a `tel:` link | Only rendered as a link if it matches `+` and digits |
| Same mobile number on several accounts | Not blocked (see R8); admin can search by mobile to find duplicates |
| Different phone formats typed by users | `normalizeMobile()` accepts spaces, dashes, `+91`, `0091`, `91` and leading `0` |
| Personal data (mobile) exposure | `users/{uid}` is readable only by its owner and admins; `access_requests` carry email only |
| Removing a chapter from hundreds or thousands of users (over the 500-writes-per-batch limit) | Chunks of 400; each chunk is one atomic batch with its own log entry; loops until the query is empty |
| Bulk removal interrupted halfway (tab closed, network drop) | Safe to run again: the query only finds users who still have the chapter |
| A grant is made to someone while a bulk removal is running | Final verification query catches it and asks the admin to click again |
| Bulk removal on a chapter that is open for everyone | Button disabled with an explanation; closing it means editing `OPEN_CHAPTERS` |
| Bulk removal clicked by mistake | Typed confirmation first; Undo restores exactly the logged users |
| Another admin has the Manage access dialog open for an affected user | `accessUpdatedAt` changes, so their save gets the "changed" error and reloads |
| Student is mid-test when the chapter is removed | Can finish and see the score; result is refused by the rules and a clear message explains it (Step 8.10) |
| Open access requests for a chapter that was just removed | Stay in the Requests queue until the admin dismisses them |
| 400-write admin batch versus Firestore's per-request rules-lookup limit | Covered by a Step 3 test; fallback is `BULK_CHUNK = 20` |
| Retry / Revision tests use synthetic chapter ids (`retry_…`, `revision_…`) | Results rule accepts both prefixes; bookmarks rule has no chapter check; client skips `chapter_stats` for both (Step 8.9) |

## Appendix B — Residual risks (not fixable with rules alone)

- **R1. Legitimate users can copy what they can see** (screenshots, DevTools). No web app can prevent this.
- **R2. Revoking access does not erase what a user already saw or saved.** Bookmarks keep the text they saved. This is intentional.
- **R3. A compromised admin account can grant anything.** Use a strong password and 2-step verification on admin accounts.
- **R4. `chapter_stats` is written by clients** (the leaderboard transaction in `quiz.js`). Rules only check that the user can access that chapter, not what the numbers are. A server-side function would close this, but it needs the Blaze plan.
- **R5. `app_config/keys` serves the Gemini key to every verified user.** Restrict the key by HTTP referrer in Google Cloud Console, or proxy AI calls through a function later.
- **R7. The mobile number is not verified by SMS/OTP.** A user can type someone else's number. If this matters, add Firebase phone verification (needs the Blaze plan), or have the admin phone new users.
- **R8. One mobile number per account is not enforced.** Enforcing it needs a second collection keyed by number (`mobiles/{number}`) written together with the profile. This can be added later without changing the rest of the design.
- **R9. Mobile numbers are personal data.** Only the owner and admins can read them. Do not export them to places that are not covered by your privacy notice, and tell students why you collect them (the registration form says so).
- **R6. Optional later hardening:** Firebase App Check (blocks scripted use of your public API key) and expiry dates on grants.

## Appendix C — File checklist

| File | Change | Step |
|---|---|---|
| `access-config.js` | **new** (open chapters, id formula, name/mobile validators, rollout switch) | 1 |
| `firestore.rules.template`, `firestore.rules` | **new** (generated) | 2 |
| `scripts/build-rules.js` | **new** | 2 |
| `tests/rules.test.js` | **new** | 3 |
| `scripts/migrate-users.js` | **new** (do not commit credentials; `serviceAccountKey.json` is already ignored) | 4 |
| `access.js` | **new** | 5 |
| `utils.js` | `fetchWithCache` param, `fetchQuizQuestions` guard | 6 |
| `auth.js` | register handler with name/mobile, `ProfileGate`, token refresh, `AccessManager`, banner, logout cleanup | 7 |
| `quiz.js` | `chapterIdOf`, locked cards, `loadQuiz` guard, revision filtering, live re-render | 1, 8 |
| `index.html` | register-only name/mobile fields, "Complete your profile" modal (Step 7); banner, scripts, version bumps (Step 8) | 7, 8 |
| `styles.css` | `.is-locked` | 8 |
| `admin.html` | tabs (Users, Requests, Chapter Access), users table, modals, scripts | 9 |
| `admin-users.js` | **new** (users table with name/mobile, search by mobile, contact correction, requests, **Chapter Access: bulk removal and undo**) | 9 |
| `admin.js` | call `AdminUsers.init()`, replace `loadAllUserEmails` | 9 |
| `firebase.json`, `.firebaserc`, `firestore.indexes.json` | **new** | 0 |
| `package.json` | scripts, dev dependencies | 0 |

## Appendix D — Rough effort

| Step | Hours |
|---|---|
| 0 Prep | 0.5 |
| 1 Config | 0.5 |
| 2 Rules + generator | 3 |
| 3 Rules tests | 3.5 |
| 4 Migration | 1.5 |
| 5 `access.js` | 2 |
| 6 `utils.js` | 1 |
| 7 Registration form, Google profile gate, `auth.js` | 4 |
| 8 Student UI | 4 |
| 9 Admin UI (incl. Chapter Access tab) | 11 |
| 10 E2E + tamper tests | 3 |
| 11 Rollout | 4 |
| **Total** | **~38 h (about 5 working days)** |
