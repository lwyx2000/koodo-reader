import { getIframeDoc } from "./docUtil";

/**
 * 阅读页配色：只管两档 —— 护眼（默认）与夜间。
 * 不再使用纸色渐变，纯色更容易长时间看。
 */
export type ReaderTheme = "eye" | "night";

const STORAGE_KEY = "sj_reader_theme";

export const READER_THEMES: Record<
  ReaderTheme,
  { name: string; bg: string; fg: string; link: string }
> = {
  eye: {
    name: "护眼",
    bg: "#e9f0e7",
    fg: "#2c352e",
    link: "#7a5a33",
  },
  night: {
    name: "夜间",
    bg: "#1c1f22",
    fg: "#c7ccd2",
    link: "#7fa8d8",
  },
};

export function getReaderTheme(): ReaderTheme {
  try {
    return localStorage.getItem(STORAGE_KEY) === "night" ? "night" : "eye";
  } catch (e) {
    return "eye";
  }
}

export function setReaderTheme(theme: ReaderTheme) {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch (e) {
    // localStorage 不可用时只影响持久化
  }
  applyReaderTheme(theme);
}

/**
 * 把主题落到 DOM：
 *  1) body 上打标记，样式表据此覆盖 .viewer 与底板（见 design-refresh.css）
 *  2) iframe 是独立文档，需要单独注入一段 style
 */
export function applyReaderTheme(theme: ReaderTheme = getReaderTheme()) {
  const t = READER_THEMES[theme];
  document.body.setAttribute("data-sj-theme", theme);
  document.documentElement.style.setProperty("--sj-reader-bg", t.bg);
  document.documentElement.style.setProperty("--sj-reader-fg", t.fg);

  const doc = getIframeDoc();
  if (!doc || !doc.head) return;

  let style = doc.getElementById("sj-reader-theme") as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = "sj-reader-theme";
    doc.head.appendChild(style);
  }
  const css = `html,body{background:${t.bg}!important;color:${t.fg}!important;}
a,a:visited{color:${t.link}!important;}
::selection{background:${theme === "night" ? "#3d4a5c" : "#cfe0c8"};}`;
  if (style.textContent !== css) style.textContent = css;
}
