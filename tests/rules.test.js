const { test, before, after, beforeEach } = require("node:test");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { render, template } = require("../scripts/build-rules.js");

let env;
const _firebaseCompat = (() => {
  const m = require("firebase/compat/app");
  return m.default || m;
})();
const as = (uid, claims = {}) =>
  env.authenticatedContext(uid, { email: `${uid}@x.com`, email_verified: true, ...claims }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const ts = () => _firebaseCompat.firestore.FieldValue.serverTimestamp();
const CONTACT = { fullName: "Test User", nameLower: "test user", mobile: "+919876543210" };
const newProfile = (uid, over = {}) => {
  const fullName = over.fullName ?? CONTACT.fullName;
  return {
    email: `${uid}@x.com`, emailLower: `${uid}@x.com`, ...CONTACT,
    nameLower: fullName.toLowerCase(),
    status: "pending", grantedChapters: [], grantedSubjects: [], createdAt: ts(), lastLoginAt: ts(), ...over,
  };
};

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
    // subject-granted user: no per-chapter grant, but the whole "Polity" subject
    await db.doc("users/subj").set({ email: "subj@x.com", ...CONTACT, status: "verified", grantedChapters: [], grantedSubjects: ["Polity"] });
    // legacy = migrated user who has not been asked for name/mobile yet
    await db.doc("users/legacy").set({ email: "legacy@x.com", status: "verified", grantedChapters: ["Polity_Granted"] });
    // reverse map rules rely on to resolve a chapterId back to its subject
    await db.doc("quiz_metadata/chapter_subjects").set({ Polity_Granted: "Polity", Polity_Locked: "Polity" });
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

// ---- subject grants (a granted subject covers its future chapters too) ----
test("subject grant unlocks a chapter not in grantedChapters", () => assertSucceeds(as("subj").doc("quizzes/Polity_Locked").get()));
test("subject grant unlocks a chapter that also has a per-chapter grant", () => assertSucceeds(as("subj").doc("quizzes/Polity_Granted").get()));
test("pending user cannot use a subject grant",    () => assertFails(as("pend").doc("quizzes/Polity_Locked").get()));
test("chapter missing from reverse map stays locked", () => assertFails(as("subj").doc("quizzes/Polity_Unknown").get()));
test("user cannot grant themselves subjects",      () => assertFails(as("ver").doc("users/ver").update({ grantedSubjects: ["Polity"] })));
test("admin can grant and clear subjects", async () => {
  await assertSucceeds(as("adm").doc("users/ver").update({ grantedSubjects: ["Polity"] }));
  await assertSucceeds(as("adm").doc("users/ver").update({ grantedSubjects: [] }));
});

// ---- secrets are never client-readable ----
test("verified user cannot read app_config", () => assertFails(as("ver").doc("app_config/keys").get()));
test("admin cannot read app_config",         () => assertFails(as("adm").doc("app_config/keys").get()));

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
test("new profile cannot carry subject grants", () => assertFails(as("new16").doc("users/new16").set(newProfile("new16", { grantedSubjects: ["Polity"] }))));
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
test("new profile without nameLower is rejected", () => { const p = newProfile("new13"); delete p.nameLower; return assertFails(as("new13").doc("users/new13").set(p)); });
test("nameLower must match fullName",          () => assertFails(as("new14").doc("users/new14").set(newProfile("new14", { nameLower: "wrong" }))));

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
test("admin can correct name and mobile",      () => assertSucceeds(as("adm").doc("users/ver").update({ fullName: "Corrected Name", nameLower: "corrected name", mobile: "+919123456789" })));
test("admin cannot set an invalid mobile",     () => assertFails(as("adm").doc("users/ver").update({ mobile: "abc" })));

test("admin can verify",              () => assertSucceeds(as("adm").doc("users/pend").update({ status: "verified", verifiedBy: "adm", verifiedAt: ts() })));
test("admin cannot set bogus status", () => assertFails(as("adm").doc("users/pend").update({ status: "god" })));
test("admin cannot edit email",       () => assertFails(as("adm").doc("users/pend").update({ email: "other@x.com" })));
test("admin can remove one chapter from 400 users in a single batch", async () => {
  // Also checks that a big admin batch stays inside Firestore's per-request rules-lookup limit.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore(); const seed = db.batch();
    for (let i = 0; i < 400; i++)
      seed.set(db.doc(`users/bulk${i}`), { email: `b${i}@x.com`, ...CONTACT, status: "verified", grantedChapters: ["Polity_Granted", "Polity_Locked"] });
    await seed.commit();
  });
  const FV = _firebaseCompat.firestore.FieldValue;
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
test("user can create a full bookmark",      () => assertSucceeds(as("ver").collection("bookmarks").add({
  userId: "ver", chapterId: "Polity_Granted", chapterName: "Granted", subject: "Polity",
  text: "q", options: ["a", "b", "c", "d"], correctAnswer: 0, explanation: "e", savedAtMs: 1, savedAt: ts(),
})));
test("user can list own bookmarks", async () => {
  await env.withSecurityRulesDisabled((c) => c.firestore().doc("bookmarks/b1").set({ userId: "ver", text: "q" }));
  await assertSucceeds(as("ver").collection("bookmarks").where("userId", "==", "ver").get());
});
test("pending user can bookmark",              () => assertSucceeds(as("pend").collection("bookmarks").add({ userId: "pend", chapterId: "Polity_Open", text: "q" })));
test("user can delete own bookmark", async () => {
  await env.withSecurityRulesDisabled((c) => c.firestore().doc("bookmarks/b2").set({ userId: "ver", text: "q" }));
  await assertSucceeds(as("ver").doc("bookmarks/b2").delete());
});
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
test("subject request ok",                    () => assertSucceeds(as("pend").doc("access_requests/pend__subject_History").set({
  uid: "pend", email: "pend@x.com", subject: "History", status: "open", createdAt: ts() })));
test("subject request with wrong doc id denied", () => assertFails(as("pend").doc("access_requests/pend__subject_History").set({
  uid: "pend", email: "pend@x.com", subject: "Other", status: "open", createdAt: ts() })));

// ---- audit log ----
test("only admin writes access_log",         async () => {
  await assertSucceeds(as("adm").collection("access_log").add({ action: "x" }));
  await assertFails(as("ver").collection("access_log").add({ action: "x" }));
});
