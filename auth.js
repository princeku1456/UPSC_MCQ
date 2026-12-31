/* =========================================
   1. GLOBAL VARIABLES
   ========================================= */
const auth = firebase.auth();
const db = firebase.firestore();
const googleProvider = new firebase.auth.GoogleAuthProvider();

/**
 * Toggles the password field between visible and hidden.
 */
function togglePasswordVisibility() {
  const input = document.getElementById("auth-password");
  const icon = document.getElementById("toggle-password-icon");
  if (!input || !icon) return;
  if (input.type === "password") {
    input.type = "text";
    icon.className = "bi bi-eye";
  } else {
    input.type = "password";
    icon.className = "bi bi-eye-slash";
  }
}



let currentUser = null;
let isUserApproved = false;
let registrationInProgress = false;
let currentSubject = "";
let currentChapterId = "";
let currentChapterName = "";
let markedForReview = {};
let currentQuizData = [];
let currentQuestionIndex = 0;
let userAnswers = {};
let quizSubmitted = false;
let isReviewMode = false;
let reviewSource = null;
let isRegistering = false;
let isPracticeMode = false; // Isse global banayein hain taaki practice.js mein bhi access ho sake
let currentDashboardMode = 'quiz'; // 'quiz' or 'practice'

const quizDataCache = {};
let userHistory = [];
let practiceHistory = [];
let confidenceChartInstance = null; //
let globalConfidenceChartInstance = null; //
let dashboardDataLoaded = false;
let performanceChartInstance = null;
let comparisonChartInstance = null;
let currentQuizTimer = null;
let currentReviewStats = null;
// Add these to auth.js
let isTimerPaused = false;
let currentTimerSeconds = 0;
let pauseCount = 0;
/* =========================================
   MORNING SYNC LOGIC
   ========================================= */

/**
 * Checks if it's a new day and fetches all questions if necessary.
 */
/* =========================================
   MORNING SYNC LOGIC (Updated)
   ========================================= */
async function performMorningSync() {
  console.log("🌞 Refreshing manifests and clearing cache...");

  try {
    // 1. Force Refresh Manifests (Subjects & Chapters)
    await DataManager.fetchQuizManifest(true);
    await DataManager.fetchPracticeManifest(true);

    // 2. Clear Question & Stats Cache to ensure fresh content on reload
    // This addresses the user requirement: "Refresh page = Get new data"
    await DataManager.invalidateCacheByPrefix("quiz_questions_");
    await DataManager.invalidateCacheByPrefix("practice_questions_");
    await DataManager.invalidateCacheByPrefix("global_stats_");

    console.log("✅ Sync complete. Cache invalidated.");
  } catch (error) {
    console.error("Morning sync failed:", error);
  }
}

/* =========================================
   1.5 DARK MODE FUNCTIONS
   ========================================= */

/**
 * Applies the specified theme to the document
 * @param {string} theme - Either 'light' or 'dark'
 */
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("theme", theme);

  const themeToggleBtn = document.getElementById("theme-toggle");
  if (themeToggleBtn) {
    themeToggleBtn.innerHTML =
      theme === "dark"
        ? '<i class="bi bi-sun-fill"></i>'
        : '<i class="bi bi-moon-stars-fill"></i>';
    themeToggleBtn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
  }

  // Refresh Dashboard Charts
  if (typeof refreshDashboardChartsOnly === 'function') {
    refreshDashboardChartsOnly();
  }

  // Refresh Review Mode Chart
  if (comparisonChartInstance && currentReviewStats) {
    renderReviewMode(null); // Triggers re-render with current theme context
  }
}
/**
 * Toggles between light and dark themes
 */
function toggleTheme() {
  const currentTheme =
    document.documentElement.getAttribute("data-theme") || "light";
  const newTheme = currentTheme === "light" ? "dark" : "light";
  applyTheme(newTheme);
}

/* =========================================
   2. INITIALIZATION & AUTH
   ========================================= */

async function checkUserApproval(user) {
  if (!user) return "pending";
  try {
    const adminDoc = await db.collection("admins").doc(user.uid).get();
    if (adminDoc.exists) return "approved";

    const userRef = db.collection("users").doc(user.uid);
    const userDoc = await userRef.get();
    const provider = (user.providerData && user.providerData[0] && user.providerData[0].providerId) || "password";

    if (!userDoc.exists) {
      await userRef.set({
        uid: user.uid,
        email: user.email || "",
        displayName: user.displayName || "",
        provider: provider,
        status: "pending",
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
      });
      return "pending";
    }

    const data = userDoc.data() || {};
    await userRef.set(
      {
        email: user.email || data.email || "",
        displayName: user.displayName || data.displayName || "",
        lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return data.status || "pending";
  } catch (err) {
    console.warn("Approval status check failed:", err);
    return "pending";
  }
}

function showPendingApproval(status, email) {
  hideAllSections();
  const navMenu = document.getElementById("nav-menu");
  if (navMenu) navMenu.style.display = "none";
  const userProfile = document.getElementById("user-profile");
  if (userProfile) userProfile.style.display = "block";
  const nameDisplay = document.getElementById("user-name-display");
  if (nameDisplay && email) nameDisplay.textContent = email.split("@")[0];

  const section = document.getElementById("pending-approval-section");
  const icon = document.getElementById("pending-approval-icon");
  const title = document.getElementById("pending-approval-title");
  const msg = document.getElementById("pending-approval-msg");
  const emailEl = document.getElementById("pending-approval-email");

  if (emailEl) emailEl.textContent = email || "-";
  if (status === "rejected") {
    if (icon) icon.className = "bi bi-shield-x text-danger";
    if (title) title.textContent = "Access Not Approved";
    if (msg) msg.textContent = "Your account request was declined by an administrator. Please contact support if you believe this is an error.";
  } else if (status === "unverified_pending") {
    if (icon) icon.className = "bi bi-envelope-exclamation text-warning";
    if (title) title.textContent = "Verification & Admin Approval Required";
    if (msg) msg.textContent = "Please verify your email address (check your inbox/spam) and wait for an administrator to approve your account before accessing tests.";
  } else {
    if (icon) icon.className = "bi bi-hourglass-split text-warning";
    if (title) title.textContent = "Account Pending Approval";
    if (msg) msg.textContent = "Your account is waiting for administrator approval before you can access tests.";
  }
  if (section) section.style.display = "block";
  renderBreadcrumbs([]);
}

async function checkApprovalStatus() {
  const user = auth.currentUser;
  if (!user) return showHome();
  try {
    await user.reload();
  } catch (e) {
    console.warn("User reload failed:", e);
  }
  const freshUser = auth.currentUser;
  if (!freshUser) return showHome();

  const status = await checkUserApproval(freshUser);
  if (!freshUser.emailVerified) {
    isUserApproved = false;
    showPendingApproval("unverified_pending", freshUser.email);
    toastr.info("Email not verified yet. Please verify your email and wait for admin approval.");
    return;
  }
  if (status === "approved") {
    isUserApproved = true;
    toastr.success("Your account has been approved!");
    updateUIForLogin();
    showDashboard();
    performMorningSync();
  } else {
    isUserApproved = false;
    showPendingApproval(status, freshUser.email);
    toastr.info(status === "rejected" ? "Account access was declined." : "Still pending admin approval.");
  }
}

auth.onAuthStateChanged((user) => {
  if (registrationInProgress) return;
  if (user) {
    user
      .reload()
      .then(async () => {
        const freshUser = auth.currentUser;
        if (!freshUser) {
          currentUser = null;
          isUserApproved = false;
          updateUIForLogout();
          showHome();
          hideGlobalLoader();
          return;
        }
        currentUser = freshUser;
        const approvalStatus = await checkUserApproval(freshUser);
        if (!freshUser.emailVerified) {
          isUserApproved = false;
          showPendingApproval("unverified_pending", freshUser.email);
          hideGlobalLoader();
          return;
        }
        if (approvalStatus !== "approved") {
          isUserApproved = false;
          showPendingApproval(approvalStatus, freshUser.email);
          hideGlobalLoader();
          return;
        }
        isUserApproved = true;
        updateUIForLogin();
        showDashboard();
        performMorningSync();
        hideGlobalLoader();
      })
      .catch((err) => {
        console.error("Auth sync error:", err);
        isUserApproved = false;
        auth.signOut();
        hideGlobalLoader();
      });
  } else {
    currentUser = null;
    isUserApproved = false;
    userHistory = [];
    dashboardDataLoaded = false;
    updateUIForLogout();
    showHome();
    hideGlobalLoader();
  }
});

function signInWithGoogle() {
  auth
    .signInWithPopup(googleProvider)
    .then((result) => {
      toastr.success("Signed in with Google successfully!");
    })
    .catch((error) => {
      console.error("Google Auth Error:", error);
      handleAuthError(error);
    });
}

document.addEventListener("DOMContentLoaded", () => {
  const savedTheme = localStorage.getItem("theme");
  const initialTheme =
    savedTheme ||
    (window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light");
  applyTheme(initialTheme);

  // Wire the Login/Register segmented control (P1-21)
  document.querySelectorAll('input[name="authMode"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      setAuthMode(radio.id === "auth-mode-register" ? "register" : "login");
    });
  });

  // Password strength hint (P1-21)
  const pwInput = document.getElementById("auth-password");
  if (pwInput) {
    pwInput.addEventListener("input", () => updatePasswordHint(pwInput.value));
  }

  // Persist quiz progress when the tab is hidden or closed (P0-9)
  window.addEventListener("beforeunload", () => {
    if (!quizSubmitted && !isReviewMode) saveQuizProgress();
  });
  document.addEventListener("visibilitychange", () => {
    if (
      document.visibilityState === "hidden" &&
      !quizSubmitted &&
      !isReviewMode
    ) {
      updateQuestionTimer();
      saveQuizProgress();
    }
  });
});

function setAuthMode(mode) {
  isRegistering = mode === "register";
  const btn = document.getElementById("auth-submit-btn");
  const title = document.getElementById("auth-title");
  const sub = document.getElementById("auth-subtitle");
  const pwInput = document.getElementById("auth-password");
  const pwIcon = document.getElementById("toggle-password-icon");
  const forgotLink = document.getElementById("forgot-password-link");
  const resendLink = document.getElementById("resend-verification-link");

  if (pwInput) {
    pwInput.type = "password";
    pwInput.autocomplete = isRegistering ? "new-password" : "current-password";
  }
  if (pwIcon) pwIcon.className = "bi bi-eye-slash";

  if (title) title.textContent = isRegistering ? "Create Account" : "Welcome Back!";
  if (sub) sub.textContent = isRegistering ? "Join us to start practicing." : "Login to access your dashboard.";
  if (btn) btn.textContent = isRegistering ? "Register" : "Login";
  if (forgotLink) forgotLink.style.display = isRegistering ? "none" : "";
  if (resendLink) resendLink.classList.add("d-none");

  clearInlineError();
  updatePasswordHint(document.getElementById("auth-password")?.value || "");
}

function showInlineError(message) {
  const el = document.getElementById("auth-inline-error");
  if (el) {
    el.textContent = message;
    el.style.display = "block";
  }
}

function clearInlineError() {
  const el = document.getElementById("auth-inline-error");
  if (el) {
    el.textContent = "";
    el.style.display = "none";
  }
}

function updatePasswordHint(value) {
  const el = document.getElementById("auth-password-hint");
  if (!el) return;
  if (!isRegistering) {
    el.textContent = "";
    return;
  }
  if (!value) {
    el.textContent = "Use at least 6 characters.";
  } else if (value.length < 6) {
    el.textContent = "Too short — at least 6 characters.";
  } else if (value.length < 10) {
    el.textContent = "Fair — add numbers or symbols for strength.";
  } else {
    el.textContent = "Strong password.";
  }
}

function forgotPassword() {
  const email = document.getElementById("auth-email").value.trim();
  if (!email) {
    showInlineError("Enter your email address to reset your password.");
    return;
  }
  auth
    .sendPasswordResetEmail(email)
    .then(() => {
      toastr.success("Password reset email sent. Check your inbox.");
      clearInlineError();
    })
    .catch((err) => handleAuthError(err));
}

function resendVerification() {
  const user = auth.currentUser;
  if (!user) return;
  user
    .sendEmailVerification()
    .then(() => toastr.success("Verification email sent. Check your inbox."))
    .catch((err) => handleAuthError(err));
}

document.getElementById("auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  clearInlineError();
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-password").value;

  if (!email || !pass) {
    showInlineError("Please enter both email and password.");
    return;
  }

  if (isRegistering) {
    registrationInProgress = true;
    auth
      .createUserWithEmailAndPassword(email, pass)
      .then(async (userCredential) => {
        const newUser = userCredential.user;
        currentUser = newUser;
        isUserApproved = false;
        try {
          await db.collection("users").doc(newUser.uid).set({
            uid: newUser.uid,
            email: newUser.email || email,
            displayName: newUser.displayName || "",
            provider: "password",
            status: "pending",
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
            lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
          });
        } catch (err) {
          console.error("Could not create user approval record:", err);
        }
        try {
          await newUser.sendEmailVerification();
        } catch (err) {
          console.warn("Verification email error:", err);
        }
        registrationInProgress = false;
        document.getElementById("auth-password").value = "";
        showPendingApproval("unverified_pending", newUser.email || email);
        toastr.success(
          "Account created! Verify your email and wait for admin approval."
        );
      })
      .catch((err) => {
        registrationInProgress = false;
        handleAuthError(err);
      });
  } else {
    auth
      .signInWithEmailAndPassword(email, pass)
      .then(async (userCredential) => {
        const u = userCredential.user;
        currentUser = u;
        const approvalStatus = await checkUserApproval(u);
        if (!u.emailVerified) {
          isUserApproved = false;
          showPendingApproval("unverified_pending", u.email);
          toastr.info("Please verify your email and wait for admin approval.");
        } else if (approvalStatus !== "approved") {
          isUserApproved = false;
          showPendingApproval(approvalStatus, u.email);
        } else {
          toastr.success("Logged in successfully!");
        }
      })
      .catch((err) => handleAuthError(err));
  }
});

function handleAuthError(error) {
  let msg = error.message || "Authentication failed.";
  switch (error.code) {
    case "auth/email-already-in-use":
      msg = "This email is already registered.";
      break;
    case "auth/weak-password":
      msg = "Password is too weak. Use at least 6 characters.";
      break;
    case "auth/user-not-found":
    case "auth/wrong-password":
      msg = "Invalid email or password.";
      break;
    case "auth/invalid-email":
      msg = "Please enter a valid email address.";
      break;
    case "auth/popup-closed-by-user":
      toastr.info("Login cancelled.");
      return;
  }
  showInlineError(msg);
  toastr.error(msg);
}

function logoutUser() {
  auth.signOut().then(() => {
    toastr.info("Logged out");
  });
}

function updateUIForLogin() {
  document.getElementById("user-profile").style.display = "block";
  const navMenu = document.getElementById("nav-menu");
  if (navMenu) navMenu.style.display = "block";
  const userName = currentUser.email ? currentUser.email.split("@")[0] : "User";
  document.getElementById("user-name-display").textContent = userName;
}

function updateUIForLogout() {
  document.getElementById("user-profile").style.display = "none";
  const navMenu = document.getElementById("nav-menu");
  if (navMenu) navMenu.style.display = "none";
}

function setActiveNav(navId) {
  document.querySelectorAll("#nav-menu .dropdown-item, #nav-menu .nav-link").forEach((el) => {
    el.classList.toggle("active", el.id === navId);
  });
}

function handleLogoClick() {
  if (currentUser && currentUser.emailVerified) showDashboard();
  else showHome();
}

function hideAllSections() {
  document.body.classList.remove("exam-focus-mode");
  const sections = [
    "hero-section",
    "pending-approval-section",
    "dashboard-section",
    "performance-section",
    "test-selection-section",
    "quiz-section",
  ];
  sections.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  });
}

function showHome() {
  hideAllSections();
  document.getElementById("hero-section").style.display = "flex";
  renderBreadcrumbs([]);
}

function showDashboard() {
  if (!currentUser || !currentUser.emailVerified) return showHome();
  if (!isUserApproved) return showPendingApproval("pending", currentUser.email);
  isPracticeMode = false;
  hideAllSections();
  setActiveNav("nav-link-dashboard");
  document.getElementById("dashboard-section").style.display = "block";
  loadUserDashboard();
  renderBreadcrumbs([
      { label: 'Dashboard' }
  ]);
}

function showPerformance() {
  if (!currentUser || !currentUser.emailVerified) return showHome();
  if (!isUserApproved) return showPendingApproval("pending", currentUser.email);
  isPracticeMode = false;
  hideAllSections();
  document.getElementById("performance-section").style.display = "block";
  renderBreadcrumbs([
      { label: 'Home', onclick: 'showHome()' },
      { label: 'Dashboard', onclick: 'showDashboard()' },
      { label: 'Performance' }
  ]);
}

function showTestSelection() {
  if (!currentUser || !currentUser.emailVerified) return showHome();
  if (!isUserApproved) return showPendingApproval("pending", currentUser.email);
  isPracticeMode = false;
  hideAllSections();
  setActiveNav("nav-link-tests");
  document.getElementById("test-selection-section").style.display = "block";
  renderSubjects(); // This will now fetch data if it's missing
}

function exitQuiz() {
  const quizSection = document.getElementById("quiz-section");
  const inProgress =
    !isPracticeMode &&
    !isReviewMode &&
    !quizSubmitted &&
    quizSection &&
    quizSection.style.display !== "none" &&
    currentQuizData &&
    currentQuizData.length > 0;

  if (inProgress) {
    const modalEl = document.getElementById("exitConfirmModal");
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();
    return;
  }

  performExitQuiz();
}

function performExitQuiz() {
  if (currentQuizTimer) currentQuizTimer.stop();
  updateQuestionTimer();
  saveQuizProgress();

  if (isPracticeMode) {
    showDashboard();
    return;
  }

  // Regular Quiz Logic
  if (isReviewMode && reviewSource === "performance") {
    showPerformance();
  } else if (currentSubject && allQuizData && allQuizData[currentSubject]) {
    hideAllSections();
    document.getElementById("test-selection-section").style.display = "block";
    renderChapters(currentSubject);
  } else {
    // Safety Fallback: Agar kuch samajh na aaye toh Dashboard dikhao
    showDashboard();
  }
}

/* --- Add this helper function at the bottom of auth.js --- */
function hideGlobalLoader() {
  const loader = document.getElementById("global-loader");
  if (loader) {
    loader.classList.add("loader-hidden");
    // Completely remove from layout after transition
    setTimeout(() => {
      loader.style.display = "none";
    }, 500);
  }
}


/* =========================================
   BREADCRUMBS UTILITY
   ========================================= */
function renderBreadcrumbs(breadcrumbs) {
  const container = document.getElementById("breadcrumb-container");
  if (!container) return;

  breadcrumbs = (breadcrumbs || []).filter((item) => item.label !== "Home");

  if (!breadcrumbs || breadcrumbs.length === 0) {
    container.style.display = "none";
    container.innerHTML = "";
    return;
  }

  container.style.display = "block";
  container.innerHTML = ""; // Clear existing content

  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "breadcrumb");

  const ol = document.createElement("ol");
  ol.className = "breadcrumb bg-transparent p-0 m-0";

  breadcrumbs.forEach((item, index) => {
    const isLast = index === breadcrumbs.length - 1;
    const li = document.createElement("li");

    if (isLast) {
      li.className = "breadcrumb-item active text-truncate";
      li.setAttribute("aria-current", "page");
      li.textContent = item.label; // Safe text content
    } else {
      li.className = "breadcrumb-item";
      const a = document.createElement("a");
      a.href = "#";
      a.textContent = item.label; // Safe text content
      if (item.onclick) {
        // We expect item.onclick to be a function call string like "showHome()"
        // To be safe, we assign it to the onclick attribute but this is still slightly fragile if not careful.
        // However, setting it via attribute handles quotes better than string concat.
        // Better yet: attach event listener if possible, but our architecture passes strings.
        // We will sanitize the string slightly or just trust it's a function call.
        // Given the legacy architecture, we will use setAttribute('onclick', ...) but prepend event.preventDefault()
        a.setAttribute("onclick", `event.preventDefault(); ${item.onclick}`);
      }
      li.appendChild(a);
    }
    ol.appendChild(li);
  });

  nav.appendChild(ol);
  container.appendChild(nav);
}
