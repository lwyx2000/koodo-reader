import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { connect } from "react-redux";
import PageShell from "./PageShell";
import AiSetting from "../../components/settings/AiSetting";
import ReadingDetail from "./ReadingDetail";
import { useStats } from "./hooks";
import { handleSetting } from "../../store/actions";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import type { AppVersion, UserReadingDetail } from "../../services/libraryApi";
import {
  appDownloadUrl,
  changePassword,
  fetchMe,
  formatSize,
  getApiBase,
  getAppVersion,
  getCompatAppVersion,
  getMyReading,
  health,
  logout,
  resetApiBase,
  setApiBase,
} from "../../services/libraryApi";
import {
  clearAuth,
  clearRemember,
  getAuthUser,
  isAdminUser,
  setAuthUser,
} from "../../services/auth";

type Skin = "light" | "night" | "system";

function applySkin(skin: Skin) {
  ConfigService.setReaderConfig("appSkin", skin);
  const isNight =
    skin === "night" ||
    (skin === "system" &&
      !!window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  const links = Array.from(
    document.querySelectorAll('link[rel="stylesheet"]')
  ) as HTMLLinkElement[];
  const target = links.find((l) =>
    /(default|dark)\.css/.test(l.getAttribute("href") || "")
  );
  if (target) {
    target.href = isNight
      ? "./assets/styles/dark.css"
      : "./assets/styles/default.css";
  }
  document.documentElement.classList.toggle("skin-night", isNight);
  document.documentElement.classList.toggle("skin-light", !isNight);
}

interface Props {
  handleSetting: (isOpen: boolean) => void;
}

const MePage: React.FC<Props> = ({ handleSetting }) => {
  const [user, setUser] = useState(getAuthUser());
  const isAdmin = isAdminUser(user);
  const { stats } = useStats(isAdmin);
  const [reading, setReading] = useState<UserReadingDetail | null>(null);
  const [readingLoading, setReadingLoading] = useState(true);
  const [pwOpen, setPwOpen] = useState(false);
  const [base, setBase] = useState(getApiBase());
  const [testing, setTesting] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [skin, setSkin] = useState<Skin>(
    (ConfigService.getReaderConfig("appSkin") as Skin) || "light"
  );
  const [app, setApp] = useState<AppVersion | null>(null);
  const [compatApp, setCompatApp] = useState<AppVersion | null>(null);

  useEffect(() => {
    let alive = true;
    health()
      .then(() => alive && setOnline(true))
      .catch(() => alive && setOnline(false));
    getAppVersion()
      .then((info) => alive && setApp(info))
      .catch(() => undefined);
    getCompatAppVersion()
      .then((info) => alive && setCompatApp(info))
      .catch(() => undefined);
    fetchMe()
      .then((res) => {
        if (!alive || !res.user) return;
        setUser(res.user);
        setAuthUser(res.user);
      })
      .catch(() => undefined);
    getMyReading()
      .then((data) => {
        if (alive) setReading(data);
      })
      .catch(() => undefined)
      .finally(() => alive && setReadingLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const handleLogout = async () => {
    if (!window.confirm("确定退出登录吗？")) return;
    await logout();
    clearAuth();
    clearRemember();
    window.location.hash = "#/login";
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      setApiBase(base);
      await health();
      setOnline(true);
      toast.success("书库连接正常");
    } catch (e) {
      setOnline(false);
      toast.error("连接失败，请检查地址与 8102 服务");
    } finally {
      setTesting(false);
    }
  };

  const handleSaveBase = () => {
    setApiBase(base);
    toast.success("已保存，正在刷新");
    setTimeout(() => window.location.reload(), 400);
  };

  const handleResetBase = () => {
    resetApiBase();
    const next = getApiBase();
    setBase(next);
    toast.success("已恢复自动识别地址");
    setTimeout(() => window.location.reload(), 400);
  };

  const handleSkin = (next: Skin) => {
    setSkin(next);
    applySkin(next);
    toast.success("外观已切换");
  };

  const handleClearLocal = () => {
    if (!window.confirm("清空本机的临时缓存？不会影响书库里的书。")) return;
    try {
      ConfigService.setItem("tempBook", "");
      localStorage.removeItem("sj_library_api");
      toast.success("已清理本机临时数据");
      setTimeout(() => window.location.reload(), 500);
    } catch (e) {
      toast.error("清理失败");
    }
  };

  const skins: { key: Skin; label: string; bg: string }[] = [
    { key: "light", label: "纸色", bg: "#f6f1e6" },
    { key: "night", label: "夜间", bg: "#1d1a16" },
    { key: "system", label: "跟随系统", bg: "linear-gradient(90deg,#f6f1e6 50%,#1d1a16 50%)" },
  ];

  return (
    <PageShell
      title="我的"
      sub={
        <>
          <i className={online === false ? "sj-dot off" : "sj-dot on"} />
          {online === false ? "书库未连接" : "书库已连接"}
        </>
      }
      actions={
        <button className="sj-btn" onClick={() => handleSetting(true)}>
          阅读设置
        </button>
      }
    >
      <div className="sj-me">
        <div className="sj-me-card">
          <h3>账号</h3>
          <p className="sj-hint">
            当前登录：{user?.display_name || user?.username || "未登录"}（
            {user?.username || "—"}）· {isAdmin ? "管理员" : "普通用户"}
          </p>
          <div className="sj-kv">
            <span>账号</span>
            <strong>{user?.username || "—"}</strong>
          </div>
          <div className="sj-kv">
            <span>权限</span>
            <strong>{isAdmin ? "管理员" : "普通用户（仅阅读被分配的书）"}</strong>
          </div>
          <div className="sj-me-actions">
            <button className="sj-btn primary" onClick={() => setPwOpen(true)}>
              修改密码
            </button>
            <button className="sj-btn ghost" onClick={handleLogout}>
              退出登录
            </button>
          </div>
        </div>

        <div className="sj-me-card wide">
          <h3>我的阅读</h3>
          <p className="sj-hint">
            按账号统计阅读时长与进度，换设备登录也能看到自己的记录。
          </p>
          {readingLoading ? (
            <div className="sj-loading">
              <i className="sj-spinner" />
              正在统计…
            </div>
          ) : reading ? (
            <ReadingDetail data={reading} compact />
          ) : (
            <p className="sj-hint">暂时读不到阅读记录。</p>
          )}
        </div>

        <div className="sj-me-card">
          <h3>书库连接</h3>
          <p className="sj-hint">
            电脑和手机 App 读写同一份书库。地址一般是
            <code> http://主机IP:8102/api</code>。
          </p>
          <div className="sj-field">
            <input
              className="sj-input"
              value={base}
              spellCheck={false}
              onChange={(e) => setBase(e.target.value)}
            />
          </div>
          <div className="sj-me-actions">
            <button
              className="sj-btn primary"
              onClick={handleTest}
              disabled={testing}
            >
              {testing ? "测试中…" : "测试连接"}
            </button>
            <button className="sj-btn" onClick={handleSaveBase}>
              保存
            </button>
            <button className="sj-btn ghost" onClick={handleResetBase}>
              恢复默认
            </button>
          </div>
          <div style={{ marginTop: 14 }}>
            <div className="sj-kv">
              <span>状态</span>
              <strong style={{ color: online === false ? "#b5695b" : "#5f8a5f" }}>
                {online === null ? "检测中…" : online ? "正常" : "无法连接"}
              </strong>
            </div>
            <div className="sj-kv">
              <span>书库藏书</span>
              <strong>{stats ? `${stats.total} 本` : "—"}</strong>
            </div>
            <div className="sj-kv">
              <span>电子书占用</span>
              <strong>{formatSize(stats?.ebookBytes)}</strong>
            </div>
          </div>
        </div>

        <div className="sj-me-card">
          <h3>外观</h3>
          <p className="sj-hint">阅读界面同样生效，纸色是默认配色。</p>
          <div className="sj-theme-row">
            {skins.map((s) => (
              <button
                key={s.key}
                className={
                  skin === s.key ? "sj-theme-opt active" : "sj-theme-opt"
                }
                onClick={() => handleSkin(s.key)}
              >
                <i style={{ background: s.bg }} />
                {s.label}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 14 }}>
            <div className="sj-kv">
              <span>字体与阅读排版</span>
              <strong>
                <button
                  className="sj-btn sm"
                  onClick={() => handleSetting(true)}
                >
                  去设置
                </button>
              </strong>
            </div>
          </div>
        </div>

        <div className="sj-me-card">
          <h3>手机 App</h3>
          <p className="sj-hint">
            随身查看、扫码入库都在手机上更方便。安装包由服务器直接分发，两个版本可同时安装、互不影响。
          </p>
          <div className="sj-kv">
            <span>标准版（Android 8.0+）</span>
            <strong>
              {app ? `v${app.version}${app.versionCode ? ` (${app.versionCode})` : ""} · ${formatSize(app?.size)}` : "—"}
            </strong>
          </div>
          <div className="sj-me-actions">
            <a
              className="sj-btn primary"
              href={appDownloadUrl(app || undefined)}
              target="_blank"
              rel="noreferrer"
            >
              下载标准版
            </a>
          </div>
          <div className="sj-kv" style={{ marginTop: 12 }}>
            <span>兼容版（Android 4.4+，含 4.4.2 老设备）</span>
            <strong>
              {compatApp
                ? `v${compatApp.version}${compatApp.versionCode ? ` (${compatApp.versionCode})` : ""} · ${formatSize(compatApp?.size)}`
                : "—"}
            </strong>
          </div>
          <p className="sj-hint" style={{ marginTop: 4 }}>
            老设备适用，保留登录 / 看书 / 进度同步，去掉扫码等非核心功能。
          </p>
          <div className="sj-me-actions">
            <a
              className="sj-btn"
              href={appDownloadUrl(compatApp || undefined)}
              target="_blank"
              rel="noreferrer"
            >
              下载兼容版
            </a>
          </div>
        </div>

        <div className="sj-me-card wide">
          <h3>AI 配置</h3>
          <p className="sj-hint">
            填写任意 OpenAI 兼容服务（DeepSeek、通义、Ollama 等），用于划词翻译、AI
            词典与助手。密钥保存在服务器，不写进浏览器。
          </p>
          <div className="sj-ai-wrap">
            <AiSetting />
          </div>
        </div>

        <div className="sj-me-card">
          <h3>维护</h3>
          <p className="sj-hint">只影响本机浏览器缓存，不会动书库数据。</p>
          <div className="sj-me-actions">
            <button className="sj-btn" onClick={() => window.location.reload()}>
              刷新页面
            </button>
            <button className="sj-btn ghost" onClick={handleClearLocal}>
              清理本机临时数据
            </button>
          </div>
        </div>

        <div className="sj-me-card">
          <h3>关于</h3>
          <p className="sj-hint">
            拾卷 · 个人书房 —— 电子书与实体书统一管理，电脑与手机同一份书库。
          </p>
          <div className="sj-kv">
            <span>应用</span>
            <strong>拾卷 Web</strong>
          </div>
          <div className="sj-kv">
            <span>书库服务</span>
            <strong>{getApiBase()}</strong>
          </div>
          <div className="sj-kv">
            <span>数据位置</span>
            <strong>/mnt/mydatac（宿主目录）</strong>
          </div>
        </div>
      </div>

      {pwOpen ? (
        <PasswordDialog
          onClose={() => setPwOpen(false)}
          onSaved={() => {
            setPwOpen(false);
            toast.success("密码已修改，请重新登录");
            setTimeout(() => {
              clearAuth();
              clearRemember();
              window.location.hash = "#/login";
            }, 600);
          }}
        />
      ) : null}
    </PageShell>
  );
};

const PasswordDialog: React.FC<{ onClose: () => void; onSaved: () => void }> = ({
  onClose,
  onSaved,
}) => {
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (saving) return;
    setError("");
    if (!oldPw) return setError("请输入原密码");
    if (newPw.length < 4) return setError("新密码至少 4 位");
    if (newPw !== confirmPw) return setError("两次输入的新密码不一致");
    setSaving(true);
    try {
      await changePassword(oldPw, newPw);
      onSaved();
    } catch (e) {
      setError((e as any)?.message || "修改失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sj-mask" onClick={onClose}>
      <div className="sj-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>修改密码</h3>
        <p className="sj-hint">修改后所有设备需要重新登录。</p>
        <div className="sj-form">
          <label className="sj-field-col">
            <span>原密码</span>
            <input
              className="sj-input"
              type="password"
              value={oldPw}
              autoFocus
              onChange={(e) => setOldPw(e.target.value)}
            />
          </label>
          <label className="sj-field-col">
            <span>新密码</span>
            <input
              className="sj-input"
              type="password"
              value={newPw}
              placeholder="至少 4 位"
              onChange={(e) => setNewPw(e.target.value)}
            />
          </label>
          <label className="sj-field-col">
            <span>确认新密码</span>
            <input
              className="sj-input"
              type="password"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
            />
          </label>
        </div>
        {error ? <div className="sj-form-error">{error}</div> : null}
        <div className="sj-dialog-foot">
          <button className="sj-btn ghost" onClick={onClose}>
            取消
          </button>
          <button className="sj-btn primary" disabled={saving} onClick={submit}>
            {saving ? "保存中…" : "确认修改"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default connect(null, { handleSetting })(MePage as any);
