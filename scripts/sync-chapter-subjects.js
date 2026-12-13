// node scripts/sync-chapter-subjects.js            -> dry run, prints the count
// node scripts/sync-chapter-subjects.js --apply    -> writes quiz_metadata/chapter_subjects
//
// Keeps the chapterId -> subject reverse map in sync with quiz_metadata/quiz_manifest.
// Firestore rules use this map so a subject grant automatically covers future chapters.
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
initializeApp({ credential: cert(require("../serviceAccountKey.json")) });
const db = getFirestore();
const APPLY = process.argv.includes("--apply");

(async () => {
  const manifest = (await db.doc("quiz_metadata/quiz_manifest").get()).data() || {};
  const byChapter = {};
  for (const [subject, chapters] of Object.entries(manifest)) {
    for (const key of Object.keys(chapters)) {
      byChapter[subject.replace(/\s+/g, "_") + "_" + key] = subject;
    }
  }
  console.log({ mode: APPLY ? "APPLIED" : "DRY RUN", chapters: Object.keys(byChapter).length });
  if (APPLY) {
    await db.doc("quiz_metadata/chapter_subjects").set(byChapter);
    console.log("Wrote quiz_metadata/chapter_subjects");
  }
})();
