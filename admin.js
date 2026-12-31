const auth = firebase.auth();
const db = firebase.firestore();

// REDUCED READS: Memory cache for admin analysis
let adminAnalysisCache = {};

// Global variable for quiz structure
let allQuizData = null;
let currentAccuracyFilter = "all";
let currentSortMode = "default";

/* --- Theme & Scroll Helpers --- */
function applyAdminTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const icon = document.getElementById("theme-icon");
  if (icon) {
    icon.className = theme === "dark" ? "bi bi-sun-fill" : "bi bi-moon-stars-fill";
  }
}

function toggleAdminTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  localStorage.setItem("theme", next);
  applyAdminTheme(next);
}

(function initAdminTheme() {
  const saved = localStorage.getItem("theme") || "light";
  applyAdminTheme(saved);

  window.addEventListener("scroll", () => {
    const btn = document.getElementById("admin-back-to-top");
    if (!btn) return;
    btn.style.display = window.scrollY > 400 ? "inline-flex" : "none";
  });
})();

/* --- Auth & UI Management --- */
auth.onAuthStateChanged((user) => {
  const loader = document.getElementById("admin-auth-loader");
  if (loader) loader.style.display = "none";

  if (user) {
    db.collection("admins")
      .doc(user.uid)
      .get()
      .then(async (doc) => {
        if (doc.exists) {
          showDashboard(user);
          await loadSubjects();
        } else {
          toastr.error("Access denied: this account is not an admin.");
          auth.signOut();
          showLogin();
        }
      });
  } else {
    showLogin();
  }
});

function showLogin() {
  const loader = document.getElementById("admin-auth-loader");
  if (loader) loader.style.display = "none";
  document.getElementById("admin-login-section").style.display = "block";
  document.getElementById("admin-dashboard-section").style.display = "none";
  const logoutBtn = document.getElementById("admin-logout-btn");
  if (logoutBtn) logoutBtn.classList.add("d-none");
  const emailBadge = document.getElementById("admin-user-email");
  if (emailBadge) emailBadge.classList.add("d-none");
}

function showDashboard(user) {
  const loader = document.getElementById("admin-auth-loader");
  if (loader) loader.style.display = "none";
  document.getElementById("admin-login-section").style.display = "none";
  document.getElementById("admin-dashboard-section").style.display = "block";
  const logoutBtn = document.getElementById("admin-logout-btn");
  if (logoutBtn) logoutBtn.classList.remove("d-none");
  const emailBadge = document.getElementById("admin-user-email");
  if (emailBadge && user && user.email) {
    emailBadge.querySelector("span").textContent = user.email;
    emailBadge.classList.remove("d-none");
  }
  if (typeof loadUserApprovals === "function") {
    loadUserApprovals();
  }
}

/**
 * Fetches all unique user emails from results, chapter_stats leaderboards,
 * and practiceResult to populate the Manage User Attempts dropdown.
 */
function initUserSearchSelect2(totalCount) {
  const select = document.getElementById("user-search-email");
  if (!select) return;
  const $select = $(select);
  if ($select.hasClass("select2-hidden-accessible")) {
    $select.select2("destroy");
  }
  $select.select2({
    theme: "bootstrap-5",
    placeholder: `Select a User Email (${totalCount} found)...`,
    allowClear: true,
    tags: true,
    width: "100%",
  });

  $select.off("select2:select.adminSearch").on("select2:select.adminSearch", () => {
    searchUserAttempts();
  });
  $select.off("select2:clear.adminSearch").on("select2:clear.adminSearch", () => {
    const container = document.getElementById("user-attempts-container");
    if (container) container.style.display = "none";
  });
}

let cachedUserEmailCount = 0;

async function loadAllUserEmails() {
  try {
    const [usersRes, resultsRes, statsRes, practiceRes, reportsRes] = await Promise.allSettled([
      db.collection("users").get(),
      db.collection("results").get(),
      db.collection("chapter_stats").get(),
      db.collection("practiceResult").get(),
      db.collection("question_reports").get(),
    ]);

    if (usersRes.status === "rejected") {
      console.warn("Failed to load users collection:", usersRes.reason);
    }

    if (resultsRes.status === "rejected") {
      console.warn("Failed to load results for user dropdown:", resultsRes.reason);
      toastr.warning("Could not load all user emails from results.");
    }
    if (statsRes.status === "rejected") {
      console.warn("Failed to load chapter_stats for user dropdown:", statsRes.reason);
    }
    if (practiceRes.status === "rejected") {
      console.warn("Failed to load practiceResult for user dropdown:", practiceRes.reason);
    }
    if (reportsRes.status === "rejected") {
      console.warn("Failed to load question_reports for user dropdown:", reportsRes.reason);
    }

    // Map lowercase -> original email so deduplication is case-insensitive
    // while Firestore == queries still match exact stored casing.
    const emailMap = new Map();
    const addEmail = (raw) => {
      if (!raw || typeof raw !== "string") return;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.toLowerCase() === "guest") return;
      const lower = trimmed.toLowerCase();
      if (!emailMap.has(lower)) {
        emailMap.set(lower, trimmed);
      }
    };

    if (usersRes.status === "fulfilled") {
      usersRes.value.forEach((doc) => {
        const d = doc.data();
        addEmail(d?.email || d?.userEmail);
      });
    }
    if (resultsRes.status === "fulfilled") {
      resultsRes.value.forEach((doc) => {
        const d = doc.data();
        addEmail(d?.userEmail || d?.email);
      });
    }
    if (statsRes.status === "fulfilled") {
      statsRes.value.forEach((doc) => {
        const lb = doc.data()?.leaderboard;
        if (Array.isArray(lb)) {
          lb.forEach((entry) => addEmail(entry?.userEmail || entry?.email));
        }
      });
    }
    if (practiceRes.status === "fulfilled") {
      practiceRes.value.forEach((doc) => {
        const d = doc.data();
        addEmail(d?.userEmail || d?.email);
      });
    }
    if (reportsRes.status === "fulfilled") {
      reportsRes.value.forEach((doc) => {
        const d = doc.data();
        addEmail(d?.userEmail || d?.email);
      });
    }

    const select = document.getElementById("user-search-email");
    if (!select) return;

    const sortedEntries = Array.from(emailMap.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    cachedUserEmailCount = sortedEntries.length;

    select.innerHTML = `<option value=""></option>`;

    const fragment = document.createDocumentFragment();
    sortedEntries.forEach(([lower, original]) => {
      const option = document.createElement("option");
      option.value = original;
      option.textContent = lower;
      fragment.appendChild(option);
    });

    select.appendChild(fragment);
    initUserSearchSelect2(cachedUserEmailCount);
  } catch (error) {
    console.error("Error loading user emails:", error);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const usersTabBtn = document.getElementById("users-tab-btn");
  if (usersTabBtn) {
    usersTabBtn.addEventListener("shown.bs.tab", () => {
      if (cachedUserEmailCount === 0) {
        loadAllUserEmails();
      } else {
        initUserSearchSelect2(cachedUserEmailCount);
      }
    });
  }

  const reportsTabBtn = document.getElementById("reports-tab-btn");
  if (reportsTabBtn) {
    reportsTabBtn.addEventListener("shown.bs.tab", () => {
      if (!reportsLoadedOnce) {
        loadQuestionReports(false);
      }
    });
  }
});

function toggleAdminPassword() {
  const input = document.getElementById("admin-password");
  const btn = document.getElementById("admin-toggle-password");
  const icon = document.querySelector("#admin-toggle-password i");
  if (!input || !icon) return;
  if (input.type === "password") {
    input.type = "text";
    icon.className = "bi bi-eye";
    if (btn) btn.setAttribute("aria-pressed", "true");
  } else {
    input.type = "password";
    icon.className = "bi bi-eye-slash";
    if (btn) btn.setAttribute("aria-pressed", "false");
  }
}

document.getElementById("admin-login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const btn = document.getElementById("admin-login-btn");
  const errEl = document.getElementById("admin-login-error");
  if (errEl) {
    errEl.classList.add("d-none");
    errEl.textContent = "";
  }
  btn.disabled = true;
  btn.textContent = "Signing in...";
  auth
    .signInWithEmailAndPassword(
      document.getElementById("admin-email").value,
      document.getElementById("admin-password").value
    )
    .catch((err) => {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.classList.remove("d-none");
      }
      toastr.error(err.message);
      btn.disabled = false;
      btn.textContent = "Access Dashboard";
    });
});

function logoutAdmin() {
  auth.signOut();
}

/* --- Data Selection --- */
async function loadSubjects() {
  const subSelect = document.getElementById("subject-select");
  subSelect.innerHTML = '<option value="">Loading Subjects...</option>';

  // Fetch manifest if not already loaded
  if (!allQuizData) {
    allQuizData = await DataManager.fetchQuizManifest();
  }

  if (!allQuizData) {
    subSelect.innerHTML = '<option value="">Error loading data</option>';
    return;
  }

  subSelect.innerHTML = '<option value="">-- Choose Subject --</option>';
  
  // Sort subjects alphabetically/numerically to match the user portal
  const sortedSubjects = Object.keys(allQuizData).sort((a, b) => 
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  const fragment = document.createDocumentFragment();
  sortedSubjects.forEach((sub) => {
    const opt = document.createElement("option");
    opt.value = sub;
    opt.textContent = sub;
    fragment.appendChild(opt);
  });
  subSelect.appendChild(fragment);

  const $subSelect = $(subSelect);
  if ($subSelect.hasClass("select2-hidden-accessible")) {
    $subSelect.select2("destroy");
  }
  $subSelect.select2({
    theme: "bootstrap-5",
    placeholder: "-- Choose Subject --",
    width: "100%"
  });

  $subSelect.off("change.adminLoad").on("change.adminLoad", loadChapters);
  loadChapters();
}

function loadChapters() {
  const sub = document.getElementById("subject-select").value;
  const chapSelect = document.getElementById("chapter-select");
  const $chapSelect = $(chapSelect);
  if ($chapSelect.hasClass("select2-hidden-accessible")) {
    $chapSelect.select2("destroy");
  }

  chapSelect.innerHTML = '<option value="">-- Choose Test --</option>';

  if (!sub || !allQuizData[sub]) {
    chapSelect.disabled = true;
    $chapSelect.select2({
      theme: "bootstrap-5",
      placeholder: "-- Choose Test --",
      width: "100%"
    });
    return;
  }

  // Sort chapters numerically (e.g., Test-1, Test-2)
  const sortedChapters = Object.keys(allQuizData[sub]).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  const fragment = document.createDocumentFragment();
  sortedChapters.forEach((chapId) => {
    const opt = document.createElement("option");
    // ID generation logic matching quiz.js
    opt.value = sub.replace(/\s+/g, "_") + "_" + chapId;
    opt.textContent = chapId;
    fragment.appendChild(opt);
  });
  chapSelect.appendChild(fragment);
  chapSelect.disabled = false;

  $chapSelect.select2({
    theme: "bootstrap-5",
    placeholder: "-- Choose Test --",
    width: "100%"
  });
}

/* --- Optimized Analysis Logic with Heat Map Palette --- */
/* =========================================
   RE-FETCHING LOGIC: Always get fresh data on Analyze click
   ========================================= */
async function loadTestAnalysis() {
  const dbChapterId = document.getElementById("chapter-select").value;
  const container = document.getElementById("analysis-container");
  const layout = document.getElementById("analysis-main-layout");
  const emptyState = document.getElementById("empty-state");

  if (!dbChapterId) return toastr.warning("Select Subject and Test.");

  // Clear specific cache for this test so we always get fresh data from Firestore
  delete adminAnalysisCache[dbChapterId];

  emptyState.style.display = "none";
  // We keep the layout as is (if already visible) but update the container with a loader
  container.innerHTML =
    '<div class="text-center py-5"><div class="spinner-border text-primary"></div><p>Fetching latest discussion data...</p></div>';

  try {
    let quizQuestions, statsData, results;

    // Fetch fresh data from Firestore
    const [quizData, statsDoc, resultsSnap] = await Promise.all([
      DataManager.fetchQuizQuestions(dbChapterId),
      db.collection("chapter_stats").doc(dbChapterId).get(),
      db
        .collection("results")
        .where("chapterId", "==", dbChapterId)
        .orderBy("timestamp", "desc")
        .limit(100)
        .get(),
    ]);

    if (!quizData) throw new Error("Quiz content not found.");

    quizQuestions = quizData;
    statsData = statsDoc.exists
      ? statsDoc.data()
      : { totalAttempts: 0, average: 0 };
    results = resultsSnap.docs.map((doc) => doc.data());

    // Re-save to cache for any internal logic that might use it
    adminAnalysisCache[dbChapterId] = {
      questions: quizQuestions,
      stats: statsData,
      results: results,
    };

    container.innerHTML = "";
    layout.style.display = "flex";

    const questionAccuracies = calculateAccuracies(quizQuestions, results);
    currentAccuracyFilter = "all";
    currentSortMode = "default";

    // Re-render all components with fresh data
    renderPalette(questionAccuracies);
    if ((statsData.totalAttempts || 0) > results.length) {
      const notice = document.createElement("div");
      notice.className = "alert alert-info py-2 small mb-3";
      notice.innerHTML = `<i class="bi bi-info-circle me-1"></i>Per-question option breakdown shows the latest <strong>${results.length}</strong> of <strong>${statsData.totalAttempts}</strong> total attempts.`;
      container.appendChild(notice);
    }
    renderTestSummaryKPIs(container, statsData, questionAccuracies);
    renderOptimizedLeaderboard(
      container,
      statsData.leaderboard || [],
      statsData
    );
    renderQuestionAnalysis(
      container,
      quizQuestions,
      results,
      questionAccuracies
    );
    
    toastr.success("Discussion data updated!");
  } catch (error) {
    console.error("Analysis Fetch Error:", error);
    container.innerHTML = `<div class="alert alert-danger">${error.message}</div>`;
    emptyState.style.display = "block";
  }
}

function calculateAccuracies(questions, results) {
  const correctCounts = new Array(questions.length).fill(0);
  const correctIndices = questions.map(q => getCorrectIndex(q));

  const resultsLen = results.length;
  if (resultsLen > 0) {
    for (let i = 0; i < resultsLen; i++) {
      const userAnswers = results[i].userAnswers;
      if (!userAnswers) continue;

      for (const qIdx in userAnswers) {
        const choice = userAnswers[qIdx];
        if (choice && choice.answer === correctIndices[qIdx]) {
          correctCounts[qIdx]++;
        }
      }
    }
  }

  return questions.map((_, qIdx) =>
    resultsLen > 0
      ? Math.round((correctCounts[qIdx] / resultsLen) * 100)
      : 0
  );
}

function renderPalette(accuracies) {
  const grid = document.getElementById("admin-palette-grid");
  grid.innerHTML = "";

  const fragment = document.createDocumentFragment();

  accuracies.forEach((acc, i) => {
    const item = document.createElement("div");
    let heatClass = "heat-high";
    if (acc < 40) heatClass = "heat-low";
    else if (acc <= 70) heatClass = "heat-mid";

    item.className = `palette-item ${heatClass}`;
    item.textContent = i + 1;
    item.title = `Accuracy: ${acc}%`;

    // Accessibility Attributes
    item.setAttribute("role", "button");
    item.setAttribute("tabindex", "0");
    item.setAttribute("aria-label", `Question ${i + 1}: ${acc}% Accuracy`);
    item.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            item.click();
        }
    };

    item.onclick = () => {
      document.querySelectorAll(".palette-item.active").forEach(el => el.classList.remove("active"));
      item.classList.add("active");

      const el = document.getElementById(`q-card-${i}`);
      if (el) {
        if (el.style.display === "none") {
          setAccuracyFilter("all");
        }
        el.scrollIntoView({ behavior: "smooth" });
      }
    };
    fragment.appendChild(item);
  });
  grid.appendChild(fragment);
}

function renderTestSummaryKPIs(container, stats, accuracies) {
  const totalAttempts = stats.totalAttempts || 0;
  const globalAvg = stats.average ? stats.average.toFixed(1) : "0.0";
  const highestScore = stats.highestScore !== undefined
    ? Number(stats.highestScore).toFixed(1)
    : (stats.allScores && stats.allScores.length ? Math.max(...stats.allScores).toFixed(1) : "0.0");
  const highErrorCount = accuracies.filter(acc => acc < 40).length;

  const kpiRow = document.createElement("div");
  kpiRow.className = "row row-cols-2 row-cols-md-4 g-3 mb-4";
  kpiRow.innerHTML = `
    <div class="col">
      <div class="kpi-card">
        <div class="kpi-card-label"><span>Attempts</span><i class="bi bi-people text-primary"></i></div>
        <div class="kpi-card-value text-primary">${totalAttempts}</div>
        <div class="kpi-card-sub">Submitted tests</div>
      </div>
    </div>
    <div class="col">
      <div class="kpi-card">
        <div class="kpi-card-label"><span>Global Avg</span><i class="bi bi-graph-up text-info"></i></div>
        <div class="kpi-card-value text-info">${globalAvg}%</div>
        <div class="kpi-card-sub">Class mean</div>
      </div>
    </div>
    <div class="col">
      <div class="kpi-card">
        <div class="kpi-card-label"><span>Highest</span><i class="bi bi-trophy text-success"></i></div>
        <div class="kpi-card-value text-success">${highestScore}%</div>
        <div class="kpi-card-sub">Top score</div>
      </div>
    </div>
    <div class="col">
      <div class="kpi-card">
        <div class="kpi-card-label"><span>High-Error Qs</span><i class="bi bi-exclamation-triangle text-danger"></i></div>
        <div class="kpi-card-value text-danger">${highErrorCount}</div>
        <div class="kpi-card-sub">&lt;40% accuracy</div>
      </div>
    </div>
  `;
  container.appendChild(kpiRow);
}

/**
 * UPDATED: Renders question analysis including user-specific surety percentages
 */
function renderQuestionAnalysis(container, questions, results, accuracies) {
  const lowCount = accuracies.filter(a => a < 40).length;
  const midCount = accuracies.filter(a => a >= 40 && a <= 70).length;
  const highCount = accuracies.filter(a => a > 70).length;

  const header = document.createElement("div");
  header.className = "d-flex justify-content-between align-items-center mb-3 mt-2 flex-wrap gap-2";
  header.innerHTML = `
    <h4 class="fw-bold border-start border-4 border-primary ps-3 mb-0">📊 Discussion Dashboard</h4>
    <div class="d-flex flex-wrap align-items-center gap-2">
      <div class="btn-group btn-group-sm" role="group" aria-label="Accuracy filter">
        <button type="button" class="btn btn-outline-primary active" data-acc-filter="all" onclick="setAccuracyFilter('all')">All (${questions.length})</button>
        <button type="button" class="btn btn-outline-danger" data-acc-filter="low" onclick="setAccuracyFilter('low')">&lt;40% (${lowCount})</button>
        <button type="button" class="btn btn-outline-warning" data-acc-filter="mid" onclick="setAccuracyFilter('mid')">40–70% (${midCount})</button>
        <button type="button" class="btn btn-outline-success" data-acc-filter="high" onclick="setAccuracyFilter('high')">&gt;70% (${highCount})</button>
      </div>
      <button type="button" class="btn btn-outline-secondary btn-sm" id="btn-sort-accuracy" onclick="toggleAccuracySort()">
        <i class="bi bi-sort-numeric-down me-1"></i>Lowest Accuracy First
      </button>
      <button type="button" class="btn btn-outline-primary btn-sm" onclick="copyHighErrorSummary()">
        <i class="bi bi-clipboard me-1"></i>Copy High-Error Summary
      </button>
    </div>`;
  container.appendChild(header);

  const searchBar = document.createElement("div");
  searchBar.className = "row g-2 mb-4";
  searchBar.innerHTML = `
    <div class="col-sm-8">
      <input type="search" id="discussion-search-input" class="form-control form-control-sm" placeholder="Search question text..." oninput="applyDiscussionFilters()">
    </div>
    <div class="col-sm-4">
      <div class="input-group input-group-sm">
        <input type="number" id="discussion-jump-input" class="form-control" min="1" max="${questions.length}" placeholder="Jump to Q# (1-${questions.length})">
        <button class="btn btn-outline-secondary" type="button" onclick="jumpToDiscussionQuestion()">Go</button>
      </div>
    </div>
  `;
  container.appendChild(searchBar);

  const cardsWrapper = document.createElement("div");
  cardsWrapper.id = "questions-cards-wrapper";
  container.appendChild(cardsWrapper);

  // PERFORMANCE OPTIMIZATION: Pre-calculate user names to avoid redundant string splitting in the nested loop
  const resultsWithUserNames = results.map(res => ({
    original: res,
    userName: res.userEmail ? res.userEmail.split("@")[0] : "Guest"
  }));

  questions.forEach((q, qIdx) => {
    // Each bucket now stores objects containing the username and their surety level
    const optionBuckets = q.options.map(() => []);
    const skippedUsers = [];
    const correctIndex = getCorrectIndex(q);

    resultsWithUserNames.forEach((item) => {
      const res = item.original;
      const userName = item.userName;
      const choice = res.userAnswers ? res.userAnswers[qIdx] : null;
      
      // Extract surety from the saved result data
      const suretyVal = (choice && choice.surety !== undefined) ? choice.surety + "%" : "N/A";

      if (!choice || choice.answer === undefined || choice.answer === -1) {
        skippedUsers.push({ name: userName, surety: suretyVal });
      } else if (optionBuckets[choice.answer]) {
        optionBuckets[choice.answer].push({ name: userName, surety: suretyVal });
      }
    });

    const accuracy = accuracies[qIdx];
    const card = document.createElement("div");
    card.id = `q-card-${qIdx}`;
    card.dataset.accuracy = accuracy;
    card.dataset.qindex = qIdx;
    card.className = `card mb-4 shadow-sm rounded-4 admin-q-card ${accuracy < 40 ? "high-error" : ""}`;

    const optionsHtml = q.options.map((opt, oIdx) => {
      const isCorrect = oIdx === correctIndex;
      const users = optionBuckets[oIdx];
      const percent = results.length > 0 ? Math.round((users.length / results.length) * 100) : 0;
      const barColor = isCorrect ? "bg-success" : "bg-secondary";

      return `
        <div class="p-3 rounded-3 mb-2 ${isCorrect ? "bg-success bg-opacity-10 border border-success" : "admin-opt-box"}">
            <div class="d-flex justify-content-between align-items-center gap-2">
                <div>
                    <span class="badge ${isCorrect ? "bg-success" : "bg-secondary"} me-2">${String.fromCharCode(65 + oIdx)}</span>
                    <span class="${isCorrect ? "fw-bold text-success" : ""}">${TextFormatter.formatQuestionText(opt)}</span>
                </div>
                <span class="fw-bold text-muted small text-nowrap">${users.length} Users (${percent}%)</span>
            </div>
            <div class="admin-opt-progress">
                <div class="admin-opt-progress-fill ${barColor}" style="width: ${percent}%"></div>
            </div>
            ${users.length > 0 ? (() => {
              const sureCount = users.filter(u => u.surety === "100%" || u.surety === "75%").length;
              const guessCount = users.filter(u => u.surety === "0%" || u.surety === "50%").length;
              return `
              <div class="mt-2">
                <small class="text-muted d-block mb-1">${sureCount} confident · ${guessCount} unsure/guess</small>
                <div class="d-flex flex-wrap gap-2 user-list-container">
                  ${users.map(u => `
                      <span class="badge user-tag d-flex align-items-center gap-1">
                          ${u.name}
                          <strong style="font-size: 0.65rem; border-left: 1px solid var(--border-color); padding-left: 4px;">
                              ${u.surety}
                          </strong>
                      </span>
                  `).join("")}
                </div>
              </div>`;
            })() : ""}
        </div>`;
    }).join("");

    card.innerHTML = `
        <div class="card-body p-4">
            <div class="d-flex justify-content-between mb-3">
                <span class="badge bg-primary bg-opacity-10 text-primary">Question ${qIdx + 1}</span>
                <span class="badge ${accuracy < 40 ? 'bg-danger' : accuracy <= 70 ? 'bg-warning text-dark' : 'bg-success'}">Accuracy: ${accuracy}%</span>
            </div>
            <div class="fw-bold mb-4 h5">${TextFormatter.formatQuestionText(q.text)}</div>
            <div class="row g-4">
                <div class="col-12">
                    ${optionsHtml}
                    <div class="mt-3 p-2 admin-opt-box rounded-3">
                        <small class="text-muted fw-bold">⚪ SKIPPED (${skippedUsers.length})</small>
                        <div class="d-flex flex-wrap gap-1 mt-1 user-list-container">
                            ${skippedUsers.map(u => `
                                <span class="badge user-tag">
                                    ${u.name} <small class="ms-1 opacity-75">(${u.surety})</small>
                                </span>
                            `).join("") || '<span class="small text-muted">None</span>'}
                        </div>
                    </div>
                </div>
                <div class="col-12">
                    <div class="explanation-box mb-3">
                        <h6 class="fw-bold text-warning-emphasis"><i class="bi bi-lightbulb me-1"></i>Explanation:</h6>
                        <div class="small m-0">${q.explanation ? TextFormatter.formatQuestionText(q.explanation) : "No explanation."}</div>
                    </div>
                    <div class="p-3 bg-primary bg-opacity-10 rounded-3">
                        <small class="fw-bold text-primary d-block mb-1">DISCUSSION TIP</small>
                        <p class="small m-0 text-primary-emphasis">
                            ${accuracy < 40 ? "⚠️ High error rate with mixed confidence." : "✅ Concept generally understood."}
                        </p>
                    </div>
                </div>
            </div>
        </div>`;
    cardsWrapper.appendChild(card);
  });
}

function matchesAccuracyBucket(acc, filter) {
  if (filter === "low") return acc < 40;
  if (filter === "mid") return acc >= 40 && acc <= 70;
  if (filter === "high") return acc > 70;
  return true;
}

function setAccuracyFilter(filter) {
  currentAccuracyFilter = filter;
  document.querySelectorAll("[data-acc-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-acc-filter") === filter);
  });
  applyDiscussionFilters();
}

function toggleAccuracySort() {
  currentSortMode = currentSortMode === "default" ? "lowest" : "default";
  const btn = document.getElementById("btn-sort-accuracy");
  if (btn) btn.classList.toggle("active", currentSortMode === "lowest");
  applyDiscussionFilters();
}

function applyDiscussionFilters() {
  const wrapper = document.getElementById("questions-cards-wrapper");
  if (!wrapper) return;

  const query = (document.getElementById("discussion-search-input")?.value || "").trim().toLowerCase();
  const cards = Array.from(wrapper.querySelectorAll(".admin-q-card"));
  cards.sort((a, b) => {
    if (currentSortMode === "lowest") {
      return Number(a.dataset.accuracy) - Number(b.dataset.accuracy);
    }
    return Number(a.dataset.qindex) - Number(b.dataset.qindex);
  });

  const paletteItems = document.querySelectorAll("#admin-palette-grid .palette-item");
  cards.forEach((card) => {
    const acc = Number(card.dataset.accuracy);
    const qIdx = Number(card.dataset.qindex);
    const textMatch = !query || (card.textContent || "").toLowerCase().includes(query);
    const visible = matchesAccuracyBucket(acc, currentAccuracyFilter) && textMatch;
    card.style.display = visible ? "" : "none";
    wrapper.appendChild(card);

    if (paletteItems[qIdx]) {
      paletteItems[qIdx].classList.toggle("dimmed", !visible);
    }
  });
}

function jumpToDiscussionQuestion() {
  const input = document.getElementById("discussion-jump-input");
  const num = parseInt(input?.value, 10);
  if (isNaN(num) || num < 1) return;
  const el = document.getElementById(`q-card-${num - 1}`);
  if (!el) return toastr.warning(`Question ${num} not found.`);
  if (el.style.display === "none") {
    const search = document.getElementById("discussion-search-input");
    if (search) search.value = "";
    setAccuracyFilter("all");
  }
  el.scrollIntoView({ behavior: "smooth" });
}

function copyHighErrorSummary() {
  const cards = Array.from(document.querySelectorAll("#questions-cards-wrapper .admin-q-card"));
  const highErr = cards.filter(c => Number(c.dataset.accuracy) < 40);
  if (highErr.length === 0) {
    return toastr.info("No high-error (<40%) questions in this test.");
  }
  const lines = highErr.map(c => {
    const qNum = Number(c.dataset.qindex) + 1;
    const acc = c.dataset.accuracy;
    return `Q${qNum} (${acc}% accuracy)`;
  });
  const text = `High-Error Questions (<40% accuracy):\n` + lines.join("\n");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toastr.success("High-error summary copied!"));
  } else {
    toastr.info(lines.join(", "));
  }
}

function renderOptimizedLeaderboard(container, leaderboardArr, stats) {
  let rows = leaderboardArr
    .map(
      (entry, i) => `
        <tr>
            <td class="fw-bold">#${i + 1}</td>
            <td>${entry.userEmail.split("@")[0]}</td>
            <td>${entry.score.toFixed(1)}</td>
            <td><span class="badge ${
              entry.scorePercent >= 80 ? "bg-success" : "bg-secondary"
            }">${entry.scorePercent}%</span></td>
        </tr>`
    )
    .join("");

  const lbCard = document.createElement("div");
  lbCard.className = "admin-surface-card overflow-hidden mb-4";
  lbCard.innerHTML = `
            <div class="p-4 border-bottom d-flex justify-content-between align-items-center flex-wrap gap-2">
                <div>
                    <h5 class="fw-bold text-primary m-0">🏆 Leaderboard</h5>
                    <small class="text-muted">Total Attempts: ${stats.totalAttempts} | Global Avg: ${stats.average ? stats.average.toFixed(1) : 0}%</small>
                </div>
            </div>
            <div class="table-responsive">
                <table class="table table-hover mb-0 align-middle">
                    <thead class="table-light"><tr><th>Rank</th><th>User</th><th>Score</th><th>Accuracy</th></tr></thead>
                    <tbody>${
                      rows ||
                      '<tr><td colspan="4" class="text-center py-3 text-muted">No records.</td></tr>'
                    }</tbody>
                </table>
            </div>`;
  container.appendChild(lbCard);
}


/**
 * Fetches all test attempts for a specific user email
 */
async function searchUserAttempts() {
    const email = document.getElementById("user-search-email").value.trim();
    const container = document.getElementById("user-attempts-container");
    const tbody = document.getElementById("user-attempts-body");
    const displayEmail = document.getElementById("display-search-email");

    if (!email) return toastr.warning("Please enter a user email.");

    const summaryStrip = document.getElementById("user-summary-strip");
    if (summaryStrip) summaryStrip.innerHTML = "";

    // UI Loading state
    tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4"><div class="spinner-border spinner-border-sm text-primary"></div> Fetching user records...</td></tr>';
    container.style.display = "block";
    displayEmail.textContent = email;

    try {
        let snapshot = await db.collection("results")
            .where("userEmail", "==", email)
            .orderBy("timestamp", "desc")
            .get();

        if (snapshot.empty && email !== email.toLowerCase()) {
            snapshot = await db.collection("results")
                .where("userEmail", "==", email.toLowerCase())
                .orderBy("timestamp", "desc")
                .get();
        }

        if (snapshot.empty) {
            tbody.innerHTML = '<tr><td colspan="5" class="text-center text-muted py-4">No attempts found for this user.</td></tr>';
            return;
        }

        tbody.innerHTML = "";
        let totalScoreSum = 0;
        let bestScore = 0;
        const totalCount = snapshot.size;
        const subjectsSet = new Set();

        snapshot.forEach(doc => {
            const data = doc.data();
            const date = data.timestamp ? new Date(data.timestamp.toDate()).toLocaleDateString() : "N/A";
            const pct = Number(data.scorePercent || 0);
            totalScoreSum += pct;
            if (pct > bestScore) bestScore = pct;
            if (data.subject) subjectsSet.add(data.subject);
            const scoreBadgeClass = pct >= 70 ? "bg-success" : pct >= 40 ? "bg-warning text-dark" : "bg-danger";
            
            const tr = document.createElement("tr");
            tr.dataset.subject = data.subject || "";
            tr.innerHTML = `
                <td><small class="text-muted">${date}</small></td>
                <td><span class="fw-bold"></span></td>
                <td></td>
                <td><span class="badge ${scoreBadgeClass}">${pct}%</span></td>
                <td class="text-end">
                    <button type="button" class="btn btn-outline-primary btn-sm me-1 view-attempt-btn">
                        <i class="bi bi-eye"></i> View
                    </button>
                    <button type="button" class="btn btn-outline-danger btn-sm delete-attempt-btn">
                        <i class="bi bi-trash"></i> Delete
                    </button>
                </td>
            `;
            tr.children[1].querySelector("span").textContent = data.subject || "—";
            tr.children[2].textContent = data.chapterName || "—";
            tr.querySelector(".view-attempt-btn").addEventListener("click", () => {
              viewUserAttempt(doc.id, data.chapterId, data.chapterName || "Test");
            });
            tr.querySelector(".delete-attempt-btn").addEventListener("click", () => {
              deleteAttempt(doc.id, data.chapterName || "Test", email, `${pct}%`, date);
            });
            tbody.appendChild(tr);
        });

        const subjFilter = document.getElementById("user-attempt-subject-filter");
        if (subjFilter) {
          subjFilter.innerHTML = '<option value="all">All Subjects</option>' +
            Array.from(subjectsSet).sort().map(s => `<option value="${s}">${s}</option>`).join("");
        }

        if (summaryStrip) {
            const avgScore = (totalScoreSum / totalCount).toFixed(1);
            summaryStrip.innerHTML = `
              <span class="badge bg-primary-subtle text-primary border border-primary-subtle px-2 py-1">Attempts: ${totalCount}</span>
              <span class="badge bg-info-subtle text-info border border-info-subtle px-2 py-1">Avg: ${avgScore}%</span>
              <span class="badge bg-success-subtle text-success border border-success-subtle px-2 py-1">Best: ${bestScore}%</span>
            `;
        }

    } catch (error) {
        console.error("Search Error:", error);
        toastr.error("Error fetching user data. Ensure index is created in Firebase if required.");
        tbody.innerHTML = '<tr><td colspan="5" class="text-center text-danger">Failed to load data.</td></tr>';
    }
}

function filterUserAttemptsTable() {
  const subj = document.getElementById("user-attempt-subject-filter")?.value || "all";
  document.querySelectorAll("#user-attempts-body tr").forEach((tr) => {
    if (!tr.dataset.subject && tr.children.length < 2) return;
    tr.style.display = subj === "all" || tr.dataset.subject === subj ? "" : "none";
  });
}

/**
 * Deletes a specific result document from Firestore
 */
let pendingDelete = null;

function deleteAttempt(docId, testName, userEmail = "—", scoreStr = "—", dateStr = "—") {
    pendingDelete = { docId, testName };
    const uEl = document.getElementById("delete-confirm-user");
    const tEl = document.getElementById("delete-confirm-test");
    const sEl = document.getElementById("delete-confirm-score");
    const dEl = document.getElementById("delete-confirm-date");
    if (uEl) uEl.textContent = userEmail;
    if (tEl) tEl.textContent = testName;
    if (sEl) sEl.textContent = scoreStr;
    if (dEl) dEl.textContent = dateStr;
    const modal = bootstrap.Modal.getOrCreateInstance(
      document.getElementById("delete-confirm-modal")
    );
    modal.show();
}

/**
 * Advanced Delete: Removes the result document and reverts global chapter statistics.
 */
async function confirmDeleteAttempt() {
    if (!pendingDelete) return;
    const { docId, testName } = pendingDelete;
    pendingDelete = null;
    const modal = bootstrap.Modal.getInstance(
      document.getElementById("delete-confirm-modal")
    );
    if (modal) modal.hide();

    try {
        // 1. Get the result data first to know what values to subtract from stats
        const resultRef = db.collection("results").doc(docId);
        const resultSnap = await resultRef.get();

        if (!resultSnap.exists) {
            toastr.error("Result record not found.");
            return;
        }

        const data = resultSnap.data();
        const chapterId = data.chapterId;
        const scorePercent = data.scorePercent;
        const userAnswers = data.userAnswers || {};
        const statsRef = db.collection("chapter_stats").doc(chapterId);

        // 2. Run a Transaction to ensure atomic updates
        await db.runTransaction(async (transaction) => {
            const statsSnap = await transaction.get(statsRef);
            
            // Delete the primary result record
            transaction.delete(resultRef);

            if (statsSnap.exists) {
                const stats = statsSnap.data();
                
                // Calculate new aggregate values
                const newAttempts = Math.max(0, (stats.totalAttempts || 1) - 1);
                const newTotalScore = Math.max(0, (stats.totalScore || 0) - scorePercent);
                const newAverage = newAttempts > 0 ? newTotalScore / newAttempts : 0;

                // Update allScores array (remove one instance of this score)
                let newAllScores = [...(stats.allScores || [])];
                const scoreIndex = newAllScores.indexOf(scorePercent);
                if (scoreIndex > -1) newAllScores.splice(scoreIndex, 1);
                
                const newHighest = newAllScores.length > 0 ? Math.max(...newAllScores) : 0;

                // Update Leaderboard (remove this specific user's entry)
                let newLeaderboard = (stats.leaderboard || []).filter(entry => {
                    // 1. Primary Check: If we have a linked Result ID (new system), match exactly
                    if (entry.resultId && entry.resultId === docId) {
                        return false; // Remove this entry
                    }

                    // 2. Fallback Check: For legacy data, match Email + Score + Approximate Time
                    if (entry.userEmail === data.userEmail) {
                        const scoreMatch = Math.abs(entry.scorePercent - scorePercent) < 0.1;

                        // Time match: entry.rankTime is ISO String, data.timestamp is Firestore Timestamp
                        const entryTime = new Date(entry.rankTime).getTime();
                        const dataTime = data.timestamp ? data.timestamp.toDate().getTime() : 0;
                        const timeDiff = Math.abs(entryTime - dataTime);
                        const timeMatch = timeDiff < 5000; // 5 seconds tolerance

                        if (scoreMatch && timeMatch) {
                            return false; // Remove this entry
                        }
                    }

                    return true; // Keep this entry
                });

                // Revert Question-wise Counts (correctCounts and attemptedCounts)
                let cCounts = [...(stats.correctCounts || [])];
                let aCounts = [...(stats.attemptedCounts || [])];

                // Note: We need the quiz structure to know which index is correct
                // This assumes quizDataCache or a global quiz reference is available
                // If not, we use the isCorrect flag stored in userAnswers if available
                Object.entries(userAnswers).forEach(([idx, ans]) => {
                    const i = parseInt(idx);
                    if (aCounts[i] > 0) aCounts[i]--;
                    if (ans.isCorrect && cCounts[i] > 0) cCounts[i]--;
                });

                transaction.update(statsRef, {
                    totalAttempts: newAttempts,
                    totalScore: newTotalScore,
                    average: newAverage,
                    allScores: newAllScores,
                    highestScore: newHighest,
                    leaderboard: newLeaderboard,
                    correctCounts: cCounts,
                    attemptedCounts: aCounts
                });
            }
        });

        toastr.success("Attempt deleted and global stats updated!");
        
        // Refresh UI
        searchUserAttempts();
        
        // Clear local caches to force fresh data on next analysis
        adminAnalysisCache = {};

    } catch (error) {
        console.error("Delete Transaction Error:", error);
        toastr.error("Failed to complete full deletion.");
    }
}
/**
 * Views a specific attempt in a modal.
 */
async function viewUserAttempt(docId, chapterId, chapterName) {
    const modalBody = document.getElementById("user-review-modal-body");
    const modalTitle = document.getElementById("user-review-modal-title");

    modalTitle.textContent = `Review: ${chapterName}`;
    modalBody.innerHTML = '<div class="text-center py-5"><div class="spinner-border text-primary"></div><p>Fetching test details...</p></div>';

    const reviewModal = bootstrap.Modal.getOrCreateInstance(document.getElementById('user-review-modal'));
    reviewModal.show();

    try {
        // Fetch result and questions in parallel
        const [resultSnap, questions] = await Promise.all([
            db.collection("results").doc(docId).get(),
            DataManager.fetchQuizQuestions(chapterId)
        ]);

        if (!resultSnap.exists) {
            throw new Error("Result record not found.");
        }
        if (!questions) {
            throw new Error("Quiz questions not found.");
        }


        const resultData = resultSnap.data();
        const userAnswers = resultData.userAnswers || {};

        let correctCount = 0;
        let incorrectCount = 0;
        let unattemptedCount = 0;

        let subjectStats = {};

        questions.forEach((q, index) => {
            const correctIndex = getCorrectIndex(q);
            const uAns = userAnswers[index];
            const attempted = isValidAnswer(uAns);
            const isCorrect = attempted && uAns.answer === correctIndex;

            if (!attempted) {
                unattemptedCount++;
            } else if (isCorrect) {
                correctCount++;
            } else {
                incorrectCount++;
            }

            if (q.subject) {
                const subj = q.subject.trim();
                if (!subjectStats[subj]) {
                    subjectStats[subj] = { total: 0, correct: 0, incorrect: 0, unattempted: 0 };
                }
                subjectStats[subj].total++;
                if (!attempted) subjectStats[subj].unattempted++;
                else if (isCorrect) subjectStats[subj].correct++;
                else subjectStats[subj].incorrect++;
            }
        });

        let subjectStatsHtml = '';
        if (Object.keys(subjectStats).length > 0) {
            subjectStatsHtml = `
                <div class="card mb-4 border-0 shadow-sm">
                    <div class="card-header bg-white fw-bold"><i class="bi bi-bar-chart-fill me-2 text-primary"></i>Subject-wise Performance</div>
                    <div class="table-responsive">
                        <table class="table table-sm table-hover mb-0 text-center align-middle">
                            <thead class="table-light">
                                <tr>
                                    <th class="text-start">Subject</th>
                                    <th>Total</th>
                                    <th class="text-success">Correct</th>
                                    <th class="text-danger">Incorrect</th>
                                    <th class="text-secondary">Unattempted</th>
                                    <th>Accuracy</th>
                                </tr>
                            </thead>
                            <tbody>
            `;

            Object.keys(subjectStats).sort().forEach(subj => {
                const s = subjectStats[subj];
                const attempted = s.correct + s.incorrect;
                const acc = attempted > 0 ? Math.round((s.correct / attempted) * 100) : 0;
                subjectStatsHtml += `
                    <tr>
                        <td class="text-start fw-bold">${subj}</td>
                        <td>${s.total}</td>
                        <td class="text-success">${s.correct}</td>
                        <td class="text-danger">${s.incorrect}</td>
                        <td class="text-secondary">${s.unattempted}</td>
                        <td><span class="badge ${acc >= 70 ? 'bg-success' : acc >= 40 ? 'bg-warning text-dark' : 'bg-danger'}">${acc}%</span></td>
                    </tr>
                `;
            });
            subjectStatsHtml += `</tbody></table></div></div>`;
        }

        let html = `
            <div class="row mb-4">
                <div class="col-md-3">
                    <div class="card bg-primary text-white border-0 shadow-sm h-100">
                        <div class="card-body text-center p-3">
                            <h6 class="opacity-75 mb-1">Score</h6>
                            <h3 class="fw-bold mb-0">${resultData.scorePercent}%</h3>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card bg-success text-white border-0 shadow-sm h-100">
                        <div class="card-body text-center p-3">
                            <h6 class="opacity-75 mb-1">Correct</h6>
                            <h3 class="fw-bold mb-0">${correctCount}</h3>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card bg-danger text-white border-0 shadow-sm h-100">
                        <div class="card-body text-center p-3">
                            <h6 class="opacity-75 mb-1">Incorrect</h6>
                            <h3 class="fw-bold mb-0">${incorrectCount}</h3>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card bg-secondary text-white border-0 shadow-sm h-100">
                        <div class="card-body text-center p-3">
                            <h6 class="opacity-75 mb-1">Unattempted</h6>
                            <h3 class="fw-bold mb-0">${unattemptedCount}</h3>
                        </div>
                    </div>
                </div>
            </div>

            ${subjectStatsHtml}

            <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
                <h5 class="fw-bold m-0">Detailed Analysis</h5>
                <div class="d-flex flex-wrap align-items-center gap-2">
                  <div class="btn-group btn-group-sm" role="group">
                    <input type="radio" class="btn-check" name="adminQFilter" id="btnradio-all" autocomplete="off" checked onchange="filterAdminQuestions('all')">
                    <label class="btn btn-outline-primary" for="btnradio-all">All</label>

                    <input type="radio" class="btn-check" name="adminQFilter" id="btnradio-correct" autocomplete="off" onchange="filterAdminQuestions('correct')">
                    <label class="btn btn-outline-success" for="btnradio-correct">Correct</label>

                    <input type="radio" class="btn-check" name="adminQFilter" id="btnradio-incorrect" autocomplete="off" onchange="filterAdminQuestions('incorrect')">
                    <label class="btn btn-outline-danger" for="btnradio-incorrect">Incorrect</label>

                    <input type="radio" class="btn-check" name="adminQFilter" id="btnradio-unattempted" autocomplete="off" onchange="filterAdminQuestions('unattempted')">
                    <label class="btn btn-outline-secondary" for="btnradio-unattempted">Unattempted</label>
                </div>
                  <select id="adminSubjFilter" class="form-select form-select-sm w-auto" onchange="filterAdminQuestions()">
                    <option value="all">All Subjects</option>
                    ${Object.keys(subjectStats).sort().map(s => `<option value="${s}">${s}</option>`).join('')}
                  </select>
                </div>
            </div>

            <div class="mt-2" id="admin-questions-list">
        `;

        questions.forEach((q, index) => {
            const correctIndex = getCorrectIndex(q);
            const uAns = userAnswers[index];
            const attempted = isValidAnswer(uAns);
            const isCorrect = attempted && uAns.answer === correctIndex;

            let statusBadge = '';
            let borderClass = 'border-secondary';
            let statusClass = 'unattempted';

            if (!attempted) {
                statusBadge = '<span class="badge bg-secondary mb-2">Unattempted</span>';
            } else if (isCorrect) {
                statusBadge = '<span class="badge bg-success mb-2">Correct</span>';
                borderClass = 'border-success';
                statusClass = 'correct';
            } else {
                statusBadge = '<span class="badge bg-danger mb-2">Incorrect</span>';
                borderClass = 'border-danger';
                statusClass = 'incorrect';
            }

            const suretyLabel = uAns && uAns.surety !== undefined ? `<span class="badge bg-info text-dark ms-2">Confidence: ${uAns.surety}%</span>` : '';
            const timeSec = resultData.questionTimeSpent ? Math.round(resultData.questionTimeSpent[index] || 0) : 0;
            const timeLabel = timeSec > 0 ? `<span class="badge bg-secondary-subtle text-secondary border ms-1">${timeSec}s</span>` : '';
            const subjDataAttr = q.subject ? `data-subj="${q.subject.trim()}"` : '';

            html += `
                <div class="card mb-4 border-0 shadow-sm border-start border-4 ${borderClass} admin-review-q-card" data-status="${statusClass}" ${subjDataAttr}>
                    <div class="card-body">
                        <div class="d-flex justify-content-between align-items-start mb-2">
                            <h6 class="fw-bold text-secondary mb-0">Question ${index + 1}</h6>
                            <div>${statusBadge}${suretyLabel}${timeLabel}</div>
                        </div>
                                <div class="mb-3 lead" style="font-size: 1.1rem;">${TextFormatter.formatQuestionText(q.text || q.question || 'Missing question text')}</div>
                        <div class="options-container ps-3">
            `;

            q.options.forEach((opt, optIdx) => {
                let optClass = "p-2 mb-2 rounded border";
                let icon = "";

                if (optIdx === correctIndex) {
                    optClass += " bg-success text-white border-success";
                    icon = '<i class="bi bi-check-circle-fill me-2"></i>';
                } else if (attempted && uAns.answer === optIdx) {
                    optClass += " bg-danger text-white border-danger";
                    icon = '<i class="bi bi-x-circle-fill me-2"></i>';
                } else {
                    optClass += " admin-opt-box";
                    icon = '<i class="bi bi-circle me-2 text-muted"></i>';
                }

                html += `<div class="${optClass}">${icon}${TextFormatter.formatQuestionText(opt)}</div>`;
            });

            html += `
                        </div>
                        ${q.explanation ? `
                            <div class="mt-3 p-3 bg-light rounded border-start border-warning border-4">
                                <h6 class="fw-bold text-warning-emphasis"><i class="bi bi-lightbulb me-1"></i>Explanation</h6>
                                <div class="small">${TextFormatter.formatQuestionText(q.explanation)}</div>
                            </div>
                        ` : ''}
                    </div>
                </div>
            `;
        });

        html += `</div>`;
        modalBody.innerHTML = html;

    } catch (error) {
        console.error("Error loading user attempt details:", error);
        modalBody.innerHTML = `<div class="alert alert-danger">Error loading details: ${error.message}</div>`;
    }
}


function filterAdminQuestions(statusOverride) {
    let selectedStatus = 'all';

    // Find selected status from radio buttons
    document.querySelectorAll('input[name="adminQFilter"]').forEach(radio => {
        if (radio.checked) {
            selectedStatus = radio.id.replace('btnradio-', '');
        }
    });

    // Handle direct click override from radio buttons (because onchange passes 'all', 'correct' etc)
    if (statusOverride) {
        selectedStatus = statusOverride;
    }

    const selectedSubj = document.getElementById('adminSubjFilter') ? document.getElementById('adminSubjFilter').value : 'all';

    const cards = document.querySelectorAll('.admin-review-q-card');
    cards.forEach(card => {
        const qStatus = card.getAttribute('data-status');
        const qSubj = card.getAttribute('data-subj');

        const statusMatch = selectedStatus === 'all' || selectedStatus === qStatus;
        const subjMatch = selectedSubj === 'all' || selectedSubj === qSubj;

        if (statusMatch && subjMatch) {
            card.classList.remove('d-none');
        } else {
            card.classList.add('d-none');
        }
    });
}

/* =========================================
   REPORTED QUESTIONS QUEUE
   ========================================= */
let cachedReports = [];
let reportsLoadedOnce = false;
let currentReportFilter = "open";

async function loadQuestionReports(force = false) {
  const container = document.getElementById("question-reports-list");
  if (!container) return;
  if (reportsLoadedOnce && !force) {
    renderQuestionReports();
    return;
  }

  container.innerHTML = '<div class="text-center py-4"><div class="spinner-border spinner-border-sm text-primary"></div> Loading reported questions...</div>';
  try {
    const snap = await db.collection("question_reports").orderBy("timestamp", "desc").limit(200).get();
    cachedReports = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    reportsLoadedOnce = true;
    renderQuestionReports();
  } catch (err) {
    console.error("Failed to load reports:", err);
    container.innerHTML = '<div class="alert alert-danger">Failed to load reported questions.</div>';
  }
}

function setReportFilter(filter) {
  currentReportFilter = filter;
  document.querySelectorAll("[data-report-filter]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-report-filter") === filter);
  });
  renderQuestionReports();
}

function renderQuestionReports() {
  const container = document.getElementById("question-reports-list");
  if (!container) return;

  const openCount = cachedReports.filter(r => r.status !== "resolved").length;
  const badge = document.getElementById("reports-open-badge");
  if (badge) {
    badge.textContent = openCount;
    badge.classList.toggle("d-none", openCount === 0);
  }

  const filtered = cachedReports.filter(r => {
    const isResolved = r.status === "resolved";
    if (currentReportFilter === "open") return !isResolved;
    if (currentReportFilter === "resolved") return isResolved;
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="text-center py-4 text-muted">No ${currentReportFilter === "all" ? "" : currentReportFilter + " "}reported questions.</div>`;
    return;
  }

  container.innerHTML = "";
  filtered.forEach(r => {
    const isResolved = r.status === "resolved";
    const dt = r.timestamp?.toDate ? r.timestamp.toDate().toLocaleString() : "—";
    const card = document.createElement("div");
    card.className = `card mb-3 border-0 shadow-sm border-start border-4 ${isResolved ? "border-success" : "border-danger"}`;
    card.innerHTML = `
      <div class="card-body">
        <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
          <div>
            <span class="badge ${isResolved ? "bg-success" : "bg-danger"} me-1">${isResolved ? "Resolved" : "Open"}</span>
            <span class="fw-bold small">${r.chapterId || "Unknown Test"}</span>
            <span class="text-muted small ms-1">· Q${typeof r.questionIndex === "number" ? r.questionIndex + 1 : "?"}</span>
          </div>
          <small class="text-muted">${r.userEmail || "guest"} · ${dt}</small>
        </div>
        <p class="small mb-3"></p>
        <div class="d-flex gap-2">
          <button type="button" class="btn btn-sm ${isResolved ? "btn-outline-secondary" : "btn-outline-success"} toggle-report-btn">
            <i class="bi ${isResolved ? "bi-arrow-counterclockwise" : "bi-check-lg"} me-1"></i>${isResolved ? "Reopen" : "Mark Resolved"}
          </button>
          <button type="button" class="btn btn-sm btn-outline-danger delete-report-btn">
            <i class="bi bi-trash me-1"></i>Delete
          </button>
        </div>
      </div>
    `;
    card.querySelector("p").textContent = r.questionText || "(No question text)";
    card.querySelector(".toggle-report-btn").addEventListener("click", () => toggleReportStatus(r.id, r.status));
    card.querySelector(".delete-report-btn").addEventListener("click", () => deleteQuestionReport(r.id));
    container.appendChild(card);
  });
}

async function toggleReportStatus(docId, currentStatus) {
  const nextStatus = currentStatus === "resolved" ? "open" : "resolved";
  try {
    await db.collection("question_reports").doc(docId).update({ status: nextStatus });
    const item = cachedReports.find(r => r.id === docId);
    if (item) item.status = nextStatus;
    renderQuestionReports();
    toastr.success(nextStatus === "resolved" ? "Marked as resolved." : "Reopened report.");
  } catch (err) {
    console.error("Failed to update report:", err);
    toastr.error("Failed to update report status.");
  }
}

async function deleteQuestionReport(docId) {
  try {
    await db.collection("question_reports").doc(docId).delete();
    cachedReports = cachedReports.filter(r => r.id !== docId);
    renderQuestionReports();
    toastr.success("Report deleted.");
  } catch (err) {
    console.error("Failed to delete report:", err);
    toastr.error("Failed to delete report.");
  }
}

/* =========================================
   USER APPROVAL MANAGEMENT
   ========================================= */
let cachedApprovalUsers = [];
let approvalFilterMode = "pending";

async function loadUserApprovals() {
  const container = document.getElementById("user-approvals-list");
  if (container && cachedApprovalUsers.length === 0) {
    container.innerHTML = '<div class="text-center py-4 text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Loading users...</div>';
  }
  try {
    const snap = await db.collection("users").get();
    cachedApprovalUsers = snap.docs.map((doc) => ({ ...doc.data(), uid: doc.id }));
    cachedApprovalUsers.sort((a, b) => {
      const ta = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
      return tb - ta;
    });
    updatePendingApprovalBadge();
    renderUserApprovals();
  } catch (err) {
    console.error("Failed to load user approvals:", err);
    if (container) {
      container.innerHTML = '<div class="alert alert-danger small mb-0">Failed to load users. Check Firestore rules for admin read access on the <code>users</code> collection.</div>';
    }
  }
}

function updatePendingApprovalBadge() {
  const badge = document.getElementById("admin-pending-badge");
  if (!badge) return;
  const pendingCount = cachedApprovalUsers.filter((u) => (u.status || "pending") === "pending").length;
  badge.textContent = pendingCount;
  badge.classList.toggle("d-none", pendingCount === 0);
}

function setApprovalFilter(mode) {
  approvalFilterMode = mode || "pending";
  document.querySelectorAll("[data-approval-filter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.approvalFilter === approvalFilterMode);
  });
  renderUserApprovals();
}

function renderUserApprovals() {
  const container = document.getElementById("user-approvals-list");
  if (!container) return;

  const query = (document.getElementById("approval-search")?.value || "").trim().toLowerCase();
  const filtered = cachedApprovalUsers.filter((u) => {
    const status = u.status || "pending";
    if (approvalFilterMode !== "all" && status !== approvalFilterMode) return false;
    if (query) {
      const hay = `${u.email || ""} ${u.displayName || ""} ${u.uid || ""}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="text-center py-4 text-muted">No ${approvalFilterMode === "all" ? "" : approvalFilterMode} users found.</div>`;
    return;
  }

  container.innerHTML = "";
  const list = document.createElement("div");
  list.className = "list-group list-group-flush";

  filtered.forEach((u) => {
    const status = u.status || "pending";
    const badgeClass =
      status === "approved"
        ? "bg-success"
        : status === "rejected"
        ? "bg-danger"
        : "bg-warning text-dark";
    const createdStr =
      u.createdAt && u.createdAt.toDate ? u.createdAt.toDate().toLocaleString() : "—";
    const providerLabel = (u.provider || "password").includes("google") ? "Google" : "Email";

    const item = document.createElement("div");
    item.className = "list-group-item px-0 py-3 d-flex justify-content-between align-items-center flex-wrap gap-2";

    const info = document.createElement("div");
    info.innerHTML = `
      <div class="d-flex align-items-center gap-2 flex-wrap">
        <strong class="user-email-text"></strong>
        <span class="badge ${badgeClass} text-uppercase">${status}</span>
        <span class="badge bg-light text-dark border">${providerLabel}</span>
      </div>
      <div class="small text-muted mt-1">
        <span class="user-name-text"></span>
        <span>Signed up: ${createdStr}</span>
      </div>
    `;
    info.querySelector(".user-email-text").textContent = u.email || u.uid;
    info.querySelector(".user-name-text").textContent = u.displayName ? `${u.displayName} · ` : "";

    const actions = document.createElement("div");
    actions.className = "d-flex gap-2";

    if (status !== "approved") {
      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "btn btn-sm btn-success fw-semibold";
      approveBtn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Approve';
      approveBtn.onclick = () => updateUserApprovalStatus(u.uid, "approved");
      actions.appendChild(approveBtn);
    }
    if (status !== "rejected") {
      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "btn btn-sm btn-outline-danger";
      rejectBtn.innerHTML = '<i class="bi bi-x-lg me-1"></i>Reject';
      rejectBtn.onclick = () => updateUserApprovalStatus(u.uid, "rejected");
      actions.appendChild(rejectBtn);
    }

    item.appendChild(info);
    item.appendChild(actions);
    list.appendChild(item);
  });

  container.appendChild(list);
}

async function updateUserApprovalStatus(uid, newStatus) {
  if (!uid) return;
  try {
    const adminUser = auth.currentUser;
    await db.collection("users").doc(uid).set(
      {
        status: newStatus,
        reviewedAt: firebase.firestore.FieldValue.serverTimestamp(),
        reviewedBy: adminUser ? adminUser.email : "admin",
      },
      { merge: true }
    );
    const target = cachedApprovalUsers.find((u) => u.uid === uid);
    if (target) target.status = newStatus;
    updatePendingApprovalBadge();
    renderUserApprovals();
    toastr.success(`User ${newStatus}.`);
  } catch (err) {
    console.error("Failed to update user approval:", err);
    toastr.error("Failed to update user approval status.");
  }
}
