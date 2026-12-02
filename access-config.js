// access-config.js — loaded by index.html AND admin.html (and required by Node scripts)

// Chapters anyone with an active account can take. FULL chapterIds (Subject_Chapter).
const OPEN_CHAPTERS = [
  // "Polity_Preamble",
  // "History_Mauryan Empire",
];

// Rollout switch for the CLIENT only. The server rules always enforce.
const ACCESS_ENFORCEMENT = true;

const OPEN_CHAPTER_SET = new Set(OPEN_CHAPTERS);

function chapterIdOf(subjectKey, chapterKey) {
  return subjectKey.replace(/\s+/g, "_") + "_" + chapterKey;
}

// ---- contact-field validators (used by the form, the profile modal, the admin editor and the tests) ----
// Returns "+91XXXXXXXXXX" or null. Accepts "98765 43210", "+91 98765-43210", "09876543210", "919876543210".
function normalizeMobile(raw) {
  let d = String(raw || "").replace(/[\s\-().]/g, "");
  if (d.startsWith("+91")) d = d.slice(3);
  else if (d.startsWith("0091")) d = d.slice(4);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? "+91" + d : null;
}

// Returns an error message, or null when valid. Letters, spaces and . ' - only (also keeps HTML out of names).
function cleanFullName(raw) { return String(raw || "").trim().replace(/\s+/g, " "); }
function validateFullName(raw) {
  const n = cleanFullName(raw);
  if (n.length < 2)  return "Please enter your full name.";
  if (n.length > 80) return "Name is too long (maximum 80 characters).";
  if (!/^[\p{L}][\p{L}\p{M} .'’-]*$/u.test(n)) return "Name can contain letters, spaces, . ' and - only.";
  return null;
}

if (typeof module !== "undefined") module.exports = { OPEN_CHAPTERS, chapterIdOf, normalizeMobile, validateFullName, cleanFullName };
