// node scripts/migrate-users.js            -> dry run, prints a report
// node scripts/migrate-users.js --apply    -> writes
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
initializeApp({ credential: cert(require("../serviceAccountKey.json")) });
const db = getFirestore();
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
    const page = await getAuth().listUsers(1000, pageToken);
    for (const u of page.users) {
      if (!u.email || !u.emailVerified) { unverified++; continue; }   // they create their own pending profile after verifying
      const ref = db.doc(`users/${u.uid}`);
      if ((await ref.get()).exists) { skipped++; continue; }
      const now = FieldValue.serverTimestamp();
      batch.create(ref, {
        email: u.email, emailLower: u.email.toLowerCase(),   // fullName / mobile are left out on purpose: each user is asked at next login
        status: "verified",
        grantedChapters: [...(attempted.get(u.uid) || [])].sort(),
        grantedSubjects: [],
        createdAt: now, lastLoginAt: now, verifiedBy: "migration", verifiedAt: now,
      });
      created++;
      if (APPLY && ++n === 400) { await batch.commit(); batch = db.batch(); n = 0; }
    }
    pageToken = page.pageToken;
  } while (pageToken);
  if (APPLY && n) await batch.commit();

  // 4. backfill nameLower for existing profiles that already have a name
  let backfilled = 0;
  let b2 = db.batch(), m = 0;
  const usersSnap = await db.collection("users").get();
  for (const d of usersSnap.docs) {
    const data = d.data();
    if (!data.nameLower && data.fullName) {
      b2.update(d.ref, { nameLower: data.fullName.toLowerCase() });
      backfilled++;
      if (APPLY && ++m === 400) { await b2.commit(); b2 = db.batch(); m = 0; }
    }
  }
  if (APPLY && m) await b2.commit();

  console.log({ mode: APPLY ? "APPLIED" : "DRY RUN", created, skipped, unverified, backfilled });
})();
