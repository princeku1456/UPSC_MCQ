// brand.config.js — single file for Firebase config and coaching branding.
// Loaded BEFORE config.js. Edit this file to rebrand the portal.

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCTNuIyage6u0TxZureIZt1E18deqZ10UE",
  authDomain: "upsc-mcq-app.firebaseapp.com",
  projectId: "upsc-mcq-app",
  storageBucket: "upsc-mcq-app.firebasestorage.app",
  messagingSenderId: "998675793958",
  appId: "1:998675793958:web:d4eeaae3edbaec8b30bee7",
};

const BRAND = {
  name: "MCQ Practice",
  tagline: "UPSC MCQ Portal",
  logo: "favicon.svg",
  primary: "#1e3a8a",          // brand navy
  accent: "#f59e0b",           // brand accent
  supportPhone: "",            // e.g. "+919876543210" (call + WhatsApp)
  waitText: "Usually approved within a day.",
  footerText: "",
};

(function applyBrandTheme() {
  const root = document.documentElement;
  if (root) {
    if (BRAND.primary) {
      root.style.setProperty("--primary-color", BRAND.primary);
      root.style.setProperty("--navbar-bg", BRAND.primary);
    }
    if (BRAND.accent) root.style.setProperty("--accent-color", BRAND.accent);
  }
})();
