import React from "react";
import { Trans } from "react-i18next";

interface AppVersion {
  version?: string;
  versionCode?: number;
  filename?: string;
  notes?: string[] | string;
  size?: number;
  available?: boolean;
  downloadUrl?: string | null;
  updatedAt?: string;
  builtAt?: string;
}

interface State {
  info: AppVersion | null;
  compatInfo: AppVersion | null;
  loading: boolean;
  error: string;
}

// APK 由 nginx 以静态目录 /apk/ 提供（宿主 /mnt/mydatac/book-library-apk 只读挂载），
// 因此版本信息与安装包都是同源地址，不走跨域。若线上还没挂这个目录，
// 退回局域网内 book-library-api(8102) 的版本接口。
const LOCAL_VERSION_URL = "/apk/version.json";
const LOCAL_COMPAT_VERSION_URL = "/apk/version-compat.json";
const LOCAL_APK_BASE = "/apk/";
const COMPAT_APK_FILENAME = "book-library-compat.apk";

function apiBase(): string {
  const { protocol, hostname } = window.location;
  return `${protocol}//${hostname}:8102`;
}

function formatSize(bytes?: number): string {
  if (!bytes) return "";
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value?: string): string {
  if (!value) return "";
  const d = new Date(value);
  return isNaN(d.getTime()) ? "" : d.toLocaleString();
}

function versionDownloadUrl(info: AppVersion | null, fallback: string): string {
  if (!info) return `${LOCAL_APK_BASE}${fallback}`;
  if (info.downloadUrl) {
    // /download/xxx 走 8102；/apk/xxx 走同源 nginx
    return info.downloadUrl.startsWith("/download/")
      ? `${apiBase()}${info.downloadUrl}`
      : info.downloadUrl.startsWith("/")
      ? `${LOCAL_APK_BASE}${encodeURIComponent(info.filename || fallback)}`
      : info.downloadUrl;
  }
  return `${LOCAL_APK_BASE}${encodeURIComponent(info.filename || fallback)}`;
}

const cardStyle: React.CSSProperties = {
  marginBottom: 20,
  padding: "14px 16px",
  border: "1px solid rgba(31, 28, 23, 0.12)",
  borderRadius: 14,
  background: "#fdfaf3",
};

const VersionCard: React.FC<{
  title: string;
  badge: string;
  subtitle: string;
  info: AppVersion | null;
  loading: boolean;
  error: string;
  fallback: string;
}> = ({ title, badge, subtitle, info, loading, error, fallback }) => {
  const notes: string[] = info
    ? Array.isArray(info.notes)
      ? info.notes
      : info.notes
      ? [String(info.notes)]
      : []
    : [];
  const downloadUrl = versionDownloadUrl(info, fallback);
  const available = !!(info && (info.available === undefined ? !!downloadUrl : info.available));
  const stamp = info ? info.updatedAt || info.builtAt : "";
  const meta = loading
    ? "正在读取版本信息…"
    : error
    ? error
    : available
    ? `安装包 ${formatSize(info ? info.size : undefined)}${
        formatDate(stamp) ? " · " + formatDate(stamp) : ""
      }`
    : "安装包尚未上传";

  return (
    <div style={cardStyle}>
      <div
        className="setting-dialog-new-title"
        style={{ marginBottom: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
      >
        <span>{title}</span>
        {info && info.version ? (
          <span
            style={{
              fontSize: 11,
              padding: "1px 8px",
              borderRadius: 999,
              color: "#82431e",
              background: "rgba(157, 83, 39, 0.12)",
            }}
          >
            v{info.version}
            {info.versionCode ? ` (${info.versionCode})` : ""}
          </span>
        ) : null}
        <span
          style={{
            fontSize: 11,
            padding: "1px 8px",
            borderRadius: 999,
            color: "#4a6b3a",
            background: "rgba(74, 107, 58, 0.12)",
          }}
        >
          {badge}
        </span>
      </div>

      <div style={{ fontSize: 12, color: "#7a7264", marginBottom: 10 }}>{subtitle}</div>
      <div style={{ fontSize: 12, color: "#7a7264", marginBottom: 10 }}>{meta}</div>

      {notes.length > 0 && (
        <ul
          style={{
            margin: "0 0 10px",
            paddingLeft: 18,
            fontSize: 12,
            color: "#3e382f",
            lineHeight: 1.7,
          }}
        >
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {available ? (
          <a
            href={downloadUrl}
            download
            style={{
              display: "inline-block",
              padding: "6px 14px",
              borderRadius: 10,
              background: "#9d5327",
              color: "#fffaf1",
              fontSize: 13,
              textDecoration: "none",
            }}
          >
            <Trans>下载安装包</Trans>
          </a>
        ) : (
          <span
            style={{
              display: "inline-block",
              padding: "6px 14px",
              borderRadius: 10,
              background: "rgba(157, 83, 39, 0.12)",
              color: "#7a7264",
              fontSize: 13,
            }}
          >
            <Trans>暂无可下载的安装包</Trans>
          </span>
        )}
        <span style={{ fontSize: 12, color: "#7a7264" }}>
          安装后可在 App「设置 → 检查更新」内升级
        </span>
      </div>
    </div>
  );
};

export default class MobileAppSetting extends React.Component<{}, State> {
  state: State = {
    info: null,
    compatInfo: null,
    loading: true,
    error: "",
  };

  componentDidMount() {
    this.load();
  }

  async fetchJson(url: string): Promise<any> {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      return null;
    }
  }

  load = async () => {
    // 标准版：优先同源静态，退回 8102 接口
    let std = await this.fetchJson(LOCAL_VERSION_URL);
    if (!std) std = await this.fetchJson(apiBase() + "/api/app/version");
    // 兼容版：优先同源静态，退回 8102 独立接口
    let compat = await this.fetchJson(LOCAL_COMPAT_VERSION_URL);
    if (!compat) compat = await this.fetchJson(apiBase() + "/api/app/version-compat");

    this.setState({
      info: std,
      compatInfo: compat,
      loading: false,
      error: !std && !compat ? "未获取到版本信息，请确认服务端已上传安装包" : "",
    });
  };

  render() {
    const { info, compatInfo, loading, error } = this.state;
    return (
      <div>
        <VersionCard
          title="Android App · 标准版"
          badge="Android 8.0+"
          subtitle="功能完整版：扫码入库、分享、阅读统计等全部功能。"
          info={info}
          loading={loading}
          error={error}
          fallback="book-library-debug.apk"
        />
        <VersionCard
          title="Android App · 兼容版"
          badge="Android 4.4+"
          subtitle="老设备适用：保留登录、看书、进度同步，去掉扫码等非核心功能。可与标准版同时安装，互不影响。"
          info={compatInfo}
          loading={loading}
          error={error}
          fallback={COMPAT_APK_FILENAME}
        />
      </div>
    );
  }
}
