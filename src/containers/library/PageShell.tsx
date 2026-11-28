import React, { useEffect } from "react";
import { connect } from "react-redux";
import { stateType } from "../../store";
import "./library.css";

interface Props {
  title: string;
  sub?: React.ReactNode;
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
  filters?: React.ReactNode;
  isCollapsed?: boolean;
  children: React.ReactNode;
}

const PageShell: React.FC<Props> = ({
  title,
  sub,
  actions,
  toolbar,
  filters,
  isCollapsed,
  children,
}) => {
  useEffect(() => {
    // 书库页面自带标题与搜索，隐藏原项目顶栏，避免两套交互打架
    document.body.classList.add("sj-focus");
    return () => document.body.classList.remove("sj-focus");
  }, []);

  return (
    <div className={isCollapsed ? "sj-page is-collapsed" : "sj-page"}>
      <div className="sj-scroll">
        <div className="sj-head">
          <div className="sj-head-row">
            <div className="sj-title">
              <h2>{title}</h2>
              {sub ? <span className="sj-sub">{sub}</span> : null}
            </div>
            {actions ? <div className="sj-head-actions">{actions}</div> : null}
          </div>
        </div>
        {toolbar ? <div className="sj-toolbar">{toolbar}</div> : null}
        {filters}
        {children}
      </div>
    </div>
  );
};

const mapStateToProps = (state: stateType) => ({
  isCollapsed: state.sidebar.isCollapsed,
});

export default (connect(mapStateToProps)(
  PageShell as any
) as unknown) as React.FC<Props>;
