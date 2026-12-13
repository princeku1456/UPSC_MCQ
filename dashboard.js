/* =========================================
   3. DASHBOARD LOGIC (Stats & Graph)
   ========================================= */

/* =========================================
   3. DASHBOARD LOGIC (Stats & Graph)
   ========================================= */

async function loadUserDashboard(forceRefresh = false) {
  if (!currentUser || !currentUser.emailVerified) return;

  // Use in-memory check to prevent redundant calls during the same session.
  // Check if either history is populated or if we have attempted to load (dashboardDataLoaded)
  if (!forceRefresh && dashboardDataLoaded && (userHistory.length > 0 || practiceHistory.length > 0)) {
    renderDashboardUI();
    return;
  }

  try {
    // Incrementally sync user history (Smart Sync)
    // This fetches only new records if local cache exists
    const historyData = await DataManager.syncUserHistory(currentUser.uid, forceRefresh);
    const practiceData = await DataManager.syncPracticeHistory(currentUser.uid, forceRefresh);

    if (historyData) {
        userHistory = historyData;
    }
    if (practiceData) {
        practiceHistory = practiceData;
    }

    if (historyData || practiceData) {
        dashboardDataLoaded = true;
        renderDashboardUI();
    }
  } catch (error) {
    console.error("Error loading dashboard:", error);
    toastr.error("Failed to load performance data.");
  }
}
/**
 * UPDATED: Renders UI with Precision, Negative Drain, and Concept Gap analysis.
 * Removed "Best Subject" logic.
 */
/**
 * Refreshes only the dashboard charts without re-running full UI logic.
 * Useful for theme changes.
 */
function refreshDashboardChartsOnly() {
    if (!userHistory || userHistory.length === 0) return;

    // Refresh Performance Chart
    if (performanceChartInstance) {
        renderPerformanceChart(userHistory);
    }

    // Refresh Global Confidence Chart
    if (globalConfidenceChartInstance) {
         const { confValues, confStats } = calculateConfidenceStats(userHistory);
         renderGlobalConfidenceChart(confValues, confStats);
    }
}

function switchDashboardMode(mode) {
    currentDashboardMode = mode;

    // Update active class on buttons if needed, but the radio inputs handle visual state mostly.
    // If using custom styling on labels, might need to ensure they update.
    // The Bootstrap 'btn-check' + label approach handles visual toggle automatically.

    renderDashboardUI();
}

/**
 * Renders UI.
 * Stats are cumulative (Test + Practice).
 * Charts are toggled based on currentDashboardMode.
 */
function renderDashboardUI() {
  const combinedHistory = [...userHistory, ...practiceHistory];
  const chartData = currentDashboardMode === 'quiz' ? userHistory : practiceHistory;

  // Empty state for new users (P1-19)
  const emptyState = document.getElementById("dashboard-empty-state");
  if (emptyState) {
    emptyState.classList.toggle("d-none", combinedHistory.length > 0);
  }

  // 1. Cumulative Stats Calculation
  const totalTests = combinedHistory.length;
  const avgScore = totalTests
    ? (combinedHistory.reduce((acc, curr) => acc + curr.scorePercent, 0) / totalTests).toFixed(1)
    : 0;

  // Initialize accumulators for cumulative metrics
  let totalCorrect = 0, 
      totalIncorrect = 0, 
      totalAttempted = 0, 
      totalQs = 0;
  
  // Aggregate data (cumulative)
  combinedHistory.forEach(res => {
    if (res.totalMarks) {
      totalQs += (res.totalMarks / 2);
    } else {
       totalQs += (res.correctCount + res.incorrectCount + res.unattemptedCount) || 0;
    }

    if (res.userAnswers) {
      Object.values(res.userAnswers).forEach(ans => {
        if (ans && (ans.answer !== undefined && ans.answer !== -1)) {
            totalAttempted++;
            if (ans.isCorrect) totalCorrect++;
            else totalIncorrect++;
        }
      });
    }
  });

  const totalUnattempted = totalQs - totalAttempted;

  const precisionRate = totalAttempted ? ((totalCorrect / totalAttempted) * 100).toFixed(1) : 0;
  const negativeLoss = totalIncorrect * 0.66;
  const positiveGain = totalCorrect * 2;
  const negativeDrain = positiveGain ? ((negativeLoss / positiveGain) * 100).toFixed(1) : 0;

  // 2. Update Standard UI Elements (Cumulative)
  document.getElementById("stat-total-tests").textContent = totalTests;
  document.getElementById("stat-avg-score").textContent = avgScore + "%";
  
  document.getElementById("stat-all-total").textContent = totalQs;
  document.getElementById("stat-all-attempted").textContent = totalAttempted;
  document.getElementById("stat-all-unattempted").textContent = Math.max(0, totalUnattempted);
  document.getElementById("stat-all-correct").textContent = totalCorrect;
  document.getElementById("stat-all-incorrect").textContent = totalIncorrect;

  document.getElementById("stat-precision-rate").textContent = precisionRate + "%";
  document.getElementById("stat-negative-drain").textContent = negativeDrain + "%";

  // 3. Prepare Confidence Data & Render Charts (Toggled Source)
  const { confValues, confStats } = calculateConfidenceStats(chartData);

  renderPerformanceChart(chartData);
  renderGlobalConfidenceChart(confValues, confStats);

  // Concept Gap Analysis (Cumulative, but practically only Quizzes contribute due to missing global stats for Practice)
  updateConceptGapStat(combinedHistory);

  // Continue where you left off (Step 5)
  renderContinueCard();
}

function getLatestUnfinishedAttempt() {
  let best = null;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || key.indexOf("quiz_progress_") !== 0) continue;
    const chapterId = key.substring("quiz_progress_".length);
    if (!AccessManager.canAccess(chapterId)) continue;
    let p;
    try { p = JSON.parse(localStorage.getItem(key)); } catch (e) { continue; }
    if (!p || Date.now() - (p.timestamp || 0) > 24 * 60 * 60 * 1000) continue;
    if (!p.subject || !p.chapterName) continue;
    if (!best || (p.timestamp || 0) > (best.timestamp || 0)) best = { ...p, chapterId };
  }
  return best;
}

function renderContinueCard() {
  const box = document.getElementById("continue-card-container");
  if (!box) return;
  const attempt = getLatestUnfinishedAttempt();
  if (!attempt) { box.replaceChildren(); return; }

  const answeredCount = Object.values(attempt.userAnswers || {}).filter(isValidAnswer).length;
  const minutesLeft = Math.max(0, Math.round((attempt.remainingTime || 0) / 60));

  const card = document.createElement("div");
  card.className = "card border-0 shadow-sm rounded-4 p-4 mb-4";
  card.style.background = "linear-gradient(135deg, var(--bg-card) 0%, var(--option-hover) 100%)";

  const inner = document.createElement("div");
  inner.className = "d-flex flex-wrap justify-content-between align-items-center gap-2";

  const textWrap = document.createElement("div");
  const title = document.createElement("h5");
  title.className = "fw-bold text-primary mb-1";
  title.textContent = "Continue where you left off";
  const meta = document.createElement("p");
  meta.className = "text-muted small mb-0";
  meta.textContent = `${attempt.subject} · ${attempt.chapterName} · ${answeredCount} answered · ${minutesLeft}m left`;
  textWrap.append(title, meta);

  const btn = document.createElement("button");
  btn.className = "btn btn-primary-custom px-4";
  btn.textContent = "▶ Resume";
  btn.onclick = () => resumeContinueCard(attempt);

  inner.append(textWrap, btn);
  card.appendChild(inner);
  box.replaceChildren(card);
}

function resumeContinueCard(attempt) {
  loadQuiz(attempt.subject, attempt.chapterName, encodeURIComponent(attempt.chapterName), false, null, null, true);
}

/**
 * Renders the Horizontal Global Confidence Chart
 */
// In dashboard.js
function renderGlobalConfidenceChart(values, stats) { // Added stats
  const ctx = document.getElementById("globalConfidenceChart");
  if (!ctx) return;

  if (globalConfidenceChartInstance) {
    globalConfidenceChartInstance.destroy();
  }

  globalConfidenceChartInstance = ChartHelper.renderConfidenceChart(ctx, values, stats);
}

/**
 * NEW: Analyzes global stats to identify "Silly Mistakes" (Concept Gaps).
 * Compares user misses against questions where Global Accuracy is > 65%.
 */
async function updateConceptGapStat(results) {
  const el = document.getElementById("stat-concept-gap");
  if (!el) return;
  el.textContent = "Analyzing...";

  try {
    const uniqueChapters = [...results.reduce((acc, r) => acc.add(r.chapterId), new Set())];
    const statsMap = {};
    
    // Fetch stats for all unique chapters in history in parallel using Cache
    const promises = uniqueChapters.map(async (id) => {
        const stats = await DataManager.fetchGlobalStats(id);
        if (stats) statsMap[id] = stats;
    });
    await Promise.all(promises);

    let sillyMistakes = 0;
    let totalQuestionsAttempted = 0;

    results.forEach(res => {
        const stats = statsMap[res.chapterId];
        if (!stats || !res.userAnswers) return;

        Object.entries(res.userAnswers).forEach(([index, ans]) => {
            totalQuestionsAttempted++;
            if (!ans.isCorrect) {
                const qIdx = parseInt(index);
                const commCorrect = (stats.correctCounts && stats.correctCounts[qIdx]) || 0;
                const commTotal = stats.totalAttempts || 0;
                const diffInfo = DifficultyHelper.calculate(commCorrect, commTotal);

                // Flag if user missed a question that is classified as Easy
                if (diffInfo.label === "Easy") sillyMistakes++;
            }
        });
    });

    const gapPercent = totalQuestionsAttempted ? ((sillyMistakes / totalQuestionsAttempted) * 100).toFixed(1) : 0;
    el.textContent = gapPercent + "%";
    
    // Dynamic color coding based on threshold
    const container = el.parentElement;
    if (gapPercent > 15) {
        container.classList.remove("border-info", "border-success");
        container.classList.add("border-danger");
    } else {
        container.classList.remove("border-info", "border-danger");
        container.classList.add("border-success");
    }

  } catch (error) {
    console.error("Concept gap calculation error:", error);
    el.textContent = "N/A";
  }
}

function renderPerformanceChart(data) {
  const ctx = document.getElementById("performanceChart");
  if (!ctx) return;

  if (performanceChartInstance) {
    performanceChartInstance.destroy();
  }

  performanceChartInstance = ChartHelper.renderPerformanceChart(ctx, data);
}

function toggleMainChart(viewType) {
    const accBtn = document.getElementById("btn-chart-accuracy");
    const confBtn = document.getElementById("btn-chart-confidence");
    const accContainer = document.getElementById("accuracy-chart-container");
    const confContainer = document.getElementById("confidence-chart-container");
    const title = document.getElementById("main-chart-title");

    if (viewType === 'accuracy') {
        accBtn.classList.add("active");
        confBtn.classList.remove("active");

        accContainer.style.display = "block";
        confContainer.style.display = "none";

        title.textContent = "📈 Accuracy Trend";
    } else {
        confBtn.classList.add("active");
        accBtn.classList.remove("active");

        confContainer.style.display = "block";
        accContainer.style.display = "none";

        title.textContent = "🎯 Overall Confidence Analysis";
    }
}
