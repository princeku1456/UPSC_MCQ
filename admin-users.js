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
      all.indeterminate = !all.checked && grantable.some((c) => current.draft.has(c.id));
      all.onchange = () => { grantable.forEach((c) => (all.checked ? current.draft.add(c.id) : current.draft.delete(c.id))); renderTree(); };
      head.append(all, subject + " (all chapters)"); box.append(head);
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
  let manifest = null, subjectKey = "", targetIds = [], targetKeys = [], pendingAction = null;

  function chapterKeysOf(subject) {
    return Object.keys(manifest[subject] || {}).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  function resolveSelection() {
    const s = $("ca-subject").value;
    let vals = [];
    if (window.$ && window.$.fn.select2) vals = window.$("#ca-chapter").val() || [];
    else vals = [...$("ca-chapter").selectedOptions].map((o) => o.value);
    if (!s || vals.length === 0) return { ids: [], keys: [], openKeys: [] };
    let keys = vals.includes("__all__") ? chapterKeysOf(s) : vals.filter((v) => v !== "__all__");
    keys = keys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const ids = [], openKeys = [];
    keys.forEach((k) => {
      const id = chapterIdOf(s, k);
      if (OPEN_CHAPTER_SET.has(id)) openKeys.push(k);
      else ids.push(id);
    });
    return { ids, keys, openKeys };
  }

  function initChapterSelect() {
    if (window.$ && window.$.fn.select2) {
      window.$("#ca-chapter").select2({ placeholder: "Select chapter(s)…", allowClear: true, width: "100%" });
    }
  }

  async function init() {
    manifest = await DataManager.fetchQuizManifest();
    const subj = $("ca-subject");
    subj.replaceChildren(new Option("Select subject…", ""));
    Object.keys(manifest).sort().forEach((s) => subj.add(new Option(s, s)));
    subj.onchange = fillChapters;
    if (window.$) window.$("#ca-chapter").on("change", refresh);
    else $("ca-chapter").addEventListener("change", refresh);
    $("ca-grant-btn").onclick = () => openConfirm("grant");
    $("ca-revoke-btn").onclick = () => openConfirm("revoke");
    $("ca-confirm-input").oninput = () => { $("ca-confirm-btn").disabled = $("ca-confirm-input").value.trim().toUpperCase() !== "CONFIRM"; };
    $("ca-confirm-btn").onclick = runBulkAction;
    fillChapters();
    loadRecentRuns();
  }

  function fillChapters() {
    const sel = $("ca-chapter");
    if (window.$ && window.$.fn.select2 && window.$(sel).data("select2")) window.$(sel).select2("destroy");
    sel.replaceChildren(new Option("All chapters", "__all__"));
    const s = $("ca-subject").value;
    if (s) chapterKeysOf(s).forEach((k) => sel.add(new Option(k, k)));
    initChapterSelect();
    refresh();
  }

  function refresh() {
    $("ca-result").replaceChildren(); $("ca-list").replaceChildren();
    subjectKey = $("ca-subject").value;
    const sel = resolveSelection();
    targetIds = sel.ids; targetKeys = sel.keys;
    const hasOpen = sel.openKeys.length > 0;
    $("ca-open-warning").classList.toggle("d-none", !hasOpen);
    if (!subjectKey || targetIds.length === 0) {
      $("ca-count").textContent = "Select chapter(s)";
      $("ca-grant-btn").disabled = true;
      $("ca-revoke-btn").disabled = true;
      return;
    }
    $("ca-count").textContent = `${targetKeys.length} chapter(s) selected — ${targetIds.length} locked chapter(s) will be affected.`;
    targetKeys.forEach((k) => {
      const li = document.createElement("li");
      li.textContent = sel.openKeys.includes(k) ? `${k} (open for everyone)` : k;
      $("ca-list").appendChild(li);
    });
    $("ca-grant-btn").disabled = false;
    $("ca-revoke-btn").disabled = false;
  }

  function openConfirm(action) {
    pendingAction = action;
    const sel = resolveSelection();
    targetIds = sel.ids; targetKeys = sel.keys;
    const verb = action === "grant" ? "grant to all eligible (pending/verified) users" : "remove from every user who has them";
    $("ca-confirm-title").textContent = action === "grant" ? "Add access for all users?" : "Remove access for all users?";
    $("ca-confirm-text").textContent = `This will ${verb}: ${targetKeys.join(", ")}. Users see the change immediately. You can undo it afterwards.`;
    $("ca-confirm-input").value = ""; $("ca-confirm-btn").disabled = true;
    bootstrap.Modal.getOrCreateInstance($("ca-confirm-modal")).show();
  }

  async function runBulkAction() {
    const action = pendingAction;
    const ids = targetIds;
    if (!ids.length) return;
    bootstrap.Modal.getInstance($("ca-confirm-modal")).hide();
    $("ca-grant-btn").disabled = true;
    $("ca-revoke-btn").disabled = true;
    const runId = db.collection("access_log").doc().id;
    const say = (t) => { $("ca-result").textContent = t; };
    let total = 0;
    try {
      if (action === "grant") {
        total = await grantForAll(ids, runId, say);
        say(`Done. Granted ${ids.length} chapter(s) to ${total} user(s).`);
        toastr.success("Access granted for everyone.");
      } else {
        total = await revokeForAll(ids, runId, say);
        say(`Done. Removed ${ids.length} chapter(s) from ${total} user(s).`);
        toastr.success("Access removed for everyone.");
      }
    } catch (e) {
      console.error(e);
      say(`Stopped after ${total} user(s). Nothing is lost: run it again to continue.`);
      toastr.error("Bulk change was interrupted.");
    } finally { refresh(); loadRecentRuns(); }
  }

  async function grantForAll(ids, runId, say) {
    let total = 0, lastDoc = null;
    for (let pass = 0; pass < 100; pass++) {
      let q = db.collection("users").orderBy(firebase.firestore.FieldPath.documentId()).limit(BULK_CHUNK);
      if (lastDoc) q = q.startAfter(lastDoc);
      const snap = await q.get();
      if (snap.empty) break;
      const uids = [], batch = db.batch();
      snap.forEach((d) => {
        const u = d.data();
        if (u.status !== "pending" && u.status !== "verified") return;   // skip suspended / incomplete profiles
        uids.push(d.id);
        batch.update(d.ref, { grantedChapters: FV().arrayUnion(...ids), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() });
      });
      lastDoc = snap.docs[snap.docs.length - 1];
      if (uids.length) {
        batch.set(db.collection("access_log").doc(), {
          adminUid: me(), action: "bulk_grant", chapterIds: ids, runId, targetUids: uids, added: ids, removed: [], at: FV().serverTimestamp(),
        });
        await batch.commit();
        total += uids.length; say(`Granted to ${total} user(s)…`);
      }
    }
    return total;
  }

  async function revokeForAll(ids, runId, say) {
    let total = 0;
    for (const id of ids) {
      for (let pass = 0; pass < 100; pass++) {
        const snap = await db.collection("users").where("grantedChapters", "array-contains", id).limit(BULK_CHUNK).get();
        if (snap.empty) break;
        const uids = [], batch = db.batch();
        snap.forEach((d) => {
          uids.push(d.id);
          batch.update(d.ref, { grantedChapters: FV().arrayRemove(id), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() });
        });
        batch.set(db.collection("access_log").doc(), {
          adminUid: me(), action: "bulk_revoke", chapterIds: [id], runId, targetUids: uids, added: [], removed: [id], at: FV().serverTimestamp(),
        });
        await batch.commit();
        total += uids.length; say(`Removed from ${total} user(s)…`);
      }
    }
    return total;
  }

  async function undo(runId, kind) {
    const msg = kind === "grant"
      ? "Remove these chapters from everyone they were granted to in that run?"
      : "Give these chapters back to everyone they were removed from in that run?";
    if (!confirm(msg)) return;
    const logs = await db.collection("access_log").where("runId", "==", runId).get();
    const revokeEntries = [], grantEntries = [];
    logs.forEach((d) => {
      const l = d.data();
      if (l.action === "bulk_revoke") revokeEntries.push(l);
      else if (l.action === "bulk_grant") grantEntries.push(l);
    });
    let n = 0;
    try {
      if (revokeEntries.length) n += await restoreRevoke(revokeEntries, runId);
      if (grantEntries.length) n += await ungrant(grantEntries, runId);
      toastr.success(`Undone for ${n} user(s).`);
    } catch (e) {
      console.error(e); toastr.error(`Undone for ${n} user(s), then stopped. See the console.`);
    }
    loadRecentRuns(); refresh();
  }

  async function restoreRevoke(entries, runId) {
    const byChapter = new Map();
    entries.forEach((l) => {
      (l.chapterIds || []).forEach((cid) => {
        if (!byChapter.has(cid)) byChapter.set(cid, new Set());
        (l.targetUids || []).forEach((uid) => byChapter.get(cid).add(uid));
      });
    });
    let restored = 0;
    for (const [cid, uidSet] of byChapter) {
      const uids = [...uidSet];
      for (let i = 0; i < uids.length; i += BULK_CHUNK) {
        const part = uids.slice(i, i + BULK_CHUNK), batch = db.batch();
        part.forEach((uid) => batch.update(db.collection("users").doc(uid),
          { grantedChapters: FV().arrayUnion(cid), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() }));
        batch.set(db.collection("access_log").doc(), {
          adminUid: me(), action: "bulk_restore", chapterIds: [cid], runId, targetUids: part, added: [cid], removed: [], at: FV().serverTimestamp(),
        });
        await batch.commit(); restored += part.length;
      }
    }
    return restored;
  }

  async function ungrant(entries, runId) {
    const uids = [...new Set(entries.flatMap((l) => l.targetUids || []))];
    const chapterIds = entries[0] ? (entries[0].chapterIds || []) : [];
    let removed = 0;
    for (let i = 0; i < uids.length; i += BULK_CHUNK) {
      const part = uids.slice(i, i + BULK_CHUNK), batch = db.batch();
      part.forEach((uid) => batch.update(db.collection("users").doc(uid),
        { grantedChapters: FV().arrayRemove(...chapterIds), accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() }));
      batch.set(db.collection("access_log").doc(), {
        adminUid: me(), action: "bulk_ungrant", chapterIds, runId, targetUids: part, added: [], removed: chapterIds, at: FV().serverTimestamp(),
      });
      await batch.commit(); removed += part.length;
    }
    return removed;
  }

  async function loadRecentRuns() {
    const snap = await db.collection("access_log").where("action", "in", ["bulk_revoke", "bulk_restore", "bulk_grant", "bulk_ungrant"]).orderBy("at", "desc").limit(100).get();
    const runs = new Map();                                            // runId -> summary
    snap.forEach((d) => {
      const l = d.data();
      const r = runs.get(l.runId) || { chapterIds: new Set(), kind: null, affected: 0, undone: false, at: l.at };
      (l.chapterIds || (l.chapterId ? [l.chapterId] : [])).forEach((c) => r.chapterIds.add(c));
      if (l.action === "bulk_revoke") { r.kind = r.kind || "revoke"; r.affected += (l.targetUids || []).length; }
      else if (l.action === "bulk_grant") { r.kind = r.kind || "grant"; r.affected += (l.targetUids || []).length; }
      else if (l.action === "bulk_restore" || l.action === "bulk_ungrant") { r.undone = true; }
      runs.set(l.runId, r);
    });
    const body = $("ca-runs"); body.replaceChildren();
    runs.forEach((r, runId) => {
      const tr = document.createElement("tr");
      const chapters = [...r.chapterIds].sort();
      const label = `${r.kind === "grant" ? "Granted" : "Removed"} · ${chapters.join(", ")}`;
      [r.at ? r.at.toDate().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", label, `${r.affected} user(s)`].forEach((t) => {
        const td = document.createElement("td"); td.textContent = t; tr.appendChild(td);
      });
      const td = document.createElement("td");
      if (r.undone) td.textContent = "Undone";
      else { const b = document.createElement("button"); b.className = "btn btn-sm btn-outline-secondary"; b.textContent = "Undo"; b.onclick = () => undo(runId, r.kind); td.appendChild(b); }
      tr.appendChild(td); body.appendChild(tr);
    });
  }

  return { init };
})();
