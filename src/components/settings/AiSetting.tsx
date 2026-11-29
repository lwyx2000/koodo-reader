import React from "react";
import toast from "react-hot-toast";
import {
  getLocalAiConfig,
  saveLocalAiConfig,
  deleteLocalAiConfig,
  pingLocalAi,
  LocalAiConfig,
} from "../../utils/request/localAi";

interface State {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  apiKeyMasked: string;
  updatedAt: string;
  testing: boolean;
  saving: boolean;
}

// AI 服务配置：任意 OpenAI 兼容接口（DeepSeek、通义、Ollama…）。
// 密钥提交到自家后端并保存在宿主文件（0600），不写浏览器、不回显给页面。
export default class AiSetting extends React.Component<{}, State> {
  state: State = {
    enabled: false,
    baseUrl: "",
    apiKey: "",
    model: "",
    apiKeyMasked: "",
    updatedAt: "",
    testing: false,
    saving: false,
  };

  componentDidMount() {
    getLocalAiConfig()
      .then((c: LocalAiConfig) => {
        this.setState({
          enabled: c.enabled,
          baseUrl: c.baseUrl || "",
          model: c.model || "",
          apiKeyMasked: c.apiKeyMasked || "",
          updatedAt: c.updatedAt || "",
        });
      })
      .catch(() => {
        // 后端镜像较旧时没有 AI 路由，保持表单可用即可
      });
  }

  handleSave = async () => {
    const { baseUrl, apiKey, model, enabled } = this.state;
    if (!baseUrl || !model || (!apiKey && !this.state.apiKeyMasked)) {
      toast.error("接口地址、密钥、模型都要填写");
      return;
    }
    this.setState({ saving: true });
    try {
      const c = await saveLocalAiConfig({ enabled, baseUrl, apiKey, model });
      this.setState({
        saving: false,
        apiKey: "",
        apiKeyMasked: c.apiKeyMasked,
        updatedAt: c.updatedAt,
      });
      toast.success("AI 配置已保存");
    } catch (e) {
      this.setState({ saving: false });
      toast.error((e as any)?.response?.data?.error || "保存失败");
    }
  };

  handleTest = async () => {
    const { baseUrl, apiKey, model, apiKeyMasked } = this.state;
    if (!baseUrl || !model || (!apiKey && !apiKeyMasked)) {
      toast.error("请先填写接口地址、模型和密钥（已保存时密钥可留空）");
      return;
    }
    this.setState({ testing: true });
    try {
      // 直接测表单里的值，不必先点「保存配置」
      const r = await pingLocalAi({ baseUrl, apiKey, model });
      this.setState({ testing: false });
      if (r.ok) {
        toast.success("AI 接口连通");
      } else {
        toast.error(r.error || r.detail || "连接失败");
      }
    } catch (e) {
      this.setState({ testing: false });
      toast.error((e as any)?.message || "连接失败");
    }
  };

  handleClear = async () => {
    try {
      await deleteLocalAiConfig();
      this.setState({
        enabled: false,
        baseUrl: "",
        apiKey: "",
        model: "",
        apiKeyMasked: "",
        updatedAt: "",
      });
      toast.success("已清除 AI 配置");
    } catch (e) {
      toast.error("清除失败");
    }
  };

  render() {
    const s = this.state;
    return (
      <div className="sj-ai">
        <label className="sj-ai-switch">
          <input
            type="checkbox"
            checked={s.enabled}
            onChange={(e) => this.setState({ enabled: e.target.checked })}
          />
          <span>
            启用自定义 AI
            <em>
              {s.enabled
                ? "划词翻译、AI 词典与助手都走下面的接口"
                : "关闭时使用内置服务"}
              {s.updatedAt
                ? ` · 上次保存 ${new Date(s.updatedAt).toLocaleString()}`
                : ""}
            </em>
          </span>
        </label>

        <div className="sj-ai-grid">
          <div className="full">
            <label>接口地址</label>
            <input
              className="sj-input"
              placeholder="https://api.deepseek.com/v1"
              spellCheck={false}
              value={s.baseUrl}
              onChange={(e) => this.setState({ baseUrl: e.target.value })}
            />
          </div>
          <div>
            <label>密钥 API Key</label>
            <input
              className="sj-input"
              type="password"
              placeholder={
                s.apiKeyMasked
                  ? `已保存 ${s.apiKeyMasked}，留空则不修改`
                  : "sk-..."
              }
              value={s.apiKey}
              onChange={(e) => this.setState({ apiKey: e.target.value })}
            />
          </div>
          <div>
            <label>模型</label>
            <input
              className="sj-input"
              placeholder="deepseek-chat / qwen-plus / gpt-4o-mini"
              spellCheck={false}
              value={s.model}
              onChange={(e) => this.setState({ model: e.target.value })}
            />
          </div>
        </div>

        <div className="sj-me-actions" style={{ marginTop: 14 }}>
          <button className="sj-btn primary" onClick={this.handleSave} disabled={s.saving}>
            {s.saving ? "保存中…" : "保存配置"}
          </button>
          <button className="sj-btn" onClick={this.handleTest} disabled={s.testing}>
            {s.testing ? "测试中…" : "测试连接"}
          </button>
          <button className="sj-btn ghost" onClick={this.handleClear}>
            清除
          </button>
        </div>
      </div>
    );
  }
}
