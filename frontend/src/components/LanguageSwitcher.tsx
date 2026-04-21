import { useTranslation } from "react-i18next";
import { LANG_STORAGE_KEY } from "@/i18n";

export default function LanguageSwitcher() {
  const { i18n, t } = useTranslation();
  const value = i18n.language?.toLowerCase().startsWith("zh") ? "zh" : "en";

  return (
    <select
      aria-label={t("app.language")}
      className="text-xs rounded-md border border-gray-300 bg-white/95 px-2 py-1.5 shadow-sm hover:bg-gray-50 text-gray-800"
      value={value}
      onChange={(e) => {
        const next = e.target.value as "zh" | "en";
        void i18n.changeLanguage(next);
        try {
          localStorage.setItem(LANG_STORAGE_KEY, next);
        } catch {
          /* ignore */
        }
        document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
      }}
    >
      <option value="zh">{t("app.langZh")}</option>
      <option value="en">{t("app.langEn")}</option>
    </select>
  );
}
