import React, { useState } from "react";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import { getApiBase } from "../../services/libraryApi";

// OPDS 地址跟随「我的」页里设置的书库地址推导，换服务器 IP 不用改代码
function opdsUrl() {
  return getApiBase().replace(/\/api$/, "").replace(/\/+$/, "") + "/opds";
}

const STEPS = [
  {
    n: 1,
    title: "确认 Kindle 已装 KOReader",
    body: "破解后的 Kindle 通常自带 KOReader。打开任意一本 epub，如果阅读界面是 KOReader 的样式，就已经装好了——打开 epub 就是它的入口，不用再找桌面图标。",
  },
  {
    n: 2,
    title: "连上同一个 WiFi",
    body: "Kindle 和书库服务器必须在同一个局域网。OPDS 是内网地址，出门在外连不上，不影响已经下载到本地的书阅读。",
  },
  {
    n: 3,
    title: "打开 OPDS 书目",
    body: "在 KOReader 文件浏览主界面（不要打开书）：2023 版点右上角菜单 → OPDS 书目；新版点顶部中间的 KOREADER 标志 → 放大镜 → 底部 OPDS Catalog。",
  },
  {
    n: 4,
    title: "添加书库目录",
    body: "点左上角 + 号（或菜单 → 添加目录），名称随便填（如「我的书库」），地址填下方 OPDS 地址，用户名密码留空，保存。",
  },
  {
    n: 5,
    title: "开始看书",
    body: "点进刚添加的书库，能看到「全部电子书 / 最近添加 / 正在阅读 / 按作者 / 按标签」就成了。点书会下载到本地再打开，之后离线也能看。",
  },
];

const QA = [
  {
    q: "要不要在 Kindle 里新建文件夹？",
    a: "不用。OPDS 是 KOReader 的在线书库功能，不是 Kindle 文件系统里的目录，建文件夹是找不到的。",
  },
  {
    q: "需要一直联网吗？",
    a: "找书、搜索、看封面、下载新书要联网；书下载到本地后阅读不需要网络。",
  },
  {
    q: "地址末尾的 /opds 能省吗？",
    a: "不能。只填 IP 和端口会连不上，必须以 /opds 结尾。",
  },
  {
    q: "连不上怎么办？",
    a: "先确认 Kindle 和服务器在同一 WiFi、地址末尾有 /opds；再到「我的」页测试书库连接是否正常。",
  },
];

export default function KindlePage() {
  const [url, setUrl] = useState(opdsUrl());
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast.success("OPDS 地址已复制");
    } catch (e) {
      toast.error("复制失败，请手动选中地址复制");
    }
  };

  return (
    <PageShell
      title="Kindle 阅读"
      sub="用 KOReader 直连书库，不用邮箱也不用数据线"
      actions={
        <a
          className="sj-btn"
          href={url}
          target="_blank"
          rel="noreferrer"
        >
          测试打开目录
        </a>
      }
    >
      <div className="sj-kindle">
        <div className="sj-me-card wide">
          <h3>OPDS 地址</h3>
          <p className="sj-hint">
            在 KOReader 的 OPDS 书目里「添加目录」时，地址栏填这一条。名称随便起，用户名密码留空。
          </p>
          <div className="sj-kindle-url">
            <code>{url}</code>
            <button className="sj-btn primary" onClick={copy}>
              {copied ? "已复制" : "复制地址"}
            </button>
          </div>
          <p className="sj-hint">
            地址跟随「我的」页里的书库地址自动生成；如果修改了服务器 IP，这里会同步更新。
          </p>
        </div>

        <div className="sj-me-card wide">
          <h3>接入步骤</h3>
          <ol className="sj-kindle-steps">
            {STEPS.map((s) => (
              <li key={s.n}>
                <span className="sj-kindle-n">{s.n}</span>
                <div>
                  <strong>{s.title}</strong>
                  <p>{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="sj-me-card wide">
          <h3>常见问题</h3>
          <div className="sj-kindle-qa">
            {QA.map((item) => (
              <div key={item.q}>
                <strong>{item.q}</strong>
                <p>{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
