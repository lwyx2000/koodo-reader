import React from "react";
import { Trans } from "react-i18next";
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

// AI provider settings shown at the top of the Plugins tab.
// API key is posted to our own backend and kept in a host file (mode 0600),
// never in browser localStorage and never exposed back to the page.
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
        // Backend may be an older image without AI routes; keep form usable.
      });
  }

  handleSave = async () => {
    const { baseUrl, apiKey, model, enabled } = this.state;
    if (!baseUrl || !model || (!apiKey && !this.state.apiKeyMasked)) {
      toast.error("Base URL, API key and model are required");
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
      toast.success("AI settings saved");
    } catch (e: any) {
      this.setState({ saving: false });
      toast.error(e?.response?.data?.error || "Save failed");
    }
  };

  handleTest = async () => {
    this.setState({ testing: true });
    try {
      const r = await pingLocalAi();
      this.setState({ testing: false });
      if (r.ok) {
        toast.success("AI connection OK");
      } else {
        toast.error(r.detail || r.error || "Connection failed");
      }
    } catch (e: any) {
      this.setState({ testing: false });
      toast.error(e?.message || "Connection failed");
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
      toast.success("AI settings cleared");
    } catch (e) {
      toast.error("Clear failed");
    }
  };

  render() {
    const s = this.state;
    const inputStyle: React.CSSProperties = {
      width: "calc(100% - 20px)",
      padding: "6px 8px",
      margin: "4px 0",
      border: "1px solid #ddd",
      borderRadius: 4,
      boxSizing: "border-box",
    };
    const btnStyle: React.CSSProperties = {
      padding: "5px 10px",
      marginRight: 6,
      cursor: "pointer",
      border: "1px solid #ddd",
      borderRadius: 4,
      background: "#fff",
    };
    return (
      <div style={{ marginBottom: 20, borderBottom: "1px solid #eee", paddingBottom: 14 }}>
        <div className="setting-dialog-new-title" style={{ marginBottom: 6 }}>
          <Trans>AI service (self-hosted / OpenAI-compatible)</Trans>
        </div>
        <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 8 }}>
          {s.enabled ? "AI features use this endpoint." : "AI features use Koodo official service."}
          {s.updatedAt ? " Updated: " + new Date(s.updatedAt).toLocaleString() : ""}
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={s.enabled}
            onChange={(e) => this.setState({ enabled: e.target.checked })}
          />
          <Trans>Use my AI provider for dictionary / translation / assistant</Trans>
        </label>

        <div style={{ fontSize: 12, marginTop: 6 }}>Base URL</div>
        <input
          style={inputStyle}
          placeholder="https://api.openai.com/v1"
          value={s.baseUrl}
          onChange={(e) => this.setState({ baseUrl: e.target.value })}
        />
        <div style={{ fontSize: 12 }}>API Key</div>
        <input
          style={inputStyle}
          type="password"
          placeholder={s.apiKeyMasked ? "Saved: " + s.apiKeyMasked + " (leave empty to keep)" : "sk-..."}
          value={s.apiKey}
          onChange={(e) => this.setState({ apiKey: e.target.value })}
        />
        <div style={{ fontSize: 12 }}>Model</div>
        <input
          style={inputStyle}
          placeholder="gpt-4o-mini / deepseek-chat / qwen-plus"
          value={s.model}
          onChange={(e) => this.setState({ model: e.target.value })}
        />

        <div style={{ marginTop: 8 }}>
          <button style={btnStyle} onClick={this.handleSave} disabled={s.saving}>
            {s.saving ? "Saving..." : "Save"}
          </button>
          <button style={btnStyle} onClick={this.handleTest} disabled={s.testing}>
            {s.testing ? "Testing..." : "Test connection"}
          </button>
          <button style={btnStyle} onClick={this.handleClear}>
            Clear
          </button>
        </div>
      </div>
    );
  }
}
