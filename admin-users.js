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
