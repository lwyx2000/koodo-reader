import React from "react";
import { useHistory } from "react-router-dom";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import { appDownloadUrl, getApiBase } from "../../services/libraryApi";

const CHAPTERS = [
  { id: "guide-basic", label: "书库怎么工作" },
  { id: "guide-import", label: "导入电子书" },
  { id: "guide-meta", label: "封面与信息" },
  { id: "guide-series", label: "套装书与系列" },
  { id: "guide-physical", label: "实体书" },
  { id: "guide-kindle", label: "Kindle 阅读" },
  { id: "guide-app", label: "手机 App" },
  { id: "guide-faq", label: "常见问题" },
];

function opdsUrl() {
  return getApiBase().replace(/\/api$/, "").replace(/\/+$/, "") + "/opds";
}

const FORMATS = [
  "EPUB",
  "PDF",
  "MOBI",
  "AZW3",
  "AZW",
  "TXT",
  "FB2",
  "CBZ",
  "CBR",
  "MD",
  "DOCX",
  "HTML",
];

const FAQ = [
  {
    q: "刚在电脑上导入的书，手机上看不到？",
    a: "App 首页下拉刷新一次，或者退出重进。书库是同一份数据，不是两份各自同步，正常情况下刷新就会出现。",
  },
  {
    q: "封面配错了，配成了另一本书？",
    a: "先看详情里的作者对不对。自动匹配会做作者校验，但同名书仍有误判可能。信息不对的，在详情里手动改书名或作者，再点「同步封面信息」只补空白字段。查不到正式封面的笔记、自印本，宁可留空也不会硬套别的书。",
  },
  {
    q: "导入时提示「已存在，跳过」？",
    a: "判重看的是书名加文件大小，或者 ISBN。说明库里已经有同一本。先去搜一下书名确认，确实想重导就先把旧的那条删掉。",
  },
  {
    q: "换了路由器 / 换了网络就连不上？",
    a: "服务器 IP 变了，各端都要跟着改。电脑在「我的」里改书库地址并测试连接；App 在设置里改服务器地址；Kindle 的 OPDS 目录地址也要重新填。",
  },
  {
    q: "删掉一本书，服务器上的文件会没吗？",
    a: "不会。删除只是把书从书架移除（软删除），文件仍留在服务器目录里，误删可以找回记录。真要清理空间，需要到服务器上手动删文件。",
  },
  {
    q: "阅读进度怎么同步的？",
    a: "阅读器翻页时把位置上报到书库，换设备打开同一本书会从上次的位置继续。进度也会显示在汇总页的「继续阅读」里。",
  },
];

export default function GuidePage() {
  const history = useHistory();
  const api = getApiBase();
  const opds = opdsUrl();
  const apk = appDownloadUrl();

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label}已复制`);
    } catch (e) {
      toast.error("复制失败，请手动选中复制");
    }
  };

  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <PageShell
      title="使用说明"
      sub="书库、导入、封面、系列与多端阅读，一页看完"
      actions={
        <button
          className="sj-btn ghost"
          onClick={() => history.push("/manager/ebooks")}
        >
          回到书架
        </button>
      }
    >
      <div className="sj-guide">
        <div className="sj-guide-nav">
          {CHAPTERS.map((c) => (
            <button key={c.id} onClick={() => jump(c.id)}>
              {c.label}
            </button>
          ))}
        </div>

        <section className="sj-guide-card" id="guide-basic">
          <h3>
            <span className="sj-guide-n">1</span>
            书库怎么工作
          </h3>
          <p className="sj-hint">
            搞清这三句，后面的都不用记。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">一</span>
              <div>
                <strong>书只有一份，放在服务器上</strong>
                <span>
                  电脑网页、手机 App、Kindle 连的都是同一份书库，不是各自存一份再同步。所以在任何一端导入、改信息、标状态，其它端刷新就能看到。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">二</span>
              <div>
                <strong>文件也是传到服务器</strong>
                <span>
                  导入电子书时文件会上传到服务器目录，不占手机空间。手机换机、清缓存都不影响书库，只要服务器还在。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">三</span>
              <div>
                <strong>地址变了要跟着改</strong>
                <span>
                  书库地址是局域网 IP，换路由器或换网段就会变。改地址的入口在「我的」，Kindle 的 OPDS 地址要单独重填。
                </span>
              </div>
            </li>
          </ol>

          <div className="sj-guide-addr">
            <div className="sj-guide-addr-row">
              <span>书库接口</span>
              <code>{api}</code>
              <button className="sj-btn ghost" onClick={() => copy(api, "书库地址")}>
                复制
              </button>
            </div>
            <div className="sj-guide-addr-row">
              <span>OPDS 目录</span>
              <code>{opds}</code>
              <button className="sj-btn ghost" onClick={() => copy(opds, "OPDS 地址")}>
                复制
              </button>
            </div>
            <div className="sj-guide-addr-row">
              <span>App 安装包</span>
              <code>{apk}</code>
              <button className="sj-btn ghost" onClick={() => copy(apk, "下载地址")}>
                复制
              </button>
            </div>
          </div>
        </section>

        <section className="sj-guide-card" id="guide-import">
          <h3>
            <span className="sj-guide-n">2</span>
            导入电子书
          </h3>
          <p className="sj-hint">
            电脑上可以一次导入很多本，手机上适合一本一本加。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">1</span>
              <div>
                <strong>电脑：批量导入</strong>
                <span>
                  电子书页右上角「批量导入」，把文件拖进弹窗，或者点一下选择文件（按住 Ctrl 可多选）。拖拽和点选效果一样，拖拽适合一次从文件夹里抓一批。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">2</span>
              <div>
                <strong>先核对，再开始</strong>
                <span>
                  文件会先进待导入列表，显示文件名和大小，不想要的可以点 × 移出。确认后点「开始导入」，每本书依次走：查重 → 上传 → 补书名封面。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">3</span>
              <div>
                <strong>导入过程中别关页面</strong>
                <span>
                  进度条走完会自动汇总结果：成功几本、已存在几本、失败几本、自动归入系列几本。中断了重来即可，已经导进去的会被判重跳过。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">4</span>
              <div>
                <strong>手机：导入单本</strong>
                <span>
                  App 里选文件导入，会显示进度遮罩，传完自动关闭。断网时会先排队，联网后继续上传。
                </span>
              </div>
            </li>
          </ol>
          <div className="sj-guide-tags">
            <span className="sj-guide-tags-label">支持格式</span>
            {FORMATS.map((f) => (
              <span className="sj-badge fmt" key={f}>
                {f}
              </span>
            ))}
          </div>
          <p className="sj-hint" style={{ marginTop: 12, marginBottom: 0 }}>
            判重规则：书名相同且文件大小相同，或者 ISBN 相同，就认为是同一本，直接跳过。
          </p>
        </section>

        <section className="sj-guide-card" id="guide-meta">
          <h3>
            <span className="sj-guide-n">3</span>
            封面与信息
          </h3>
          <p className="sj-hint">
            书名、作者、出版社、封面大多是自动补的，规则很简单：能读到就不查，要查就查准。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">1</span>
              <div>
                <strong>EPUB 先读文件内嵌</strong>
                <span>
                  EPUB 自带的封面和元数据最准，优先用文件里的，不再联网。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">2</span>
              <div>
                <strong>其它格式按书名联网查</strong>
                <span>
                  PDF、MOBI、TXT 这些没有标准元数据，按书名去豆瓣联想和书名检索里找，再用作者做校验，防止同名书串封面。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">3</span>
              <div>
                <strong>只补空白，不覆盖已有</strong>
                <span>
                  「同步封面信息」和「批量补封面」都只填空的字段。手动改过的信息不会被自动覆盖，查不到就留空。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">4</span>
              <div>
                <strong>查不到是正常的</strong>
                <span>
                  读书笔记、内部资料、自印本通常没有公开封面，这类书留着素封面比硬套一张别的书封面好认。
                </span>
              </div>
            </li>
          </ol>
        </section>

        <section className="sj-guide-card" id="guide-series">
          <h3>
            <span className="sj-guide-n">4</span>
            套装书与系列
          </h3>
          <p className="sj-hint">
            一套十几册的书不用摊在书架上，归成一个文件夹，点进去看分册。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">1</span>
              <div>
                <strong>同名系列自动折叠</strong>
                <span>
                  系列名相同的书，书架上显示为一个文件夹卡片，标着共几册、缺哪册，点进去按卷次排好。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">2</span>
              <div>
                <strong>新导入的书自动归组</strong>
                <span>
                  导入时会去掉书名里的《》、（全三册）、第 N 卷这些后缀，再和已有系列比对，命中就自动归进去，不用手动整理。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">3</span>
              <div>
                <strong>手动整理</strong>
                <span>
                  点「整理」进入多选，勾好几本后「归入系列」，可以选已有系列，也可以新建一个。详情里也能直接填系列名。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">4</span>
              <div>
                <strong>自动识别套装</strong>
                <span>
                  「自动识别套装」会按书名和作者找同一套的书，只给建议，勾选确认后才真的归组，不会偷偷改数据。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">5</span>
              <div>
                <strong>想拆开也简单</strong>
                <span>
                  把某本的系列名清空，它就从文件夹里出来。清空后也不会被自动识别塞回去。
                </span>
              </div>
            </li>
          </ol>
        </section>

        <section className="sj-guide-card" id="guide-physical">
          <h3>
            <span className="sj-guide-n">5</span>
            实体书
          </h3>
          <p className="sj-hint">
            实体书不存文件，只记书目和阅读状态，用来管「手上有什么、读到哪」。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">1</span>
              <div>
                <strong>补录信息</strong>
                <span>
                  填书名，能填 ISBN 就填，点查询会自动带出作者、出版社、页数和封面，再保存。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">2</span>
              <div>
                <strong>手机上扫码</strong>
                <span>
                  App 里可以直接扫书背条码，按 ISBN 入库，比手输快。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">3</span>
              <div>
                <strong>标状态和标签</strong>
                <span>
                  想读 / 在读 / 已读随手标，标签可以按书架、主题、借出对象来打，筛选用得上。
                </span>
              </div>
            </li>
          </ol>
        </section>

        <section className="sj-guide-card" id="guide-kindle">
          <h3>
            <span className="sj-guide-n">6</span>
            Kindle 阅读
          </h3>
          <p className="sj-hint">
            Kindle 上装 KOReader，用 OPDS 直连书库，不用邮箱推送，也不用数据线。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">1</span>
              <div>
                <strong>书库开 OPDS 目录</strong>
                <span>
                  书库自带 OPDS，能列出全部电子书、最近添加、正在阅读、按作者、按标签，还能搜索。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">2</span>
              <div>
                <strong>在 KOReader 里加目录</strong>
                <span>
                  打开 KOReader 的 OPDS 书目，新建目录，地址填上面那条 OPDS 地址，用户名密码留空。完整步骤在 Kindle 页里。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">3</span>
              <div>
                <strong>下载后离线可读</strong>
                <span>
                  点一本书会先下载到本地再打开，之后不联网也能看；找新书、看封面才需要联网。
                </span>
              </div>
            </li>
          </ol>
          <div className="sj-guide-actions">
            <button
              className="sj-btn"
              onClick={() => history.push("/manager/kindle")}
            >
              打开 Kindle 阅读页
            </button>
          </div>
        </section>

        <section className="sj-guide-card" id="guide-app">
          <h3>
            <span className="sj-guide-n">7</span>
            手机 App
          </h3>
          <p className="sj-hint">
            App 和电脑是同一个书库，装一次就够，功能各有侧重。
          </p>
          <ol className="sj-kindle-steps">
            <li>
              <span className="sj-kindle-n">1</span>
              <div>
                <strong>下载安装</strong>
                <span>
                  手机浏览器打开上面的 App 安装包地址，下载后允许安装未知来源应用。电脑上下载再传到手机也可以。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">2</span>
              <div>
                <strong>覆盖升级不会丢数据</strong>
                <span>
                  新版 APK 签名与旧版一致，直接安装会覆盖升级，书库和阅读进度都在服务器上，不受影响。
                </span>
              </div>
            </li>
            <li>
              <span className="sj-kindle-n">3</span>
              <div>
                <strong>App 上更适合做的事</strong>
                <span>
                  扫码入库、随手导入一本、床上接着读、标状态。批量导入和整理系列还是在电脑上顺手。
                </span>
              </div>
            </li>
          </ol>
          <div className="sj-guide-actions">
            <a className="sj-btn primary" href={apk} target="_blank" rel="noreferrer">
              下载 App
            </a>
            <button
              className="sj-btn ghost"
              onClick={() => history.push("/manager/me")}
            >
              去「我的」改地址
            </button>
          </div>
        </section>

        <section className="sj-guide-card" id="guide-faq">
          <h3>
            <span className="sj-guide-n">8</span>
            常见问题
          </h3>
          <div className="sj-guide-faq">
            {FAQ.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
    </PageShell>
  );
}
