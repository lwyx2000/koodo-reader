import React from "react";
import "./background.css";
import { BackgroundProps, BackgroundState } from "./interface";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import { getPageWidth } from "../../utils/common";

/**
 * 阅读页底板：一块纯色面板。
 * 原来的书脊描边与纸张渐变全部去掉，
 * 位置与宽度仍跟随 getPageWidth，保证和 iframe 正文对齐。
 */
class Background extends React.Component<BackgroundProps, BackgroundState> {
  constructor(props: any) {
    super(props);
    this.state = {
      isSingle: this.props.readerMode !== "double",
      scale: ConfigService.getReaderConfig("scale") || 1,
      margin: parseInt(ConfigService.getReaderConfig("margin")) || 0,
      pageOffset: "",
      pageWidth: "",
    };
  }
  componentDidMount() {
    this.setState(
      getPageWidth(
        this.props.readerMode,
        this.state.scale,
        this.state.margin,
        this.props.isNavLocked
      )
    );
  }

  render() {
    return (
      <div
        className="sj-reader-page"
        style={{
          left: this.state.pageOffset,
          width: `calc(${this.state.pageWidth} + 96px)`,
        }}
      />
    );
  }
}

export default Background;
