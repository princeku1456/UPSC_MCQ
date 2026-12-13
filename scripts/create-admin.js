// node scripts/create-admin.js <email>
// Creates (or updates) the admins/{uid} document for the given Firebase Auth user.
// Requires serviceAccountKey.json in the repo root (gitignored).
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const email = process.argv[2];
if (!email) {
  console.error("Usage: node scripts/create-admin.js <email>");
  process.exit(1);
}

initializeApp({ credential: cert(require("../serviceAccountKey.json")) });
const db = getFirestore();

(async () => {
  try {
    const user = await getAuth().getUserByEmail(email);
    await db.doc(`admins/${user.uid}`).set({ ok: true, email: user.email, createdAt: new Date() });
    console.log(`Admin created for ${user.email} (${user.uid})`);
  } catch (e) {
    console.error("Failed:", e.message);
    process.exit(1);
  }
})();
