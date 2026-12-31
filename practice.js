/* =========================================
   PRACTICE MODE LOGIC (practice.js)
   ========================================= */
let practiceSubmitted = false;
let practiceQuestionLimit = 0;
let practiceUserAnswers = {};
let practiceMarkedForReview = {};
let practiceCurrentIndex = 0;
let practiceQuizData = [];
let practiceSubject = "";
let practiceChapter = "";
const practiceDataCache = {};

/**
 * Starts the timer for Practice Mode
 */
function startPracticeTimer(limit) {
  if (currentQuizTimer) currentQuizTimer.stop();

  let timeLeft = Math.floor(limit * 1.5 * 60); // 1.5 minutes per question
  
  currentQuizTimer = new QuizTimer("timer-display",
    (remaining) => {
      const mobileTimer = document.getElementById("mobile-timer");
      if (mobileTimer) {
        const mins = Math.floor(remaining / 60);
        const secs = remaining % 60;
        mobileTimer.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
      }
    },
    () => {
        toastr.warning("Time's up! Finishing practice session...");
        submitPractice(true);
    }
  );
  currentQuizTimer.start(timeLeft);
}

/**
 * Entry point from Dashboard - Renders the Dropdown Selection UI
 */
function startPracticeSelection() {
  isPracticeMode = true;
  practiceSubmitted = false;
  hideAllSections();
  if (typeof setActiveNav === "function") setActiveNav("nav-link-practice");
  document.getElementById("test-selection-section").style.display = "block";
  renderBreadcrumbs([
      { label: 'Home', onclick: 'showHome()' },
      { label: 'Dashboard', onclick: 'showDashboard()' },
      { label: 'Practice' }
  ]);
  renderPracticeUI();
}

/**
 * Renders the consolidated Dropdown interface
 * UPDATED: Now uses allPracticeData from practiceMcqData.js
 */
/**
 * Renders the consolidated Dropdown interface
 */
async function renderPracticeUI() {
  if (typeof allPracticeData === "undefined") {
    await DataManager.fetchPracticeManifest();
  }
  const container = document.getElementById("test-content-container");
  const subjects = (typeof allPracticeData !== "undefined" && allPracticeData) ? Object.keys(allPracticeData) : [];

  container.innerHTML = `
        <div class="text-center mb-4">
            <h3 class="fw-bold section-title text-primary mb-1">Practice MCQ</h3>
            <p class="text-muted small mb-0">Configure your custom untimed/low-pressure practice drill below.</p>
        </div>

        <div class="row justify-content-center">
            <div class="col-md-8 col-lg-6">
                <div class="dash-surface-card">
                    <div class="mb-3">
                        <label class="form-label fw-bold text-muted small">1. Select Subject</label>
                        <select id="practice-subject-select" class="form-select form-select-lg" onchange="updatePracticeTopics()">
                            <option value="" selected disabled>Choose a Subject...</option>
                            ${subjects
                              .map(
                                (subject) =>
                                  `<option value="${subject}">${subject}</option>`
                              )
                              .join("")}
                        </select>
                    </div>

                    <div class="mb-3">
                        <div class="d-flex justify-content-between align-items-center mb-1">
                            <label class="form-label fw-bold text-muted small mb-0">2. Select Topic / Chapter</label>
                            <div>
                                <button type="button" class="btn btn-link btn-sm p-0 text-decoration-none me-2 select-quick-btn" onclick="selectAllPracticeTopics()">Select All</button>
                                <button type="button" class="btn btn-link btn-sm p-0 text-decoration-none text-muted select-quick-btn" onclick="clearPracticeTopics()">Clear</button>
                            </div>
                        </div>
                        <select id="practice-topic-select" class="form-select form-select-lg" multiple="multiple" disabled>
                            <option value="" disabled>Select Subject first...</option>
                        </select>
                    </div>

                    <div class="mb-4">
                        <label class="form-label fw-bold text-muted small">3. Number of Questions</label>
                        <select id="practice-limit-select" class="form-select form-select-lg">
                            <option value="10" selected>10 Questions</option>
                            <option value="20">20 Questions</option>
                            <option value="30">30 Questions</option>
                            <option value="40">40 Questions</option>
                            <option value="50">50 Questions</option>
                            <option value="75">75 Questions</option>
                            <option value="100">100 Questions</option>
                            <option value="all">All Questions</option>
                        </select>
                    </div>

                    <button class="btn btn-primary-custom w-100 py-3 fw-bold shadow-sm" onclick="handleGeneratePractice()">
                        <i class="bi bi-bullseye me-1"></i>Start Practice Session
                    </button>
                </div>
            </div>
        </div>
    `;

  // Initialize Select2 multiselect for Topic
  $("#practice-topic-select").select2({
    theme: "bootstrap-5",
    multiple: true,
    placeholder: "Select Subject first...",
    closeOnSelect: false,
    width: "100%"
  });
}

/**
 * Quick Selection Helpers for Practice Topic Setup
 */
function selectAllPracticeTopics() {
  const $topicSelect = $("#practice-topic-select");
  if ($topicSelect.prop("disabled")) return;
  const allValues = [];
  $topicSelect.find("option").each(function () {
    const val = $(this).val();
    if (val && val !== "all") {
      allValues.push(val);
    }
  });
  $topicSelect.val(allValues).trigger("change");
}

function clearPracticeTopics() {
  $("#practice-topic-select").val(null).trigger("change");
}

/**
 * Dynamically updates the Topic dropdown based on selected Subject
 */
function updatePracticeTopics() {
  const subjectSelect = document.getElementById("practice-subject-select");
  const $topicSelect = $("#practice-topic-select");
  const selectedSubject = subjectSelect ? subjectSelect.value : "";

  if (!selectedSubject) {
    if ($topicSelect.hasClass("select2-hidden-accessible")) {
      $topicSelect.select2("destroy");
    }
    $topicSelect.html('<option value="" disabled>Select Subject first...</option>');
    $topicSelect.prop("disabled", true);
    $topicSelect.select2({
      theme: "bootstrap-5",
      multiple: true,
      placeholder: "Select Subject first...",
      closeOnSelect: false,
      width: "100%"
    });
    return;
  }

  const chapters =
    typeof allPracticeData !== "undefined" && allPracticeData[selectedSubject]
      ? allPracticeData[selectedSubject]
      : {};
  const chapKeys = Object.keys(chapters);

  $topicSelect.prop("disabled", false);

  let optionsHtml = `<option value="all">All Topics (${selectedSubject})</option>`;
  chapKeys.forEach((chapId) => {
    const label = chapId.includes(":::") ? chapId.split(":::")[1] : chapId;
    optionsHtml += `<option value="${chapId}">${label}</option>`;
  });

  if ($topicSelect.hasClass("select2-hidden-accessible")) {
    $topicSelect.select2("destroy");
  }
  $topicSelect.html(optionsHtml);
  $topicSelect.select2({
    theme: "bootstrap-5",
    multiple: true,
    placeholder: "Select topic(s)...",
    closeOnSelect: false,
    width: "100%"
  });

  // Handle selecting "all" option inside the dropdown
  $topicSelect.off("select2:select.allHandler").on("select2:select.allHandler", function (e) {
    if (e.params && e.params.data && e.params.data.id === "all") {
      selectAllPracticeTopics();
    }
  });
}

/**
 * Validates selection and triggers the quiz
 */
function handleGeneratePractice() {
  const subjectSelect = document.getElementById("practice-subject-select");
  const subject = subjectSelect ? subjectSelect.value : "";

  const rawTopics = $("#practice-topic-select").val() || [];
  const selectedTopics = Array.isArray(rawTopics) ? rawTopics : (rawTopics ? [rawTopics] : []);

  const limitValue = document.getElementById("practice-limit-select").value;
  const limit = limitValue === "all" ? "all" : parseInt(limitValue);

  if (!subject || selectedTopics.length === 0) {
    toastr.error("Please select a Subject and at least one Topic.");
    return;
  }

  loadPracticeQuiz(subject, selectedTopics, limit);
}

/**
 * Fetches questions from Firebase and randomizes selection
 */
/* =========================================
   PRACTICE MODE LOGIC (Updated loadPracticeQuiz)
   ========================================= */
async function loadPracticeQuiz(subject, chapters, limit) {
  console.group("%c[PRACTICE DEBUG] loadPracticeQuiz", "color:#2563eb;font-weight:bold;");
  console.log("Input -> subject:", JSON.stringify(subject), "| chapters:", JSON.stringify(chapters), "| limit:", limit);

  practiceSubject = Array.isArray(subject) ? subject.join(", ") : subject;
  const includeAllTopics = chapters.includes("all");

  const displayChapters = chapters
    .filter((c) => c !== "all")
    .map((c) => (c.includes(":::") ? c.split(":::")[1] : c));

  practiceChapter =
    includeAllTopics || displayChapters.length === 0
      ? "All Topics"
      : displayChapters.length > 2
      ? `${displayChapters.slice(0, 2).join(", ")} +${displayChapters.length - 2} more`
      : displayChapters.join(", ");

  practiceQuestionLimit = limit;
  practiceSubmitted = false;
  practiceMarkedForReview = {}; 

  hideAllSections();
  document.getElementById("quiz-section").style.display = "block";

  renderBreadcrumbs([
      { label: 'Home', onclick: 'showHome()' },
      { label: 'Dashboard', onclick: 'showDashboard()' },
      { label: 'Practice', onclick: 'startPracticeSelection()' },
      { label: practiceSubject + ' - ' + practiceChapter }
  ]);

  document.getElementById("quiz-content").innerHTML = `
        <div class="text-center py-5">
            <div class="spinner-border text-info" role="status"></div>
            <p class="mt-2 text-muted">Optimizing your session...</p>
        </div>`;

  try {
    console.log("allPracticeData loaded?", typeof allPracticeData !== "undefined");

    const chapterKeys = includeAllTopics
      ? Object.keys(allPracticeData[practiceSubject] || {})
      : chapters.filter((c) => c !== "all");

    console.log("Resolved chapterKeys to fetch:", chapterKeys);

    if (chapterKeys.length === 0) {
      console.warn("No chapters found.");
      console.groupEnd();
      return toastr.error("No questions available for the selected topic(s).");
    }

    // Fetch all selected chapters in parallel for faster loading
    const promises = chapterKeys.map((chapId) => {
        const docId = chapId.includes(":::")
          ? chapId.split(":::")[0]
          : practiceSubject.replace(/\s+/g, "_") + "_" + chapId.replace(/\s+/g, "_");
        console.log("  -> Building docId for chapId", JSON.stringify(chapId), ":", JSON.stringify(docId));
        return DataManager.fetchPracticeQuestions(docId).then((qs) => {
            console.log(`  -> Result for docId "${docId}":`, qs ? qs.length : 0, "questions");
            return qs || [];
        });
    });

    // Wait for all fetches to complete, then flatten the array of arrays
    const results = await Promise.all(promises);
    const flatQuestions = results.flat();
    console.log("TOTAL questions fetched across all chapters (before dedupe):", flatQuestions.length);

    const seenQuestions = new Set();
    const allQuestions = flatQuestions.filter((q) => {
      if (!q || typeof q.text !== "string") return true;
      const optionSig = Array.isArray(q.options)
        ? q.options.map((opt) => String(opt).trim().toLowerCase()).join("||")
        : "";
      const key = q.text.trim().toLowerCase() + "|" + optionSig;
      if (seenQuestions.has(key)) return false;
      seenQuestions.add(key);
      return true;
    });
    console.log("TOTAL questions after dedupe:", allQuestions.length);

    if (allQuestions.length === 0) {
      console.warn("No questions found for any requested docId. Check the docIds logged above against your Firestore 'practice_mcqs' collection document IDs.");
      console.groupEnd();
      return toastr.error("No questions available.");
    }

    if (limit === "all") {
      practiceQuizData = allQuestions;
    } else {
      // Full Fisher-Yates shuffle on the entire question pool
      const randomized = [...allQuestions];
      for (let i = randomized.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [randomized[i], randomized[j]] = [randomized[j], randomized[i]];
      }

      const fetchLimit = Math.min(limit, randomized.length);

      // Second shuffle pass on the selected slice for extra randomness
      const selected = randomized.slice(0, fetchLimit);
      for (let i = selected.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [selected[i], selected[j]] = [selected[j], selected[i]];
      }
      practiceQuizData = selected;
    }
    practiceQuestionLimit = practiceQuizData.length;
    console.log("Final practiceQuizData (after shuffle/limit):", practiceQuizData.length, "questions");
    console.groupEnd();

    practiceCurrentIndex = 0;
    practiceUserAnswers = {};

    setupPracticeLayout();
    renderPracticeQuestion();
    renderPracticeNav();
    startPracticeTimer(practiceQuestionLimit);
  } catch (error) {
    console.error("[PRACTICE DEBUG] Fetch Error:", error);
    console.groupEnd();
    toastr.error("Failed to load questions.");
  }
}

function setupPracticeLayout() {
  document.body.classList.add("exam-focus-mode");
  const cleanPracticeTitle = (practiceChapter || "Practice").replace(/_/g, " ");
  const examTitleEl = document.getElementById("exam-header-title");
  if (examTitleEl) examTitleEl.textContent = cleanPracticeTitle;
  const examSubmitBtn = document.getElementById("exam-header-submit-btn");
  if (examSubmitBtn) {
    examSubmitBtn.classList.remove("d-none");
    examSubmitBtn.style.display = "";
    examSubmitBtn.textContent = "Finish";
    examSubmitBtn.onclick = () => submitPractice();
  }

  const quizBackBtn = document.getElementById("quiz-back-btn");
  if (quizBackBtn) quizBackBtn.textContent = "← Exit";
  const mobilePauseBtn = document.getElementById("mobile-pause-btn");
  if (mobilePauseBtn) mobilePauseBtn.classList.add("d-none");

  document.getElementById("quiz-content").innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2">
            <h4 class="fw-bold text-info m-0">${cleanPracticeTitle}</h4>
            <button id="practice-mark-review-btn" class="btn btn-mark-review" onclick="togglePracticeMarkForReview()" type="button" aria-pressed="false" title="Mark for review">
                <i class="bi bi-bookmark"></i>
                <span id="practice-mark-label">Mark for review</span>
            </button>
        </div>
        <div id="practice-result-summary" class="mb-4"></div>
        <div id="practice-question-container"></div>
        <div class="quiz-action-row d-flex justify-content-between align-items-center mt-4 gap-2">
            <button class="btn btn-secondary-custom px-4" onclick="navPractice(-1)">Previous</button>
            <div class="quiz-action-spacer"></div>
            <button class="btn btn-outline-secondary px-4" id="practice-clear-btn" onclick="clearPracticeSelection()">Clear</button>
            <button class="btn btn-primary-custom px-4" onclick="navPractice(1)">Next</button>
        </div>
        <div class="keyboard-hint small text-muted mt-2 text-center d-none d-md-block">
            <i class="bi bi-keyboard me-1"></i>1–4 / A–D answer · N/P navigate · M mark
        </div>
    `;

  const legendHtml = typeof paletteLegendHTML === "function" ? paletteLegendHTML() : "";
  document.getElementById("quiz-nav").innerHTML = `
        <div class="nav-header">Question Palette</div>
        <div class="timer-container shadow-sm border-info">
            <span class="timer-label">Time Remaining</span>
            <div id="timer-display" class="timer-value" role="timer" aria-label="Time remaining">00:00</div>
        </div>
        <div id="practice-nav-container" class="nav-grid"></div>
        ${legendHtml}
        <button id="practice-submit-btn" class="btn btn-success-custom w-100 mt-4 py-2 fw-bold" onclick="submitPractice()">Finish Practice</button>
    `;

  const mobileLegend = document.getElementById("mobile-palette-legend");
  if (mobileLegend) mobileLegend.innerHTML = legendHtml;
}

function updatePracticePaletteCounters() {
  let answered = 0;
  let marked = 0;
  practiceQuizData.forEach((_, i) => {
    const uAns = practiceUserAnswers[i];
    if (typeof isValidAnswer === "function" ? isValidAnswer(uAns) : (uAns && uAns.answer !== undefined && uAns.answer !== -1)) {
      answered++;
    }
    if (practiceMarkedForReview[i]) marked++;
  });
  const total = practiceQuizData.length || 0;
  const left = total - answered;
  document.querySelectorAll(".palette-counters").forEach((el) => {
    el.textContent = `${answered} answered · ${marked} marked · ${left} left`;
  });
  const progressFill = document.getElementById("exam-progress-fill");
  if (progressFill) {
    const pct = total > 0 ? Math.round((answered / total) * 100) : 0;
    progressFill.style.width = `${pct}%`;
  }
}

function renderPracticeQuestion() {
  const container = document.getElementById("practice-question-container");
  const q = practiceQuizData[practiceCurrentIndex];
  const cIdx = getCorrectIndex(q);

  const mobileQLabel = document.getElementById("mobile-q-label");
  if (mobileQLabel) {
    mobileQLabel.textContent = `Q${practiceCurrentIndex + 1} / ${practiceQuizData.length}`;
  }

  const markBtn = document.getElementById("practice-mark-review-btn");
  const markLabel = document.getElementById("practice-mark-label");
  if (markBtn) {
    const isMarked = !!practiceMarkedForReview[practiceCurrentIndex];
    markBtn.classList.toggle("marked", isMarked);
    markBtn.setAttribute("aria-pressed", isMarked ? "true" : "false");
    markBtn.title = isMarked ? "Unmark for review" : "Mark for review";
    const icon = markBtn.querySelector("i");
    if (icon) icon.className = isMarked ? "bi bi-bookmark-fill" : "bi bi-bookmark";
    if (markLabel) markLabel.textContent = isMarked ? "Marked for review" : "Mark for review";
    markBtn.style.display = practiceSubmitted ? "none" : "inline-flex";
  }

  const currentSurety = practiceUserAnswers[practiceCurrentIndex]?.surety;

  container.innerHTML = `<div class="question">
        <div class="mb-3 lead fw-bold">Q${practiceCurrentIndex + 1}. ${TextFormatter.formatQuestionText(q.text)}</div>
        <div id="practice-options"></div>
        
        <div class="mt-4 mb-2 animate-fade-in">
            <div class="surety-label">Confidence Level
                <i class="bi bi-question-circle-fill text-muted ms-1" title="Rate how sure you are. Used for your confidence analytics."></i>
            </div>
            <div class="surety-matrix" role="radiogroup" aria-label="Confidence Level">
                <div class="surety-opt ${currentSurety === 100 ? 'selected' : ''}" data-val="100" role="radio" tabindex="0" aria-checked="${currentSurety === 100}" aria-label="100% Sure"
                onkeydown="if(event.key==='Enter'||event.key===' '){this.click(); event.preventDefault();}"><span class="surety-pct">100%</span><span class="surety-word">Sure</span></div>
                <div class="surety-opt ${currentSurety === 75 ? 'selected' : ''}" data-val="75" role="radio" tabindex="0" aria-checked="${currentSurety === 75}" aria-label="75% Fairly sure"
                onkeydown="if(event.key==='Enter'||event.key===' '){this.click(); event.preventDefault();}"><span class="surety-pct">75%</span><span class="surety-word">Fairly sure</span></div>
                <div class="surety-opt ${currentSurety === 50 ? 'selected' : ''}" data-val="50" role="radio" tabindex="0" aria-checked="${currentSurety === 50}" aria-label="50% Unsure"
                onkeydown="if(event.key==='Enter'||event.key===' '){this.click(); event.preventDefault();}"><span class="surety-pct">50%</span><span class="surety-word">Unsure</span></div>
                <div class="surety-opt ${currentSurety === 0 ? 'selected' : ''}" data-val="0" role="radio" tabindex="0" aria-checked="${currentSurety === 0}" aria-label="0% Guess"
                onkeydown="if(event.key==='Enter'||event.key===' '){this.click(); event.preventDefault();}"><span class="surety-pct">0%</span><span class="surety-word">Guess</span></div>
            </div>
        </div>
    </div>`;

  const optionsDiv = container.querySelector("#practice-options");
  const answeredEntry = practiceUserAnswers[practiceCurrentIndex];
  const answeredIdx =
    answeredEntry && answeredEntry.answer !== undefined && answeredEntry.answer !== -1
      ? answeredEntry.answer
      : null;
  const isAnswered = answeredIdx !== null;

  const clearBtn = document.getElementById("practice-clear-btn");
  if (clearBtn) {
    clearBtn.disabled = practiceSubmitted || isAnswered;
  }

  q.options.forEach((opt, idx) => {
    const label = document.createElement("label");
    label.className = "option";
    const isSelected = isAnswered && answeredIdx === idx;
    if (isSelected) label.classList.add("selected");

    // Reveal answers on submit OR immediately after answering in Practice Mode
    if (practiceSubmitted || isAnswered) {
      if (idx === cIdx) label.classList.add("correct");
      if (isSelected && idx !== cIdx) label.classList.add("incorrect");
    }

    const keyLetter = String.fromCharCode(65 + idx);
    const formattedOpt =
      typeof TextFormatter !== "undefined" && TextFormatter.formatQuestionText
        ? TextFormatter.formatQuestionText(opt)
        : opt;
    label.innerHTML = `
      <input type="radio" class="visually-hidden" name="pQ" value="${idx}" ${isSelected ? "checked" : ""} ${practiceSubmitted || isAnswered ? "disabled" : ""}>
      <span class="option-keycap" aria-hidden="true">${keyLetter}</span>
      <span class="option-text">${formattedOpt}</span>
    `;

    if (!practiceSubmitted && !isAnswered) {
      label.querySelector("input").onchange = () => {
        if (!practiceUserAnswers[practiceCurrentIndex]) practiceUserAnswers[practiceCurrentIndex] = {};
        practiceUserAnswers[practiceCurrentIndex].answer = idx;
        practiceUserAnswers[practiceCurrentIndex].isCorrect = idx === cIdx;
        renderPracticeQuestion();
        updatePracticeNavHighlights();
      };
    }
    optionsDiv.appendChild(label);
  });

  const suretyOpts = container.querySelectorAll(".surety-opt");
  if (!practiceSubmitted) {
    suretyOpts.forEach(opt => {
        opt.onclick = function() {
            const val = parseInt(this.getAttribute("data-val"));
            if (!practiceUserAnswers[practiceCurrentIndex]) practiceUserAnswers[practiceCurrentIndex] = {};
            practiceUserAnswers[practiceCurrentIndex].surety = val;
            
            // Only toggle selected class and aria-checked
            suretyOpts.forEach(o => {
                o.classList.remove("selected");
                o.setAttribute("aria-checked", "false");
            });
            this.classList.add("selected");
            this.setAttribute("aria-checked", "true");
        };
    });
  }

  if ((practiceSubmitted || isAnswered) && q.explanation) {
    const exp = document.createElement("div");
    exp.className = "explanation-box shadow-sm mt-3 animate-fade-in";
    const safeExp = typeof sanitizeHTML === "function" ? sanitizeHTML(q.explanation) : q.explanation;
    exp.innerHTML = `<strong>Explanation:</strong> <br>${safeExp}`;
    container.appendChild(exp);
  }
}
function updatePracticeNavHighlights() {
  document
    .querySelectorAll("#practice-nav-container .nav-item, #mobile-nav-container .nav-item")
    .forEach((item) => {
      const i = parseInt(item.dataset.qindex, 10);
      item.className = "nav-item shadow-sm";
      if (i === practiceCurrentIndex) item.classList.add("active");

      const uAns = practiceUserAnswers[i];
      const isMarked = practiceMarkedForReview[i];

      if (practiceSubmitted) {
        const q = practiceQuizData[i];
        const cIdx = getCorrectIndex(q);
        
        if (!uAns || uAns.answer === undefined || uAns.answer === -1) {
          item.classList.add("unattempted");
        } else if (uAns.answer === cIdx) {
          item.classList.add("correct-nav");
        } else {
          item.classList.add("incorrect-nav");
        }
      } else {
        if (uAns && uAns.answer !== undefined && uAns.answer !== -1) {
          item.classList.add("attempted");
        }
        if (isMarked) item.classList.add("marked-nav");
      }
    });
  updatePracticePaletteCounters();
}


function navPractice(dir) {
  const next = practiceCurrentIndex + dir;
  if (next >= 0 && next < practiceQuizData.length) {
    practiceCurrentIndex = next;
    renderPracticeQuestion();
    updatePracticeNavHighlights();
  }
}

function clearPracticeSelection() {
  if (practiceSubmitted) return;
  delete practiceUserAnswers[practiceCurrentIndex];
  renderPracticeQuestion();
  updatePracticeNavHighlights();
}

function renderPracticeNavInto(containerId) {
  const nav = document.getElementById(containerId);
  if (!nav) return;
  nav.innerHTML = "";

  const fragment = document.createDocumentFragment();

  practiceQuizData.forEach((_, i) => {
    const item = document.createElement("div");
    item.className = "nav-item shadow-sm nav-item-animate";
    item.textContent = i + 1;
    item.dataset.qindex = i;
    item.style.setProperty("--animation-delay", `${i * 30}ms`);

    item.setAttribute("role", "button");
    item.setAttribute("tabindex", "0");
    item.setAttribute("aria-label", `Question ${i + 1}`);
    item.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            item.click();
        }
    };

    item.onclick = () => {
      practiceCurrentIndex = i;
      renderPracticeQuestion();
      updatePracticeNavHighlights();
      if (containerId === "mobile-nav-container") {
        const offcanvasEl = document.getElementById("paletteOffcanvas");
        const oc = offcanvasEl ? bootstrap.Offcanvas.getInstance(offcanvasEl) : null;
        if (oc) oc.hide();
      }
    };
    fragment.appendChild(item);
  });

  nav.appendChild(fragment);
}

function renderPracticeNav() {
  renderPracticeNavInto("practice-nav-container");
  renderPracticeNavInto("mobile-nav-container");
  updatePracticeNavHighlights();
}

function submitPractice(forceSubmit = false) {
  if (!forceSubmit) {
    let answered = 0;
    let marked = 0;
    practiceQuizData.forEach((_, i) => {
      const uAns = practiceUserAnswers[i];
      if (uAns && uAns.answer !== undefined && uAns.answer !== -1) answered++;
      if (practiceMarkedForReview[i]) marked++;
    });
    const skipped = practiceQuizData.length - answered;
    const ansEl = document.getElementById("practice-summary-answered");
    const skipEl = document.getElementById("practice-summary-skipped");
    const markEl = document.getElementById("practice-summary-marked");
    if (ansEl) ansEl.textContent = answered;
    if (skipEl) skipEl.textContent = skipped;
    if (markEl) markEl.textContent = marked;

    const modalEl = document.getElementById("practiceSubmitModal");
    if (modalEl) {
      bootstrap.Modal.getOrCreateInstance(modalEl).show();
      return;
    }
  }

  const modalEl = document.getElementById("practiceSubmitModal");
  const modalInst = modalEl ? bootstrap.Modal.getInstance(modalEl) : null;
  if (modalInst) modalInst.hide();
  
  if (currentQuizTimer) currentQuizTimer.stop();
  practiceSubmitted = true;
  const quizBackBtn = document.getElementById("quiz-back-btn");
  if (quizBackBtn) quizBackBtn.textContent = "← Back to Dashboard";

  let score = 0;
  let correct = 0,
    incorrect = 0,
    unattempted = 0;

  practiceQuizData.forEach((q, i) => {
    const uAns = practiceUserAnswers[i];
    const cIdx = getCorrectIndex(q);

    if (uAns && uAns.answer !== undefined && uAns.answer !== -1) {
      const isCorrect = uAns.answer === cIdx;
      practiceUserAnswers[i].isCorrect = isCorrect;
      if (isCorrect) {
        score += 2;
        correct++;
      } else {
        score -= 0; // No negative marking in practice mode
        incorrect++;
      }
    } else {
      unattempted++;
    }
  });

  const totalQuestions = practiceQuizData.length;
  const totalPossibleMarks = totalQuestions * 2;
  const accuracy = ((correct / (correct + incorrect)) * 100 || 0).toFixed(1);

  const negativeLoss = incorrect * 0; // No negative marking in practice mode
  const positiveGain = correct * 2;
  const negativeDrain = positiveGain
    ? ((negativeLoss / positiveGain) * 100).toFixed(1)
    : 0;

  // Save Result to Firestore
  if (currentUser) {
      const resultData = {
          userId: currentUser.uid,
          timestamp: firebase.firestore.FieldValue.serverTimestamp(),
          subject: practiceSubject,
          chapterName: practiceChapter, // Store 'All Topics' or specific chapter name
          chapterId: "practice_session", // Generic ID for practice
          scorePercent: parseFloat(accuracy),
          totalMarks: totalPossibleMarks,
          userAnswers: practiceUserAnswers,
          correctCount: correct,
          incorrectCount: incorrect,
          unattemptedCount: unattempted
      };

      getDb().collection("practiceResult").add(resultData)
        .then(async (docRef) => {
            toastr.success("Practice result saved!");

            // Update local state for immediate Dashboard reflection
            if (typeof practiceHistory !== 'undefined') {
                // Use current date for local state, as serverTimestamp() is a sentinel
                practiceHistory.unshift({ id: docRef.id, ...resultData, timestamp: new Date() });
            }

            // Invalidate cache so next reload fetches fresh data
            await DataManager.invalidateCache(`user_practice_history_${currentUser.uid}`);
        })
        .catch((error) => {
            console.error("Error saving practice result:", error);
            toastr.error("Failed to save result.");
        });
  }

  // Auto-bookmark every wrongly answered question for later revision
  if (currentUser && incorrect > 0 && typeof autoBookmarkWrongQuestions === "function") {
    const wrongQuestions = practiceQuizData.filter((q, i) => {
      const uAns = practiceUserAnswers[i];
      return (
        uAns && uAns.answer !== undefined && uAns.answer !== -1 &&
        uAns.answer !== getCorrectIndex(q)
      );
    });
    autoBookmarkWrongQuestions(wrongQuestions, {
      chapterId: "practice_session",
      chapterName: practiceChapter,
      subject: practiceSubject,
      matchAnyChapter: true,
    });
  }

  const clampedAcc = Math.max(0, Math.min(100, parseFloat(accuracy) || 0));
  document.getElementById("practice-result-summary").innerHTML = `
        <div class="result-summary-card text-center animate-fade-in mb-4">
            <div class="small text-uppercase fw-bold text-primary mb-2">
              <i class="bi bi-bullseye text-info me-1"></i>Practice Complete
            </div>
            <div class="result-score-ring" style="--pct: ${clampedAcc}%;">
              <div class="result-score-ring-inner">
                <span class="fs-4 fw-bold text-primary">${clampedAcc}%</span>
                <small class="text-muted" style="font-size: 0.72rem;">${score.toFixed(0)} / ${totalPossibleMarks}</small>
              </div>
            </div>
            <div class="row g-2 mb-3 mt-1">
                <div class="col-4">
                    <div class="p-2 bg-light rounded-3 border">
                        <small class="text-muted d-block">Correct</small>
                        <strong class="fs-5 text-success">${correct}</strong>
                    </div>
                </div>
                <div class="col-4">
                    <div class="p-2 bg-light rounded-3 border">
                        <small class="text-muted d-block">Incorrect</small>
                        <strong class="fs-5 text-danger">${incorrect}</strong>
                    </div>
                </div>
                <div class="col-4">
                    <div class="p-2 bg-light rounded-3 border">
                        <small class="text-muted d-block">Skipped</small>
                        <strong class="fs-5 text-secondary">${unattempted}</strong>
                    </div>
                </div>
            </div>
            <div class="d-flex justify-content-center flex-wrap gap-2">
              <span class="result-insight-chip"><i class="bi bi-check2-circle text-success"></i>Accuracy: ${accuracy}%</span>
              <span class="result-insight-chip"><i class="bi bi-shield-check text-primary"></i>No negative marking</span>
            </div>
        </div>
    `;

  document.getElementById("practice-submit-btn").style.display = "none";
  document.getElementById("practice-clear-btn").disabled = true;

  renderPracticeQuestion();
  updatePracticeNavHighlights();
}

/**
 * Toggles the Mark for Review state for the current practice question
 */
function togglePracticeMarkForReview() {
  if (practiceSubmitted) return;
  if (practiceMarkedForReview[practiceCurrentIndex]) {
    delete practiceMarkedForReview[practiceCurrentIndex];
  } else {
    practiceMarkedForReview[practiceCurrentIndex] = true;
  }

  renderPracticeQuestion();
  updatePracticeNavHighlights();
}

document.addEventListener("keydown", (e) => {
  if (!isPracticeMode || practiceSubmitted) return;
  const quizSection = document.getElementById("quiz-section");
  if (!quizSection || quizSection.style.display === "none") return;
  if (document.querySelector(".modal.show, .offcanvas.show")) return;
  const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const key = e.key.toLowerCase();
  if (key === "n" || e.key === "ArrowRight") {
    e.preventDefault();
    navPractice(1);
  } else if (key === "p" || e.key === "ArrowLeft") {
    e.preventDefault();
    navPractice(-1);
  } else if (key === "m") {
    e.preventDefault();
    togglePracticeMarkForReview();
  } else if (["1", "2", "3", "4", "a", "b", "c", "d"].includes(key)) {
    const map = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
    const idx = map[key];
    const inputs = document.querySelectorAll('#practice-options input[name="pQ"]');
    if (inputs[idx] && !inputs[idx].disabled) {
      e.preventDefault();
      inputs[idx].click();
    }
  }
});