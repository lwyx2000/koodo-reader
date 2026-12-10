import EbookPage from "../containers/library/EbookPage";
import PhysicalPage from "../containers/library/PhysicalPage";
import RecycleBinPage from "../containers/library/RecycleBinPage";
import StatsPage from "../containers/library/StatsPage";
import KindlePage from "../containers/library/KindlePage";
import GuidePage from "../containers/library/GuidePage";
import MePage from "../containers/library/MePage";
import LoadingPage from "../containers/loadingPage";

// 与手机 App 一一对应：电子书 / 实体书 / 汇总 / 我的。
// /manager/home 与 /manager/empty 是原项目的入口，统一指向电子书，避免旧跳转落空。
export const routes = [
  { path: "/manager/ebooks", component: EbookPage },
  { path: "/manager/physical", component: PhysicalPage },
  { path: "/manager/recycle", component: RecycleBinPage },
  { path: "/manager/trash", component: RecycleBinPage },
  { path: "/manager/summary", component: StatsPage },
  { path: "/manager/kindle", component: KindlePage },
  { path: "/manager/guide", component: GuidePage },
  { path: "/manager/me", component: MePage },
  { path: "/manager/home", component: EbookPage },
  { path: "/manager/empty", component: EbookPage },
  { path: "/manager/loading", component: LoadingPage },
];
