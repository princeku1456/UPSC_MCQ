/* access.js — client-side access state. UX + cache hygiene only. Firestore rules are the authority. */

class AccessDeniedError extends Error {
  constructor(chapterId) { super("ACCESS_DENIED:" + chapterId); this.name = "AccessDeniedError"; this.chapterId = chapterId; }
}

const AccessManager = (() => {
  const fdb = () => firebase.firestore();
  const blank = () => ({
    uid: null, ready: false, isAdmin: false, status: null,
    profile: null, profileComplete: false,
    granted: new Set(), grantedSubjects: new Set(), requests: new Set(), subjectRequests: new Set(),
  });
  let st = blank(), unsub = null, resolveReady, readyPromise;
  const listeners = new Set();
  const newReady = () => { readyPromise = new Promise((r) => (resolveReady = r)); };
  newReady();
  const emit = () => listeners.forEach((fn) => { try { fn(st); } catch (e) { console.error(e); } });

  // chapterId -> subject, built lazily from the manifest (allQuizData / DataManager.cache.quizManifest).
  let subjectMap = null, subjectMapSrc = null;
  function subjectOf(chapterId) {
    const manifest = (typeof allQuizData !== "undefined" && allQuizData) || (DataManager && DataManager.cache && DataManager.cache.quizManifest);
    if (!manifest) return null;
    if (subjectMapSrc !== manifest) {
      subjectMap = {};
      for (const [subject, chapters] of Object.entries(manifest)) {
        for (const key of Object.keys(chapters)) subjectMap[chapterIdOf(subject, key)] = subject;
      }
      subjectMapSrc = manifest;
    }
    return subjectMap[chapterId] || null;
  }

  function canAccess(chapterId) {
    if (!ACCESS_ENFORCEMENT) return true;
    if (!st.ready) return false;
    if (st.isAdmin) return true;
    if (!st.profileComplete) return false;                       // no name/mobile on file = no access
    if (!st.status || st.status === "suspended") return false;
    if (OPEN_CHAPTER_SET.has(chapterId)) return true;
    if (st.status !== "verified") return false;
    if (st.granted.has(chapterId)) return true;
    const subject = subjectOf(chapterId);
    return !!subject && st.grantedSubjects.has(subject);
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
      st.requests = new Set();
      st.subjectRequests = new Set();
      q.docs.forEach((d) => {
        const r = d.data();
        if (r.chapterId) st.requests.add(r.chapterId);
        if (r.subject) st.subjectRequests.add(r.subject);
      });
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
          st.grantedSubjects = new Set((d && d.grantedSubjects) || []);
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
      if (snap.exists) await ref.update({ fullName, nameLower: fullName.toLowerCase(), mobile });
      else await ref.set({
        email: user.email, emailLower: user.email.toLowerCase(), fullName, nameLower: fullName.toLowerCase(), mobile,
        status: "pending", grantedChapters: [], grantedSubjects: [], createdAt: FV.serverTimestamp(), lastLoginAt: FV.serverTimestamp(),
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

  async function requestSubjectAccess(subjectKey) {
    const FV = firebase.firestore.FieldValue;
    try {
      await fdb().collection("access_requests").doc(`${st.uid}__subject_${subjectKey}`).set({
        uid: st.uid, email: firebase.auth().currentUser.email, subject: subjectKey, status: "open", createdAt: FV.serverTimestamp(),
      });
      st.subjectRequests.add(subjectKey); emit();
      return "sent";
    } catch (e) {
      if (e.code === "permission-denied") { st.subjectRequests.add(subjectKey); emit(); return "exists"; }
      throw e;
    }
  }

  return {
    init, stop, canAccess, needsProfile, completeProfile, requestAccess, requestSubjectAccess,
    whenReady: () => readyPromise,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    state: () => st,
    hasRequested: (id) => st.requests.has(id),
    hasRequestedSubject: (id) => st.subjectRequests.has(id),
  };
})();
