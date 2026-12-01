// theme.js - applies the color theme before the popup is drawn
// localStorage is read synchronously to avoid a wrong-theme flash. The same
// value is copied to chrome.storage so the overlay on form pages can match.

const THEME_KEY = "formbot_theme";
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function getThemePreference() {
  try {
    return localStorage.getItem(THEME_KEY) || "system";
  } catch {
    return "system";
  }
}

function applyTheme(preference = getThemePreference()) {
  document.documentElement.dataset.theme =
    preference === "system" ? (darkQuery.matches ? "dark" : "light") : preference;
}

function setThemePreference(preference) {
  try {
    localStorage.setItem(THEME_KEY, preference);
  } catch {
    // theme still applies for this session
  }
  chrome.storage.local.set({ theme: preference });
  applyTheme(preference);
}

darkQuery.addEventListener("change", () => applyTheme());
applyTheme();
