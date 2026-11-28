import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import translationEN from "./assets/locales/en/translation.json";
import translationZHCN from "./assets/locales/zh-CN/translation.json";

const resources = {
  en: {
    translation: translationEN,
  },
  zhCN: {
    translation: translationZHCN,
  },
};

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: "zhCN",
    fallbackLng: "zhCN",
    keySeparator: false,
    interpolation: {
      escapeValue: false,
    },
  });

export default i18n;
