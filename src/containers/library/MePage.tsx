import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { connect } from "react-redux";
import PageShell from "./PageShell";
import AiSetting from "../../components/settings/AiSetting";
import { useStats } from "./hooks";
import { handleSetting } from "../../store/actions";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import type { AppVersion } from "../../services/libraryApi";
import {
  appDownloadUrl,
  formatSize,
  getApiBase,
  getAppVersion,
  health,
  resetApiBase,
  setApiBase,
} from "../../services/libraryApi";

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
  const { stats } = useStats();
  const [base, setBase] = useState(getApiBase());
  const [testing, setTesting] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [skin, setSkin] = useState<Skin>(
    (ConfigService.getReaderConfig("appSkin") as Skin) || "light"
  );
  const [app, setApp] = useState<AppVersion | null>(null);

  useEffect(() => {
    let alive = true;
    health()
      .then(() => alive && setOnline(true))
      .catch(() => alive && setOnline(false));
    getAppVersion()
      .then((info) => alive && setApp(info))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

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
            扫码入库、随身查看都在手机上更方便。安装包由服务器直接分发。
          </p>
          <div className="sj-kv">
            <span>最新版本</span>
            <strong>
              {app ? `v${app.version}${app.versionCode ? ` (${app.versionCode})` : ""}` : "—"}
            </strong>
          </div>
          <div className="sj-kv">
            <span>安装包大小</span>
            <strong>{formatSize(app?.size)}</strong>
          </div>
          <div className="sj-me-actions">
            <a
              className="sj-btn primary"
              href={appDownloadUrl(app || undefined)}
              target="_blank"
              rel="noreferrer"
            >
              下载安卓安装包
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
    </PageShell>
  );
};

export default connect(null, { handleSetting })(MePage as any);
