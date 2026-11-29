// Local OpenAI-compatible AI provider (configured in Settings → Plugins).
// When enabled, AI dictionary / translation / assistant use this instead of koodoreader.com.
import axios from "axios";

const BASE = ""; // same origin; nginx proxies /api to the node backend

export interface LocalAiConfig {
  enabled: boolean;
  baseUrl: string;
  apiKeyMasked: string;
  model: string;
  updatedAt: string;
}

export async function getLocalAiConfig(): Promise<LocalAiConfig> {
  const res = await axios.get(BASE + "/api/ai/config");
  return res.data;
}

export async function saveLocalAiConfig(payload: {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}): Promise<LocalAiConfig> {
  const res = await axios.post(BASE + "/api/ai/config", payload);
  return res.data;
}

export async function deleteLocalAiConfig(): Promise<void> {
  await axios.delete(BASE + "/api/ai/config");
}

// 传表单内容可直接测未保存的配置；留空的字段由服务端回退到已保存配置。
export async function pingLocalAi(payload?: {
  baseUrl: string;
  apiKey: string;
  model: string;
}): Promise<{ ok: boolean; detail?: string; error?: string }> {
  try {
    const res = await axios.post(BASE + "/api/ai/ping", payload || {});
    return res.data;
  } catch (e) {
    return { ok: false, error: e?.response?.data?.error || e?.message || String(e) };
  }
}

// Non-streaming helper used by dictionary (expects plain text).
export async function localAiText(prompt: string, system: string): Promise<string> {
  const res = await axios.post(
    BASE + "/api/ai/chat",
    { prompt, system, stream: false },
    { timeout: 130000 }
  );
  return res.data?.text || "";
}

// Streaming helper used by translation / assistant.
// onChunk(text) is called for each delta; onDone() once at the end.
export async function localAiStream(
  prompt: string,
  system: string,
  onChunk: (text: string) => void,
  onDone?: () => void
): Promise<void> {
  const response = await fetch(BASE + "/api/ai/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, system, stream: true })
  });
  if (!response.ok) {
    let msg = "AI request failed";
    try {
      const j = await response.json();
      msg = j.error || msg;
    } catch (e) { /* ignore */ }
    throw new Error(msg);
  }
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      try {
        const obj = JSON.parse(data);
        if (obj.done) {
          if (onDone) onDone();
        } else if (obj.text) {
          onChunk(obj.text);
        }
      } catch (e) { /* ignore malformed */ }
    }
  }
  if (onDone) onDone();
}
