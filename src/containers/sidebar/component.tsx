import React from "react";
import "./sidebar.css";
import { sideMenu } from "../../constants/sideMenu";
import { SidebarProps, SidebarState } from "./interface";
import { withRouter } from "react-router-dom";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";

const ROUTE_MAP: Record<string, string> = {
  home: "ebooks",
  shelf: "ebooks",
  favorite: "ebooks",
  note: "ebooks",
  digest: "ebooks",
  trash: "recycle",
  empty: "ebooks",
  ebooks: "ebooks",
  physical: "physical",
  recycle: "recycle",
  summary: "summary",
  kindle: "kindle",
  guide: "guide",
  me: "me",
};

class Sidebar extends React.Component<SidebarProps, SidebarState> {
  constructor(props: SidebarProps) {
    super(props);
    this.state = {
      mode: "ebooks",
      hoverMode: "",
      hoverShelfTitle: "",
      isCollpaseShelf: true,
      isOpenDelete: false,
      shelfTitle: "",
      isCollapsed:
        ConfigService.getReaderConfig("isCollapsed") === "yes" || false,
    };
  }
  componentDidMount() {
    const last = document.URL.split("/").reverse()[0];
    const mode = ROUTE_MAP[last] || "ebooks";
    this.setState({ mode });
    this.props.handleMode(mode);
  }
  // 页面内程序化跳转（汇总页「书库体检」→ 电子书筛选）时同步菜单高亮，
  // 浏览器前进 / 后退也走这里，否则左侧会一直停在旧菜单上。
  componentDidUpdate(prevProps: SidebarProps) {
    const path = this.props.location?.pathname || "";
    if (path === (prevProps.location?.pathname || "")) return;
    const last = path.split("/").filter(Boolean).pop() || "";
    const mode = ROUTE_MAP[last] || "ebooks";
    if (mode !== this.state.mode) {
      this.setState({ mode });
      this.props.handleMode(mode);
    }
  }
  handleSidebar = (mode: string) => {
    this.setState({ mode });
    this.props.handleSelectBook(false);
    this.props.handleSearch(false);
    this.props.handleSortDisplay(false);
    this.props.handleMode(mode);
    this.props.history.push(`/manager/${mode}`);
  };
  handleCollapse = (isCollapsed: boolean) => {
    this.setState({ isCollapsed });
    this.props.handleCollapse(isCollapsed);
    ConfigService.setReaderConfig("isCollapsed", isCollapsed ? "yes" : "no");
  };
  render() {
    const renderSideMenu = () =>
      sideMenu.map((item) => {
        const active = this.props.mode === item.mode;
        return (
          <li
            key={item.mode}
            className={active ? "active side-menu-item" : "side-menu-item"}
            id={`sidebar-${item.icon}`}
            onClick={() => this.handleSidebar(item.mode)}
            onMouseEnter={() => this.setState({ hoverMode: item.mode })}
            onMouseLeave={() => this.setState({ hoverMode: "" })}
            style={this.state.isCollapsed ? { width: 40, marginLeft: 15 } : {}}
          >
            {active ? <div className="side-menu-selector-container" /> : null}
            {this.state.hoverMode === item.mode ? (
              <div className="side-menu-hover-container" />
            ) : null}
            <div
              className={
                active
                  ? "side-menu-selector active-selector"
                  : "side-menu-selector "
              }
            >
              <div
                className="side-menu-icon"
                style={this.state.isCollapsed ? {} : { marginLeft: "38px" }}
              >
                <span
                  className={
                    active
                      ? `icon-${item.icon}  active-icon`
                      : `icon-${item.icon}`
                  }
                  style={
                    this.state.isCollapsed
                      ? { position: "relative", marginLeft: "-9px" }
                      : {}
                  }
                />
              </div>
              <span
                style={
                  this.state.isCollapsed
                    ? { display: "none", width: "70%" }
                    : { width: "60%" }
                }
              >
                {this.props.t(item.name)}
              </span>
            </div>
          </li>
        );
      });

    return (
      <div className="sidebar">
        <div
          className="sidebar-list-icon"
          onClick={() => this.handleCollapse(!this.state.isCollapsed)}
        >
          <span className="icon-menu sidebar-list" />
        </div>

        <div
          className={this.state.isCollapsed ? "sj-brand mini" : "sj-brand"}
          onClick={() => this.handleSidebar("ebooks")}
        >
          <span className="sj-brand-mark">拾</span>
          {this.state.isCollapsed ? null : (
            <span className="sj-brand-text">
              卷
              <em>SHIJUAN</em>
            </span>
          )}
        </div>

        <div
          className="side-menu-container-parent"
          style={this.state.isCollapsed ? { width: "70px" } : {}}
        >
          <ul className="side-menu-container">{renderSideMenu()}</ul>
          {!this.state.isCollapsed && (
            <div className="sj-side-note">
              个人书房 · 电子书与实体书
              <br />
              电脑与手机同一份书库
            </div>
          )}
        </div>
      </div>
    );
  }
}

export default withRouter(Sidebar as any);
