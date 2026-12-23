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
    const chartData = currentDashboardMode === 'quiz' ? userHistory : practiceHistory;
    if (!chartData || chartData.length === 0) return;

    // Refresh Performance Chart
    if (performanceChartInstance) {
        renderPerformanceChart(chartData);
    }

    // Refresh Global Confidence Chart
    if (globalConfidenceChartInstance) {
         const { confValues, confStats } = calculateConfidenceStats(chartData);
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
function renderContinueBanner() {
  const banner = document.getElementById("dashboard-continue-banner");
  if (!banner) return;

  const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
  const now = Date.now();
  let latest = null;

  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith("quiz_progress_")) continue;
    try {
      const data = JSON.parse(localStorage.getItem(key) || "null");
      if (!data || !data.subject || !data.chapterName) continue;
      if (!data.timestamp || now - data.timestamp > TWENTY_FOUR_HOURS) continue;
      if (!latest || data.timestamp > latest.timestamp) {
        latest = { key, ...data };
      }
    } catch (e) {
      // ignore malformed localStorage entries
    }
  }

  if (!latest) {
    banner.classList.add("d-none");
    banner.innerHTML = "";
    return;
  }

  const answeredCount = latest.userAnswers
    ? Object.values(latest.userAnswers).filter(
        (a) => a && typeof a.answer === "number" && a.answer >= 0
      ).length
    : 0;
  const minsLeft = Math.max(1, Math.ceil((latest.remainingTime || 0) / 60));
  const chapterIdFull = latest.key.replace("quiz_progress_", "");
  const subjectPrefix = latest.subject.replace(/\s+/g, "_") + "_";
  const originalChapId = chapterIdFull.startsWith(subjectPrefix)
    ? chapterIdFull.slice(subjectPrefix.length)
    : chapterIdFull;

  banner.classList.remove("d-none");
  banner.innerHTML = `
    <div class="d-flex align-items-center gap-3">
      <div class="dash-action-icon icon-practice">
        <i class="bi bi-play-circle-fill"></i>
      </div>
      <div>
        <div class="small fw-bold text-uppercase text-primary">Continue Where You Left Off</div>
        <div class="fw-bold">${latest.subject} — ${latest.chapterName}</div>
        <div class="small text-muted">${answeredCount} answered · ${minsLeft} min left</div>
      </div>
    </div>
    <button type="button" class="btn btn-primary-custom px-4" id="dash-resume-btn">
      <i class="bi bi-play-fill me-1"></i>Resume Test
    </button>
  `;

  const resumeBtn = document.getElementById("dash-resume-btn");
  if (resumeBtn) {
    resumeBtn.onclick = () => {
      if (typeof loadQuiz === "function") {
        loadQuiz(
          latest.subject,
          originalChapId,
          encodeURIComponent(latest.chapterName)
        );
      }
    };
  }
}

function computeStudyStreak(combinedHistory) {
  if (!combinedHistory || combinedHistory.length === 0) return 0;
  const dayKeys = new Set();
  combinedHistory.forEach((item) => {
    const ts = item.timestamp?.seconds
      ? item.timestamp.seconds * 1000
      : item.timestamp
        ? new Date(item.timestamp).getTime()
        : 0;
    if (!ts || Number.isNaN(ts)) return;
    const d = new Date(ts);
    dayKeys.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
  });
  if (dayKeys.size === 0) return 0;

  let streak = 0;
  const cursor = new Date();
  const todayKey = `${cursor.getFullYear()}-${cursor.getMonth()}-${cursor.getDate()}`;
  if (!dayKeys.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (true) {
    const key = `${cursor.getFullYear()}-${cursor.getMonth()}-${cursor.getDate()}`;
    if (!dayKeys.has(key)) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function renderStreakAndRecommendation(combinedHistory) {
  const streakBadge = document.getElementById("dash-streak-badge");
  const streakText = document.getElementById("dash-streak-text");
  const streak = computeStudyStreak(combinedHistory);
  if (streakBadge && streakText) {
    if (streak > 0) {
      streakText.textContent = `${streak}-day streak`;
      streakBadge.classList.remove("d-none");
    } else {
      streakBadge.classList.add("d-none");
    }
  }

  const recBanner = document.getElementById("dashboard-recommend-banner");
  if (!recBanner) return;

  if (!userHistory || userHistory.length === 0) {
    recBanner.classList.add("d-none");
    return;
  }

  // Find weakest subject by average score
  const subjMap = {};
  userHistory.forEach((h) => {
    if (!h.subject) return;
    if (!subjMap[h.subject]) subjMap[h.subject] = { sum: 0, count: 0 };
    subjMap[h.subject].sum += h.scorePercent || 0;
    subjMap[h.subject].count++;
  });

  let weakestSubj = null;
  let weakestAvg = Infinity;
  Object.entries(subjMap).forEach(([subj, data]) => {
    const avg = data.sum / data.count;
    if (avg < weakestAvg) {
      weakestAvg = avg;
      weakestSubj = subj;
    }
  });

  if (!weakestSubj) {
    recBanner.classList.add("d-none");
    return;
  }

  recBanner.classList.remove("d-none");
  recBanner.innerHTML = `
    <div class="d-flex align-items-center gap-2">
      <i class="bi bi-lightbulb-fill text-warning fs-5"></i>
      <div>
        <span class="fw-bold">Recommended Focus:</span>
        <span class="text-muted">Your lowest average is in <strong>${weakestSubj}</strong> (${weakestAvg.toFixed(1)}%).</span>
      </div>
    </div>
    <button type="button" class="btn btn-sm btn-outline-primary fw-semibold" id="dash-rec-btn">
      Practice ${weakestSubj} <i class="bi bi-arrow-right ms-1"></i>
    </button>
  `;
  const recBtn = document.getElementById("dash-rec-btn");
  if (recBtn) {
    recBtn.onclick = () => {
      if (typeof showTestSelection === "function") {
        showTestSelection();
        setTimeout(() => {
          if (typeof renderChapters === "function" && typeof allQuizData !== "undefined" && allQuizData && allQuizData[weakestSubj]) {
            renderChapters(weakestSubj);
          }
        }, 250);
      }
    };
  }
}

function exportPerformanceCSV() {
  const rows = [
    ["Date", "Type", "Subject", "Chapter", "Score %", "Correct", "Incorrect", "Unattempted"],
  ];
  const all = [
    ...(userHistory || []).map((r) => ({ ...r, _type: "Test" })),
    ...(practiceHistory || []).map((r) => ({ ...r, _type: "Practice" })),
  ];

  if (all.length === 0) {
    toastr.info("No test or practice history to export yet.");
    return;
  }

  all.forEach((r) => {
    const ts = r.timestamp?.seconds
      ? new Date(r.timestamp.seconds * 1000).toISOString().slice(0, 10)
      : r.timestamp
        ? new Date(r.timestamp).toISOString().slice(0, 10)
        : "";
    let c = r.correctCount ?? 0;
    let inc = r.incorrectCount ?? 0;
    let un = r.unattemptedCount ?? 0;
    if (r.userAnswers && c === 0 && inc === 0) {
      Object.values(r.userAnswers).forEach((a) => {
        if (a && typeof a.answer === "number" && a.answer >= 0) {
          if (a.isCorrect) c++;
          else inc++;
        }
      });
      const totalQ = r.totalMarks ? r.totalMarks / 2 : c + inc;
      un = Math.max(0, totalQ - (c + inc));
    }
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    rows.push([
      esc(ts),
      esc(r._type),
      esc(r.subject),
      esc(r.chapterName),
      esc(r.scorePercent ?? 0),
      c,
      inc,
      un,
    ]);
  });

  const csv = rows.map((r) => r.join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `upsc_mcq_history_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function renderDashboardUI() {
  renderContinueBanner();
  const combinedHistory = [...userHistory, ...practiceHistory];
  renderStreakAndRecommendation(combinedHistory);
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
  renderRecentAttempts();
}

function renderRecentAttempts() {
  const card = document.getElementById("dashboard-recent-attempts");
  const tbody = document.getElementById("recent-attempts-body");
  if (!card || !tbody) return;

  if (!userHistory || userHistory.length === 0) {
    card.classList.add("d-none");
    return;
  }

  const sorted = [...userHistory].sort((a, b) => {
    const tA = a.timestamp?.toDate ? a.timestamp.toDate().getTime() : new Date(a.timestamp || 0).getTime();
    const tB = b.timestamp?.toDate ? b.timestamp.toDate().getTime() : new Date(b.timestamp || 0).getTime();
    return tB - tA;
  });

  const recent = sorted.slice(0, 5);
  tbody.innerHTML = "";

  recent.forEach((res) => {
    const tr = document.createElement("tr");
    const pct = Number(res.scorePercent || 0);
    const badgeClass = pct >= 70 ? "bg-success" : pct >= 40 ? "bg-warning text-dark" : "bg-danger";
    const dt = res.timestamp?.toDate ? res.timestamp.toDate() : new Date(res.timestamp || 0);
    const dateStr = isNaN(dt.getTime()) ? "—" : dt.toLocaleDateString();

    tr.innerHTML = `
      <td class="fw-semibold"></td>
      <td><span class="text-muted small"></span></td>
      <td><span class="badge ${badgeClass}">${pct}%</span></td>
      <td><small class="text-muted">${dateStr}</small></td>
      <td class="text-end">
        <button type="button" class="btn btn-outline-primary btn-sm">
          <i class="bi bi-eye me-1"></i>Review
        </button>
      </td>
    `;
    tr.children[0].textContent = res.chapterName || "Test";
    tr.children[1].querySelector("span").textContent = res.subject || "—";
    tr.querySelector("button").addEventListener("click", () => {
      if (typeof reviewTest === "function") reviewTest(res, "dashboard");
    });
    tbody.appendChild(tr);
  });

  card.classList.remove("d-none");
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
    if (gapPercent > 15) {
        el.classList.remove("text-info", "text-success");
        el.classList.add("text-danger");
    } else {
        el.classList.remove("text-info", "text-danger");
        el.classList.add("text-success");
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

/* =========================================
   4. AI MENTOR LOGIC
   ========================================= */

function buildLocalDiagnosticMarkdown({
  totalTests,
  avgScore,
  precision,
  drain,
  gap,
  weakestSubject,
}) {
  const drainNum = parseFloat(drain) || 0;
  const precNum = parseFloat(precision) || 0;
  const riskAdvice =
    drainNum > 15
      ? `**High Negative Drain (${drain}):** Your wrong answers are erasing too many gained marks. Skip 50/50 guesses unless you can eliminate at least two options.`
      : `**Controlled Negative Drain (${drain}):** Your risk-taking is well calibrated. Focus on converting unattempted borderline questions.`;
  const precisionAdvice =
    precNum < 65
      ? `**Precision (${precision}) needs tightening:** Prioritize core concept revision before attempting full-length mocks.`
      : `**Solid Precision (${precision}):** Maintain accuracy while gradually increasing attempt count.`;

  return `#### Clinical Performance Summary
- **Tests Analyzed:** ${totalTests} · **Avg Score:** ${avgScore} · **Precision:** ${precision}
- **Negative Drain:** ${drain} · **Concept Gap:** ${gap}
- **Priority Subject:** **${weakestSubject}**

#### Diagnostic Insights
- ${riskAdvice}
- ${precisionAdvice}

#### 48-Hour Tactical Roadmap
1. **Mistake Bank Drill:** Open **My Bookmarks** and re-attempt all auto-flagged wrong questions from **${weakestSubject.split(" (")[0]}**.
2. **Concept Gap Audit:** Review your missed *Easy* questions first—these are the fastest marks to recover.
3. **Targeted Retake:** Take one timed chapter test in **${weakestSubject.split(" (")[0]}** aiming for <12% Negative Drain.`;
}

async function callOpenSourceMentorAI(prompt, config) {
  // 1. Groq (Open-source Llama 3.3 70B — fast, free tier)
  if (config.groqKey && config.groqKey !== "YOUR_GROQ_API_KEY_HERE") {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.groqKey}`,
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.5,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      const text = json.choices?.[0]?.message?.content;
      if (text) return { text, provider: "Llama 3.3 · Groq" };
    }
  }

  // 2. OpenRouter (:free open-source model)
  if (config.openrouterKey && config.openrouterKey !== "YOUR_OPENROUTER_API_KEY_HERE") {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.openrouterKey}`,
        "HTTP-Referer": window.location.origin,
        "X-Title": "UPSC MCQ Practice Portal",
      },
      body: JSON.stringify({
        model: "meta-llama/llama-3.3-70b-instruct:free",
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (res.ok) {
      const json = await res.json();
      const text = json.choices?.[0]?.message?.content;
      if (text) return { text, provider: "Llama 3.3 · OpenRouter" };
    }
  }

  // 3. Existing Gemini fallback if configured
  if (config.geminiKey && config.geminiKey !== "YOUR_GEMINI_API_KEY_HERE") {
    const GEMINI_MODEL = "gemini-flash-latest";
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${config.geminiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      }
    );
    if (res.ok) {
      const json = await res.json();
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return { text, provider: "Gemini" };
    }
  }

  return null;
}

async function generateAIReview() {
  const aiConfig =
    typeof DataManager.fetchAIConfig === "function"
      ? await DataManager.fetchAIConfig()
      : { geminiKey: await DataManager.fetchGeminiKey() };

  const btn = document.getElementById("btn-generate-ai");
  const spinner = document.getElementById("ai-loading-spinner");
  const btnText = document.getElementById("ai-btn-text");
  const contentDiv = document.getElementById("ai-review-content");
  const badgeEl = document.getElementById("ai-provider-badge");

  // UI Loading State
  btn.disabled = true;
  spinner.classList.remove("d-none");
  btnText.textContent = "Analyzing...";
  contentDiv.innerHTML = `<div class="text-center text-muted"><p>Thinking...</p></div>`;

  // Serve a fresh cached review if available (< 1 hour old)
  try {
    const cached = JSON.parse(
      localStorage.getItem(`ai_review_${currentUser.uid}`) || "null"
    );
    if (
      cached &&
      cached.html &&
      Date.now() - cached.timestamp < 60 * 60 * 1000
    ) {
      contentDiv.innerHTML = `<div class="animate-fade-in markdown-content">${cached.html}</div>`;
      if (badgeEl && cached.provider) badgeEl.textContent = cached.provider;
      const metaEl = document.getElementById("ai-review-meta");
      if (metaEl)
        metaEl.textContent = `Last review: ${new Date(cached.timestamp).toLocaleString()}`;
      btn.disabled = false;
      spinner.classList.add("d-none");
      btnText.innerHTML = '<i class="bi bi-lightning-charge-fill me-1"></i>Analyze My Performance';
      return;
    }
  } catch (e) {
    // ignore cache read errors
  }

  try {
    // Recalculate essentials from userHistory for cleaner data
    if (!userHistory || userHistory.length === 0) {
      throw new Error("No test history available to analyze.");
    }

    // --- 1. Calculate Metrics from Fresh Data ---
    const totalTests = userHistory.length;

    // Aggregators
    let totalScoreSum = 0;
    let totalCorrect = 0;
    let totalIncorrect = 0;
    let totalAttempted = 0;

    // Subject Aggregation
    const subjectStats = {};
    const allTestsDetailedArray = [];

    // --- Single Pass Data Construction & Aggregation ---
    for (let i = 0; i < userHistory.length; i++) {
      const r = userHistory[i];
      totalScoreSum += r.scorePercent;

      // Subject stats
      if (!subjectStats[r.subject]) {
        subjectStats[r.subject] = { totalScore: 0, count: 0 };
      }
      subjectStats[r.subject].totalScore += r.scorePercent;
      subjectStats[r.subject].count++;

      let correct = 0,
        incorrect = 0,
        unattempted = 0;

      // Answer stats
      if (r.userAnswers) {
        for (const key in r.userAnswers) {
          const ans = r.userAnswers[key];
          totalAttempted++;
          if (ans.isCorrect) {
            totalCorrect++;
            correct++;
          } else {
            totalIncorrect++;
            incorrect++;
          }
        }
      }

      // Estimate total questions
      const totalQs = r.totalMarks ? r.totalMarks / 2 : correct + incorrect;
      unattempted = Math.max(0, totalQs - (correct + incorrect));

      // Format date
      const dateStr = r.timestamp ? new Date(r.timestamp.seconds * 1000).toLocaleDateString() : "Unknown Date";

      allTestsDetailedArray.push(`
      - ${dateStr}: ${r.chapterName} (${r.subject})
        Score: ${r.scorePercent}% | Breakdown: ${correct} Correct, ${incorrect} Incorrect, ${unattempted} Unattempted.
      `);
    }

    const allTestsDetailed = allTestsDetailedArray.join("\n");

    // Derived Metrics
    const avgScore = totalTests ? (totalScoreSum / totalTests).toFixed(1) + "%" : "0%";
    const precision = totalAttempted ? ((totalCorrect / totalAttempted) * 100).toFixed(1) + "%" : "0%";

    const negativeLoss = totalIncorrect * 0.66;
    const positiveGain = totalCorrect * 2;
    const drainVal = positiveGain ? ((negativeLoss / positiveGain) * 100).toFixed(1) : 0;
    const drain = drainVal + "%";

    // Concept Gap (must rely on DOM or previous async calc as it requires external chapter stats)
    const gapEl = document.getElementById("stat-concept-gap");
    const gap = gapEl ? gapEl.textContent : "Pending Analysis";

    // Identify Weakest Subject
    let weakestSubject = "N/A";
    let weakestScore = 100;
    Object.entries(subjectStats).forEach(([subj, data]) => {
      const avg = data.totalScore / data.count;
      if (avg < weakestScore) {
        weakestScore = avg;
        weakestSubject = `${subj} (${avg.toFixed(1)}%)`;
      }
    });

    // Construct Prompt
    const prompt = `
      Act as the **Lead Academic Strategist** for a premier UPSC Civil Services coaching institute. Your objective is to conduct a **Clinical Performance Audit** for a student using the psychometric and academic datasets provided below. 

      ### **1. STUDENT PERFORMANCE DATASET**
      **Core Metrics:**
      - **Stamina (Total Tests):** ${totalTests} (Reliability of data sample)
      - **Baseline Competency (Avg Score):** ${avgScore}
      - **Efficiency Index (Precision/Accuracy):** ${precision}
      - **Risk Impact (Negative Drain):** ${drain}
      - **Foundational Integrity (Concept Gap):** ${gap} (Critical: Easy questions missed)
      - **High-Priority Weakness:** ${weakestSubject}

      **Raw Longitudinal History:**
      ${allTestsDetailed}

      ---

      ### **2. ANALYTICAL REQUIREMENTS & INSTRUCTIONS**
      Perform your analysis using a **data-first diagnostic approach**. Your review MUST include:

      #### **A. Root Cause Analysis (RCA): Weakest Subject**
      Don't just suggest reading more. Diagnose if the failure in **${weakestSubject}** is due to *Conceptual Fog* (fundamental misunderstanding) or *Application Failure* (unable to eliminate options). Provide a 3-step hierarchical fix (Foundational → Applied → Simulated).

      #### **B. Behavioral Response Mapping**
      Scan the **Longitudinal History** for psychological trends:
      - **Fatigue Decay:** Do scores drop in later tests or during specific streaks?
      - **The Guesswork Trap:** Compare 'Precision' vs 'Negative Drain'. Is the student's "Calculated Risk" actually hurting their net gain?
      - **Volatity vs. Plateau:** Is the student consistently average, or experiencing wild swings in performance?

      #### **C. The 48-Hour Tactical Roadmap**
      Provide exactly **3 SMART (Specific, Measurable, Achievable, Relevant, Time-bound) Tasks** for the very next study session. These must be hyper-specific (e.g., "Review 50 previous 'Easy' misses" rather than "Study more").

      ### **3. STYLE & TONE CONSTRAINTS**
      - **Tone:** authoritative, clinical, data-driven, yet high-conviction and encouraging.
      - **Formatting:** Use **Bold** for critical insights and code blocks or bullet points for specific techniques.
      - **Goal:** Move the student from "Hard Work" to "Precision Work."
    `;

    let aiResult = null;
    try {
      aiResult = await callOpenSourceMentorAI(prompt, aiConfig);
    } catch (apiErr) {
      console.warn("External AI provider failed, using local diagnostic:", apiErr);
    }

    const aiText = aiResult
      ? aiResult.text
      : buildLocalDiagnosticMarkdown({
          totalTests,
          avgScore,
          precision,
          drain,
          gap,
          weakestSubject,
        });
    const providerLabel = aiResult ? aiResult.provider : "Smart Diagnostic";
    if (badgeEl) badgeEl.textContent = providerLabel;

    // Render Response using marked.js for full Markdown support
    // @ts-ignore
    const formattedText = sanitizeHTML(marked.parse(aiText));

    contentDiv.innerHTML = `<div class="animate-fade-in markdown-content">${formattedText}</div>`;

    // Record the timestamp and cache the result (P1-20)
    const nowTs = Date.now();
    const metaEl = document.getElementById("ai-review-meta");
    if (metaEl)
      metaEl.textContent = `Last review: ${new Date(nowTs).toLocaleString()}`;
    try {
      localStorage.setItem(
        `ai_review_${currentUser.uid}`,
        JSON.stringify({
          html: formattedText,
          provider: providerLabel,
          timestamp: nowTs,
        })
      );
    } catch (e) {
      // ignore cache write errors
    }
  } catch (error) {
    console.error("AI Error:", error);
    toastr.error("AI Analysis Failed: " + error.message);
    contentDiv.innerHTML = `<div class="alert alert-warning border-0 mb-0"><strong>Couldn't generate review.</strong><br>${error.message}</div>`;
    const metaEl = document.getElementById("ai-review-meta");
    if (metaEl) metaEl.textContent = "";
  } finally {
    btn.disabled = false;
    spinner.classList.add("d-none");
    btnText.innerHTML = '<i class="bi bi-lightning-charge-fill me-1"></i>Analyze My Performance';
  }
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
