import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import zh from "./locales/zh.json";
import enSub from "./locales/subpages-en.json";
import zhSub from "./locales/subpages-zh.json";

export const LANG_STORAGE_KEY = "nautilus_ui_lang";

function readStored(): "en" | "zh" | null {
  try {
    const s = localStorage.getItem(LANG_STORAGE_KEY);
    if (s === "en" || s === "zh") return s;
  } catch {
    /* ignore */
  }
  return null;
}

function initialLanguage(): "en" | "zh" {
  const stored = readStored();
  if (stored) return stored;
  if (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("zh")) {
    return "zh";
  }
  return "en";
}

const lng = initialLanguage();

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: { ...en, ...enSub } },
    zh: { translation: { ...zh, ...zhSub } },
  },
  lng,
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

if (typeof document !== "undefined") {
  document.documentElement.lang = lng === "zh" ? "zh-CN" : "en";
}

export default i18n;
