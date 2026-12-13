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

  let timeLeft = Math.floor(limit * 1.5 * 60); // 2.5 minutes per question
  
  currentQuizTimer = new QuizTimer("timer-display",
    null, // No per-tick action needed for practice mode persistence yet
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
        <button class="btn btn-primary-custom px-4 shadow mb-4" onclick="showDashboard()">← Back to Dashboard</button>
        <div class="text-center mb-5">
            <h2 class="fw-bold section-title text-primary">Practice MCQ</h2>
            <div class="title-underline mx-auto" style="background: var(--secondary-color)"></div>
            <p class="text-muted mt-3">Configure your custom practice session below.</p>
        </div>

        <div class="row justify-content-center">
            <div class="col-md-8 col-lg-6">
                <div class="card border-0 shadow-sm rounded-4 p-4">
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

                    <button class="btn btn-secondary-custom w-100 py-3 fw-bold fs-5 shadow-sm" onclick="handleGeneratePractice()">
                         Generate Practice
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
  document.getElementById("quiz-content").innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-4">
            <h4 class="fw-bold text-info m-0">${practiceChapter}</h4>
            <button id="practice-mark-review-btn" class="btn btn-sm shadow-sm" onclick="togglePracticeMarkForReview()" title="Mark for Review" style="width:38px;height:38px;padding:0;font-size:1.15rem;color:#b45309;border:1.5px solid #b45309;background:transparent;display:inline-flex;align-items:center;justify-content:center;clip-path:polygon(50% 0%,61% 35%,98% 35%,68% 57%,79% 91%,50% 70%,21% 91%,32% 57%,2% 35%,39% 35%);border-radius:0;">
                <i class="bi bi-star"></i>
            </button>
        </div>
        <div id="practice-result-summary" class="mb-4"></div>
        <div id="practice-question-container"></div>
        <div class="d-flex justify-content-between mt-4">
            <button class="btn btn-secondary-custom px-4" onclick="navPractice(-1)">Previous</button>
            <button class="btn btn-outline-secondary px-4" id="practice-clear-btn" onclick="clearPracticeSelection()">Clear</button>
            <button class="btn btn-secondary-custom px-4" onclick="navPractice(1)">Next</button>
        </div>
    `;

  document.getElementById("quiz-nav").innerHTML = `
        <div class="nav-header">Question Palette</div>
        <div class="timer-container shadow-sm border-info">
            <span class="timer-label">Time Remaining</span>
            <div id="timer-display" class="timer-value">00:00</div>
        </div>
        <div id="practice-nav-container" class="nav-grid"></div>
        <button id="practice-submit-btn" class="btn btn-secondary-custom w-100 mt-4 rounded-pill py-2 fw-bold text-white" onclick="submitPractice()">Finish Practice</button>
    `;
}

function renderPracticeQuestion() {
  const container = document.getElementById("practice-question-container");
  const q = practiceQuizData[practiceCurrentIndex];
  const cIdx = getCorrectIndex(q);

  const markBtn = document.getElementById("practice-mark-review-btn");
  if (markBtn) {
    if (practiceMarkedForReview[practiceCurrentIndex]) {
      markBtn.innerHTML = `<i class="bi bi-star-fill"></i>`;
      markBtn.title = "Unmark Review";
      markBtn.style.backgroundColor = "#b45309";
      markBtn.style.color = "#ffffff";
      markBtn.style.border = "none";
    } else {
      markBtn.innerHTML = `<i class="bi bi-star"></i>`;
      markBtn.title = "Mark for Review";
      markBtn.style.backgroundColor = "transparent";
      markBtn.style.color = "#b45309";
      markBtn.style.border = "1.5px solid #b45309";
    }
    markBtn.style.display = practiceSubmitted ? "none" : "inline-flex";
    markBtn.style.alignItems = "center";
    markBtn.style.justifyContent = "center";
  }

  const currentSurety = practiceUserAnswers[practiceCurrentIndex]?.surety;

  container.innerHTML = `<div class="question">
        <div class="mb-3 lead fw-bold">Q${practiceCurrentIndex + 1}. ${TextFormatter.formatQuestionText(q.text)}</div>
        <div id="practice-options"></div>
        
        <div class="mt-4 mb-2 animate-fade-in">
            <div class="surety-label">Confidence Level
                <i class="bi bi-question-circle-fill text-muted ms-1" title="Rate how sure you are. Used for your confidence analytics."></i>
            </div>
            <div class="surety-matrix shadow-sm" role="radiogroup" aria-label="Confidence Level">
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

  q.options.forEach((opt, idx) => {
    const label = document.createElement("label");
    label.className = "option shadow-sm";
    const isSelected = isAnswered && answeredIdx === idx;

    // Reveal answers on submit OR immediately after answering in Practice Mode
    if (practiceSubmitted || isAnswered) {
      if (idx === cIdx) label.classList.add("correct");
      if (isSelected && idx !== cIdx) label.classList.add("incorrect");
    }

    label.innerHTML = `<input type="radio" name="pQ" value="${idx}" ${isSelected ? "checked" : ""} ${practiceSubmitted || isAnswered ? "disabled" : ""}><span>${opt}</span>`;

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
    exp.innerHTML = `<strong>Explanation:</strong> <br>${q.explanation}`;
    container.appendChild(exp);
  }
}
function updatePracticeNavHighlights() {
  document
    .querySelectorAll("#practice-nav-container .nav-item")
    .forEach((item, i) => {
      item.className = "nav-item shadow-sm";
      if (i === practiceCurrentIndex) item.classList.add("active");

      const uAns = practiceUserAnswers[i];
      const isMarked = practiceMarkedForReview[i];

      if (practiceSubmitted) {
        const q = practiceQuizData[i];
        const cIdx = getCorrectIndex(q);
        
        // Compare uAns.answer to cIdx and handle undefined/unselected cases
        if (!uAns || uAns.answer === undefined || uAns.answer === -1) {
          item.classList.add("unattempted");
        } else if (uAns.answer === cIdx) {
          item.classList.add("correct-nav");
        } else {
          item.classList.add("incorrect-nav");
        }
      } else {
        // Mark as attempted only if an option is actually selected
        if (uAns && uAns.answer !== undefined && uAns.answer !== -1) {
          item.classList.add("attempted");
        }
        if (isMarked) item.classList.add("marked-nav");
      }
    });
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

function renderPracticeNav() {
  const nav = document.getElementById("practice-nav-container");
  nav.innerHTML = "";

  const fragment = document.createDocumentFragment();

  practiceQuizData.forEach((_, i) => {
    const item = document.createElement("div");
    item.className = "nav-item shadow-sm nav-item-animate";
    item.textContent = i + 1;
    item.style.setProperty("--animation-delay", `${i * 30}ms`);

    // Accessibility Attributes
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
    };
    fragment.appendChild(item);
  });

  nav.appendChild(fragment);
  updatePracticeNavHighlights();
}

async function submitPractice(forceSubmit = false) {
  if (!forceSubmit) {
    const ok = await confirmDialog({ title: "Finish practice?", message: "Finish this practice session?", confirmLabel: "Finish" });
    if (!ok) return;
  }
  
  if (currentQuizTimer) currentQuizTimer.stop();
  practiceSubmitted = true;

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

  document.getElementById("practice-result-summary").innerHTML = `
        <div class="card border-0 shadow-sm rounded-4 p-4 text-center animate-fade-in mb-4">
            <h4 class="fw-bold text-primary mb-3">Practice Result</h4>
            <div class="row g-2 mb-3">
                <div class="col-12 col-md-4">
                    <div class="p-2 bg-primary text-white rounded shadow-sm">
                        <small class="text-white-50 d-block text-uppercase fw-bold" style="font-size:0.7rem">Total Score</small>
                        <h3 class="fw-bold m-0">${score.toFixed(
                          2
                        )} <span class="fs-6 text-white-50">/ ${totalPossibleMarks}</span></h3>
                    </div>
                </div>
                <div class="col-6 col-md-4">
                    <div class="p-2 bg-light rounded shadow-sm border-start border-4 border-success">
                        <small class="text-muted d-block text-uppercase fw-bold" style="font-size:0.7rem">Accuracy</small>
                        <h4 class="fw-bold m-0 text-success">${accuracy}%</h4>
                    </div>
                </div>
                <div class="col-6 col-md-4">
                    <div class="p-2 bg-light rounded shadow-sm border-start border-4 border-danger">
                        <small class="text-muted d-block text-uppercase fw-bold" style="font-size:0.7rem">Neg. Drain</small>
                        <h4 class="fw-bold m-0 text-danger">${negativeDrain}%</h4>
                    </div>
                </div>
            </div>
            <div class="row g-2">
                <div class="col-4">
                    <div class="p-2 bg-light rounded">
                        <small class="text-muted d-block">Correct</small>
                        <span class="fw-bold text-success">${correct}</span>
                    </div>
                </div>
                <div class="col-4">
                    <div class="p-2 bg-light rounded">
                        <small class="text-muted d-block">Incorrect</small>
                        <span class="fw-bold text-danger">${incorrect}</span>
                    </div>
                </div>
                <div class="col-4">
                    <div class="p-2 bg-light rounded">
                        <small class="text-muted d-block">Skipped</small>
                        <span class="fw-bold text-secondary">${unattempted}</span>
                    </div>
                </div>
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
    toastr.info("Removed from Review");
  } else {
    practiceMarkedForReview[practiceCurrentIndex] = true;
    toastr.success("Marked for Review");
  }

  renderPracticeQuestion(); // Refresh button UI
  updatePracticeNavHighlights(); // Refresh palette UI
}