# Setting up a new coaching portal

This is the runbook for turning the UPSC_MCQ portal into a new coaching's
portal (e.g. Adhikaari Gram). Follow it top to bottom.

## 1. Create a Firebase project

1. Create a project in the Firebase console.
2. Enable **Email/Password** and **Google** sign-in under Authentication → Sign-in method.
3. Add a Web app and copy its config object.

## 2. Point the portal at the new project

Edit `brand.config.js`:

- Replace `FIREBASE_CONFIG` with the new web-app config.
- Set `BRAND.name`, `tagline`, `primary`, `accent`, `supportPhone`, and `waitText`.
- Set `logo` to the new logo file path.

Update `.firebaserc` to the new project id:

```json
{ "projects": { "default": "<new-project-id>" } }
```

## 3. Build and deploy rules + indexes

```bash
npm install
npm run deploy:rules
```

This runs the rules tests first, then deploys `firestore.rules` and
`firestore.indexes.json`.

## 4. Create the first admin

Add the service-account key as `serviceAccountKey.json` in the repo root (it is
gitignored), then:

```bash
node scripts/create-admin.js <admin@example.com>
```

The admin must have signed up (or exist) in Firebase Auth first.

## 5. Upload tests

Upload the quiz content using the upload scripts in `Question_JSON/`:

- `uploadToFirbaseQuizData.js` — writes the subject/chapter manifest
  (`quiz_metadata/quiz_manifest`) and, at the same time, the chapter → subject
  reverse map (`quiz_metadata/chapter_subjects`) that subject-level grants rely on.
- `uploadToFirestore.js` — writes the question documents to `quizzes/{chapterId}`.

The reverse map is what lets a user granted a whole subject automatically access
chapters added to that subject later. Because the manifest uploader writes it
automatically, you do **not** need a separate step here.

If you ever update `quiz_metadata/quiz_manifest` by hand (e.g. from the Firebase
console), regenerate the reverse map afterwards:

```bash
npm run sync:subjects
```

## 6. Deploy hosting

```bash
firebase deploy --only hosting
```

Or serve the repo root with any static server for local testing:

```bash
npx serve .
```

## 7. Verify

- Register a new account, verify email, save name + mobile.
- Sign in as admin and verify/grant the user.
- Confirm the student can open granted chapters only.

## Notes

- Keep `serviceAccountKey.json` and any API secret out of git and out of
  client-readable Firestore documents.
- `app_config` is locked down (`allow read, write: if false`).
- The test portal structure (Subjects → Chapters → Start) is unchanged by design.
