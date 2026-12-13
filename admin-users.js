/* admin-users.js */
const AdminUsers = (() => {
  const PAGE = 25;
  const BULK_CHUNK = 400;   // Firestore batch limit is 500
  let filter = "pending", lastDoc = null, current = null;   // current = { uid, loadedAtMs, draft:Set, data, verifyOnSave }
  let manifest = null;
  const selected = new Set();   // uids selected for bulk actions
  const FV = () => firebase.firestore.FieldValue;
  const me = () => firebase.auth().currentUser.uid;
  const $ = (id) => document.getElementById(id);

  function badge(status) {
    const s = document.createElement("span");
    s.className = "badge " + ({ pending: "bg-warning text-dark", verified: "bg-success", suspended: "bg-danger" }[status] || "bg-secondary");
    s.textContent = status; return s;
  }
  function btn(label, cls, fn) { const b = document.createElement("button"); b.className = "btn btn-sm " + cls; b.textContent = label; b.onclick = fn; return b; }

  async function ensureManifest() {
    if (manifest) return manifest;
    manifest = (await DataManager.fetchQuizManifest()) || {};
    return manifest;
  }

  function presetSubjectKeys(preset) {
    return (preset.subjects || []).filter((s) => manifest && manifest[s]);
  }

  function presetChapterIds(preset) {
    return (preset.chapters || []).filter((id) => !OPEN_CHAPTER_SET.has(id));
  }

  function presetFullyReceived(preset, grantedSet, subjectSet) {
    const subj = presetSubjectKeys(preset);
    const ch = presetChapterIds(preset);
    const hasAny = subj.length > 0 || ch.length > 0;
    return hasAny && subj.every((s) => subjectSet.has(s)) && ch.every((id) => grantedSet.has(id));
  }

  function removeSubjectChaptersFromDraft(subject) {
    Object.keys(manifest[subject] || {}).forEach((key) => current.draft.delete(chapterIdOf(subject, key)));
  }

  async function loadPage(reset) {
    if (reset) { lastDoc = null; selected.clear(); $("users-body").replaceChildren(); if ($("users-select-all")) $("users-select-all").checked = false; }
    await ensureManifest();
    const term = $("users-search").value.trim().toLowerCase();

    if (term) {
      // search-as-you-type (no pagination): digits -> mobile, letters -> email + name prefixes
      const rows = new Map();
      if (/^[+\d][\d\s\-+()]*$/.test(term)) {
        const snap = await db.collection("users").where("mobile", "==", normalizeMobile(term) || "invalid").limit(50).get();
        snap.forEach((d) => rows.set(d.id, d.data()));
      } else {
        const [emailSnap, nameSnap] = await Promise.all([
          db.collection("users").orderBy("emailLower").startAt(term).endAt(term + "\uf8ff").limit(50).get(),
          db.collection("users").orderBy("nameLower").startAt(term).endAt(term + "\uf8ff").limit(50).get(),
        ]);
        emailSnap.forEach((d) => rows.set(d.id, d.data()));
        nameSnap.forEach((d) => rows.set(d.id, d.data()));
      }
      [...rows.entries()].sort((a, b) => (a[1].fullName || "").localeCompare(b[1].fullName || "")).slice(0, PAGE).forEach(([id, u]) => $("users-body").appendChild(row(id, u)));
      $("users-more").classList.add("d-none");
      updateBulkUI();
      return;
    }

    let q = db.collection("users");
    if (filter !== "all") q = q.where("status", "==", filter);
    q = q.orderBy("createdAt", "desc");
    if (lastDoc) q = q.startAfter(lastDoc);
    const snap = await q.limit(PAGE).get();
    snap.forEach((d) => $("users-body").appendChild(row(d.id, d.data())));
    lastDoc = snap.docs[snap.docs.length - 1] || null;
    $("users-more").classList.toggle("d-none", snap.size < PAGE);
    updateBulkUI();
  }

  function row(uid, u) {
    const tr = document.createElement("tr");
    const cell = (node, label) => { const td = document.createElement("td"); if (label) td.dataset.label = label; td.append(node); tr.appendChild(td); };

    // checkbox cell
    const cbTd = document.createElement("td");
    cbTd.dataset.label = "Select";
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.className = "form-check-input user-select-check"; cb.dataset.uid = uid; cb.checked = selected.has(uid);
    cb.onchange = () => { cb.checked ? selected.add(uid) : selected.delete(uid); updateBulkUI(); };
    cbTd.appendChild(cb); tr.appendChild(cbTd);

    cell(u.fullName || "—", "Name");               // plain text only, never innerHTML
    cell(u.email || "", "Email");
    const phone = document.createElement("span");
    if (/^\+\d{10,15}$/.test(u.mobile || "")) { const a = document.createElement("a"); a.href = "tel:" + u.mobile; a.textContent = u.mobile; phone.append(a); }
    else phone.textContent = "—";
    cell(phone, "Mobile");
    cell(badge(u.status), "Status");
    cell(u.createdAt ? u.createdAt.toDate().toLocaleDateString() : "—", "Registered");
    cell(u.lastLoginAt ? u.lastLoginAt.toDate().toLocaleDateString() : "—", "Last login");

    const granted = u.grantedChapters || [];
    const grantedSubjects = u.grantedSubjects || [];
    const chTd = document.createElement("td");
    chTd.dataset.label = "Access";
    const countDiv = document.createElement("div");
    countDiv.textContent = String(granted.length) + (grantedSubjects.length ? ` + ${grantedSubjects.length} subject${grantedSubjects.length > 1 ? "s" : ""}` : "");
    chTd.appendChild(countDiv);
    const receivedPresets = ACCESS_PRESETS.filter((p) => presetFullyReceived(p, new Set(granted), new Set(grantedSubjects)));
    if (receivedPresets.length) {
      const presetDiv = document.createElement("div"); presetDiv.className = "small";
      receivedPresets.forEach((p) => { const s = document.createElement("span"); s.className = "badge bg-light text-dark border me-1"; s.textContent = p.label; presetDiv.appendChild(s); });
      chTd.appendChild(presetDiv);
    }
    tr.appendChild(chTd);

    const actions = document.createElement("div"); actions.className = "d-flex gap-1";
    if (u.status !== "verified") actions.append(btn("Verify & access", "btn-success", () => openAccess(uid)));
    else actions.append(btn("Manage access", "btn-primary", () => openAccess(uid)));
    if (u.status !== "suspended") actions.append(btn("Suspend", "btn-outline-danger", () => setStatus(uid, u, "suspended")));
    cell(actions, "Actions");
    return tr;
  }

  async function setStatus(uid, u, status) {
    if (status === "suspended") {
      const ok = await confirmDialog({ title: "Suspend user?", message: `Suspend ${u.email}? They lose access to everything immediately.`, confirmLabel: "Suspend", danger: true });
      if (!ok) return;
    }
    const update = { status, accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() };
    if (status === "verified") { update.verifiedBy = me(); update.verifiedAt = FV().serverTimestamp(); }
    const batch = db.batch();
    batch.update(db.collection("users").doc(uid), update);
    batch.set(db.collection("access_log").doc(), { adminUid: me(), targetUid: uid, action: "status:" + status, added: [], removed: [], at: FV().serverTimestamp() });
    await batch.commit();
    toastr.success(`${u.email}: ${status}`);
    selected.delete(uid);
    loadPage(true); refreshBadge();
  }

  // ---------- verify & set access modal ----------
  async function openAccess(uid) {
    const snap = await db.collection("users").doc(uid).get();
    const data = snap.data();
    current = { uid, data, loadedAtMs: data.accessUpdatedAt ? data.accessUpdatedAt.toMillis() : 0, draft: new Set(data.grantedChapters || []), subjectDraft: new Set(data.grantedSubjects || []), verifyOnSave: data.status !== "verified" };
    $("access-modal-title").textContent = current.verifyOnSave ? "Verify & set access" : "Manage access";
    $("access-fullname").value = data.fullName || "";
    $("access-mobile").value = data.mobile || "";
    $("access-save-btn").textContent = current.verifyOnSave ? "Verify and save" : "Save";
    $("access-save-btn").className = "btn px-4 " + (current.verifyOnSave ? "btn-success" : "btn-primary-custom");
    if (data.status === "suspended") toastr.warning("This user is suspended. Verifying them will reactivate access.");
    await ensureManifest();
    await renderTree();
    renderPresetButtons();
    bootstrap.Modal.getOrCreateInstance($("access-modal")).show();
  }

  function renderPresetButtons() {
    const box = $("access-presets"); box.replaceChildren();
    ACCESS_PRESETS.forEach((preset) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn btn-sm btn-outline-primary"; b.textContent = preset.label; b.dataset.presetId = preset.id;
      b.onclick = () => {
        const subjects = presetSubjectKeys(preset);
        const chapters = presetChapterIds(preset);
        const allIn = (subjects.length > 0 || chapters.length > 0)
          && subjects.every((s) => current.subjectDraft.has(s))
          && chapters.every((id) => current.draft.has(id));
        if (allIn) {
          subjects.forEach((s) => current.subjectDraft.delete(s));
          chapters.forEach((id) => current.draft.delete(id));
        } else {
          subjects.forEach((s) => { current.subjectDraft.add(s); removeSubjectChaptersFromDraft(s); });
          chapters.forEach((id) => current.draft.add(id));
        }
        renderTree(); renderPresetButtons();
      };
      box.appendChild(b);
    });
    updatePresetButtons();
  }

  function updatePresetButtons() {
    document.querySelectorAll("#access-presets button").forEach((b) => {
      const preset = ACCESS_PRESETS.find((p) => p.id === b.dataset.presetId);
      const subjects = presetSubjectKeys(preset);
      const chapters = presetChapterIds(preset);
      const allIn = (subjects.length > 0 || chapters.length > 0)
        && subjects.every((s) => current.subjectDraft.has(s))
        && chapters.every((id) => current.draft.has(id));
      b.classList.toggle("btn-primary", allIn);
      b.classList.toggle("btn-outline-primary", !allIn);
    });
  }

  async function renderTree() {
    const tree = $("access-tree"); tree.replaceChildren();
    for (const subject of Object.keys(manifest).sort()) {
      const ids = Object.keys(manifest[subject]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((k) => ({ key: k, id: chapterIdOf(subject, k) }));
      const box = document.createElement("div"); box.className = "mb-3";
      const head = document.createElement("label"); head.className = "fw-bold d-block";
      const all = document.createElement("input"); all.type = "checkbox"; all.className = "form-check-input me-2";
      const grantable = ids.filter((c) => !OPEN_CHAPTER_SET.has(c.id));
      const subjectGranted = current.subjectDraft.has(subject);
      all.checked = subjectGranted;
      all.indeterminate = !subjectGranted && grantable.some((c) => current.draft.has(c.id));
      all.onchange = () => {
        if (all.checked) { current.subjectDraft.add(subject); removeSubjectChaptersFromDraft(subject); }
        else current.subjectDraft.delete(subject);
        renderTree(); renderPresetButtons();
      };
      head.append(all, subject + " (all chapters, including future chapters)"); box.append(head);
      ids.forEach((c) => {
        const l = document.createElement("label"); l.className = "d-block ms-4";
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.className = "form-check-input me-2";
        const open = OPEN_CHAPTER_SET.has(c.id);
        const covered = open || subjectGranted;
        cb.checked = covered || current.draft.has(c.id); cb.disabled = covered;
        if (!covered) cb.onchange = () => { cb.checked ? current.draft.add(c.id) : current.draft.delete(c.id); renderTree(); renderPresetButtons(); };
        const note = open ? " (open for everyone)" : subjectGranted ? " (included in subject)" : "";
        l.append(cb, c.key, note); box.append(l);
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

    // chapterId -> subject, so a chapter already covered by a subject grant is not also stored individually
    const subjectByChapter = {};
    Object.entries(manifest).forEach(([s, ch]) => Object.keys(ch).forEach((k) => { subjectByChapter[chapterIdOf(s, k)] = s; }));
    const nextSubjects = [...current.subjectDraft].sort();
    const subjectSet = new Set(nextSubjects);
    const next = [...current.draft].filter((id) => !OPEN_CHAPTER_SET.has(id) && !subjectSet.has(subjectByChapter[id])).sort();

    // optional contact corrections made by the admin
    const contact = {};
    const nameIn = $("access-fullname").value, mobIn = $("access-mobile").value;
    if (nameIn.trim() && cleanFullName(nameIn) !== (current.data.fullName || "")) {
      const err = validateFullName(nameIn); if (err) return toastr.error(err);
      contact.fullName = cleanFullName(nameIn);
      contact.nameLower = contact.fullName.toLowerCase();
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
        const prevSubjects = new Set(d.grantedSubjects || []);
        const update = { grantedChapters: next, grantedSubjects: nextSubjects, ...contact, accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() };
        const log = {
          adminUid: me(), targetUid: current.uid, contactChanged: Object.keys(contact),
          added: next.filter((x) => !prev.has(x)), removed: [...prev].filter((x) => !next.includes(x)),
          addedSubjects: nextSubjects.filter((x) => !prevSubjects.has(x)), removedSubjects: [...prevSubjects].filter((x) => !nextSubjects.includes(x)),
          at: FV().serverTimestamp(),
        };
        if (current.verifyOnSave) {
          update.status = "verified"; update.verifiedBy = me(); update.verifiedAt = FV().serverTimestamp();
          log.action = "verify_and_access";
        } else {
          log.action = "access_update";
        }
        tx.update(ref, update);
        tx.set(logRef, log);
      });
      toastr.success(current.verifyOnSave ? "User verified and access saved." : "Access saved. The user sees it instantly.");
      bootstrap.Modal.getInstance($("access-modal")).hide();
      selected.delete(current.uid);
      loadPage(true);
    } catch (e) {
      if (e.message === "CHANGED") { toastr.error("Someone else changed this user. Reloading."); openAccess(current.uid); }
      else { console.error(e); toastr.error("Save failed."); }
    }
  }

  // ---------- requests (grouped by student) ----------
  async function loadRequests() {
    const snap = await db.collection("access_requests").where("status", "==", "open").orderBy("createdAt").limit(500).get();
    const body = $("requests-body"); body.replaceChildren();
    const groups = new Map();   // uid -> { profile, requests: [{ id, r }] }
    const uids = [];
    snap.forEach((d) => {
      const r = d.data();
      if (!groups.has(r.uid)) { groups.set(r.uid, { profile: null, requests: [] }); uids.push(r.uid); }
      groups.get(r.uid).requests.push({ id: d.id, r });
    });
    await Promise.all(uids.map(async (id) => { const p = await db.collection("users").doc(id).get(); groups.get(id).profile = p.exists ? p.data() : {}; }));
    uids.forEach((uid) => {
      const g = groups.get(uid); const p = g.profile || {};
      const tr = document.createElement("tr");
      const chapterIds = g.requests.filter((x) => x.r.chapterId).map((x) => x.r.chapterId);
      const subjects = g.requests.filter((x) => x.r.subject).map((x) => x.r.subject);
      const labels = [...chapterIds, ...subjects.map((s) => s + " (all chapters)")];
      const cells = [
        { text: p.fullName || "—", label: "Name" },
        { text: p.email || g.requests[0].r.email, label: "Email" },
        { text: p.mobile || "—", label: "Mobile" },
        { text: labels.join(", "), label: "Access" },
        { text: g.requests[0].r.createdAt ? g.requests[0].r.createdAt.toDate().toLocaleString() : "", label: "Requested" },
      ];
      cells.forEach((c) => { const td = document.createElement("td"); td.textContent = c.text; td.dataset.label = c.label; tr.appendChild(td); });
      const td = document.createElement("td"); td.className = "d-flex gap-1"; td.dataset.label = "Actions";
      td.append(btn("Approve all", "btn-success", () => resolveStudentRequests(uid, g.requests, true, p.status !== "verified")), btn("Dismiss all", "btn-outline-secondary", () => resolveStudentRequests(uid, g.requests, false, false)));
      tr.appendChild(td); body.appendChild(tr);
    });
    $("requests-count").textContent = snap.size >= 500 ? "499+" : String(snap.size);
  }

  async function resolveStudentRequests(uid, requests, approve, isPending) {
    let verify = false;
    if (approve && isPending) {
      verify = await confirmDialog({ title: "Also verify this user?", message: "Approve and verify in one step, so access takes effect immediately.", confirmLabel: "Approve & verify" });
    }
    const chapterIds = requests.filter((x) => x.r.chapterId).map((x) => x.r.chapterId);
    const subjectKeys = requests.filter((x) => x.r.subject).map((x) => x.r.subject);
    const batch = db.batch();
    const update = { accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() };
    if (approve) {
      if (chapterIds.length) update.grantedChapters = FV().arrayUnion(...chapterIds);
      if (subjectKeys.length) update.grantedSubjects = FV().arrayUnion(...subjectKeys);
    }
    if (approve && verify) { update.status = "verified"; update.verifiedBy = me(); update.verifiedAt = FV().serverTimestamp(); }
    if (approve || verify) batch.update(db.collection("users").doc(uid), update);
    requests.forEach((x) => batch.delete(db.collection("access_requests").doc(x.id)));
    batch.set(db.collection("access_log").doc(), { adminUid: me(), targetUid: uid, action: approve ? (verify ? "requests_approved_verified" : "requests_approved") : "requests_dismissed", added: approve ? chapterIds : [], addedSubjects: approve ? subjectKeys : [], removed: [], at: FV().serverTimestamp() });
    await batch.commit();
    toastr.success(approve ? "Approved" : "Dismissed");
    loadRequests(); refreshBadge();
  }

  async function refreshBadge() {
    const s = await db.collection("users").where("status", "==", "pending").limit(100).get();
    $("pending-count").textContent = s.size >= 100 ? "99+" : String(s.size);
  }

  // ---------- bulk selection ----------
  function updateBulkUI() {
    const n = selected.size;
    $("bulk-selected-count").textContent = `${n} selected`;
    $("bulk-verify-btn").disabled = n === 0;
    $("bulk-suspend-btn").disabled = n === 0;
    $("bulk-apply-preset-btn").disabled = n === 0 || !$("bulk-preset-select").value;
  }

  async function runBulk(action) {
    const uids = [...selected];
    if (!uids.length) return toastr.warning("No users selected.");
    const preset = action === "applyPreset" ? ACCESS_PRESETS.find((p) => p.id === $("bulk-preset-select").value) : null;
    const subjectKeys = preset ? presetSubjectKeys(preset) : [];
    const chapterIds = preset ? presetChapterIds(preset) : [];
    if (action === "applyPreset" && !preset) return toastr.warning("Choose a preset first.");
    if (action === "applyPreset" && subjectKeys.length === 0 && chapterIds.length === 0) return toastr.warning("This preset has no chapters in the current manifest.");

    const meta = {
      verify: { title: "Verify selected users?", message: `${uids.length} user(s) will be verified.`, confirmLabel: "Verify", danger: false },
      suspend: { title: "Suspend selected users?", message: `${uids.length} user(s) will be suspended and lose access immediately.`, confirmLabel: "Suspend", danger: true },
      applyPreset: { title: "Apply preset to selected users?", message: `${uids.length} user(s) will be granted ${subjectKeys.length} subject(s) and ${chapterIds.length} chapter(s) from “${preset.label}”.`, confirmLabel: "Apply", danger: false },
    }[action];

    const ok = await confirmDialog(meta);
    if (!ok) return;

    let done = 0;
    for (let i = 0; i < uids.length; i += BULK_CHUNK) {
      const chunk = uids.slice(i, i + BULK_CHUNK);
      const batch = db.batch();
      chunk.forEach((uid) => {
        const update = { accessUpdatedBy: me(), accessUpdatedAt: FV().serverTimestamp() };
        if (action === "verify") { update.status = "verified"; update.verifiedBy = me(); update.verifiedAt = FV().serverTimestamp(); }
        else if (action === "suspend") update.status = "suspended";
        else if (action === "applyPreset") {
          if (subjectKeys.length) update.grantedSubjects = FV().arrayUnion(...subjectKeys);
          if (chapterIds.length) update.grantedChapters = FV().arrayUnion(...chapterIds);
        }
        batch.update(db.collection("users").doc(uid), update);
      });
      batch.set(db.collection("access_log").doc(), { adminUid: me(), action: "bulk_" + action, targetUids: chunk, added: action === "applyPreset" ? chapterIds : [], addedSubjects: action === "applyPreset" ? subjectKeys : [], removed: [], at: FV().serverTimestamp() });
      await batch.commit();
      done += chunk.length;
    }
    selected.clear();
    toastr.success(`Updated ${done} user(s).`);
    loadPage(true); refreshBadge();
  }

  function escapeCSV(value) {
    value = String(value ?? "");
    return '"' + value.replace(/"/g, '""') + '"';
  }

  async function exportUsersCSV() {
    const rows = [];
    let last = null;
    for (let pass = 0; pass < 200; pass++) {
      let q = db.collection("users");
      if (filter !== "all") q = q.where("status", "==", filter);
      q = q.orderBy("createdAt", "desc").limit(400);
      if (last) q = q.startAfter(last);
      const snap = await q.get();
      if (snap.empty) break;
      snap.forEach((d) => {
        const u = d.data();
        rows.push([
          u.fullName || "", u.email || "", u.mobile || "", u.status || "",
          u.createdAt ? u.createdAt.toDate().toISOString() : "",
          u.lastLoginAt ? u.lastLoginAt.toDate().toISOString() : "",
          String((u.grantedChapters || []).length),
        ]);
      });
      last = snap.docs[snap.docs.length - 1];
      if (snap.size < 400) break;
    }
    const header = ["Name", "Email", "Mobile", "Status", "Created", "Last login", "Chapters"];
    const csv = [header, ...rows].map((r) => r.map(escapeCSV).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(a.href);
    toastr.success(`Exported ${rows.length} user(s).`);
  }

  async function init() {
    await ensureManifest();
    const presetSelect = $("bulk-preset-select");
    ACCESS_PRESETS.forEach((p) => { const o = document.createElement("option"); o.value = p.id; o.textContent = p.label; presetSelect.appendChild(o); });
    presetSelect.onchange = updateBulkUI;

    document.querySelectorAll("[data-user-filter]").forEach((b) => (b.onclick = () => { filter = b.dataset.userFilter; $("users-search").value = ""; loadPage(true); }));
    $("users-search").addEventListener("input", debounce(() => loadPage(true), 350));
    $("users-more").onclick = () => loadPage(false);
    $("access-save-btn").onclick = saveAccess;
    $("users-select-all").onchange = (e) => {
      document.querySelectorAll(".user-select-check").forEach((cb) => { cb.checked = e.target.checked; if (e.target.checked) selected.add(cb.dataset.uid); else selected.delete(cb.dataset.uid); });
      updateBulkUI();
    };
    $("bulk-verify-btn").onclick = () => runBulk("verify");
    $("bulk-suspend-btn").onclick = () => runBulk("suspend");
    $("bulk-apply-preset-btn").onclick = () => runBulk("applyPreset");
    $("export-users-btn").onclick = exportUsersCSV;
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
    const ok = await confirmDialog({ title: "Undo bulk change?", message: msg, confirmLabel: "Undo", danger: true });
    if (!ok) return;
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
