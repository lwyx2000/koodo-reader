import React from "react";
import { SettingInfoProps, SettingInfoState } from "./interface";
import { Trans } from "react-i18next";
import i18n from "../../../i18n";
import { changeLibrary, changePath } from "../../../utils/file/common";
const isElectron = false;
import _ from "underscore";
import {
  generalSettingList,
  langList,
  searchList,
} from "../../../constants/settingList";
import { themeList } from "../../../constants/themeList";
import toast from "react-hot-toast";
import { openExternalUrl } from "../../../utils/common";
import { getStorageLocation } from "../../../utils/common";
import { ConfigService } from "../../../assets/lib/kookit-extra-browser.min";
import DatabaseService from "../../../utils/storage/databaseService";
import MobileAppSetting from "../../../components/settings/MobileAppSetting";

declare var window: any;
class GeneralSetting extends React.Component<
  SettingInfoProps,
  SettingInfoState
> {
  constructor(props: SettingInfoProps) {
    super(props);
    this.state = {
      isTouch: ConfigService.getReaderConfig("isTouch") === "yes",
      isImportPath: ConfigService.getReaderConfig("isImportPath") === "yes",
      isMergeWord: ConfigService.getReaderConfig("isMergeWord") === "yes",
      isPreventTrigger:
        ConfigService.getReaderConfig("isPreventTrigger") === "yes",
      isAutoFullscreen:
        ConfigService.getReaderConfig("isAutoFullscreen") === "yes",
      isPreventAdd: ConfigService.getReaderConfig("isPreventAdd") === "yes",
      isLemmatizeWord:
        ConfigService.getReaderConfig("isLemmatizeWord") === "yes",
      isOpenBook: ConfigService.getReaderConfig("isOpenBook") === "yes",
      isExpandContent:
        ConfigService.getReaderConfig("isExpandContent") === "yes",
      isDisablePopup: ConfigService.getReaderConfig("isDisablePopup") === "yes",
      isDisableTrashBin:
        ConfigService.getReaderConfig("isDisableTrashBin") === "yes",
      isDeleteShelfBook:
        ConfigService.getReaderConfig("isDeleteShelfBook") === "yes",
      isHideShelfBook:
        ConfigService.getReaderConfig("isHideShelfBook") === "yes",
      isPreventSleep: ConfigService.getReaderConfig("isPreventSleep") === "yes",
      isOpenInMain: ConfigService.getReaderConfig("isOpenInMain") === "yes",
      isDisableUpdate:
        ConfigService.getReaderConfig("isDisableUpdate") === "yes",
      isPrecacheBook: ConfigService.getReaderConfig("isPrecacheBook") === "yes",
      appSkin: ConfigService.getReaderConfig("appSkin"),
      isUseBuiltIn: ConfigService.getReaderConfig("isUseBuiltIn") === "yes",
      isKeepLocal: ConfigService.getReaderConfig("isKeepLocal") === "yes",
      isDisablePDFCover:
        ConfigService.getReaderConfig("isDisablePDFCover") === "yes",
      currentThemeIndex: _.findLastIndex(themeList, {
        name: ConfigService.getReaderConfig("themeColor"),
      }),
      storageLocation: getStorageLocation() || "",
      isAddNew: false,
      settingLogin: "",
      driveConfig: {},
      loginConfig: {},
      serverHealth: null,
      serverStats: null,
      isServerLoading: false,
      tags: [],
      editingTagId: null,
      editingTagName: "",
      editingTagColor: "#3498db",
      settingKeyToDelete: ""
    };
  }
  componentDidMount() {
    this.loadServerInfo();
    this.loadTags();
  }
  handleRest = (_bool: boolean) => {
    toast.success(this.props.t("Change successful"));
  };
  changeLanguage = (lng: string) => {
    i18n.changeLanguage(lng);
    ConfigService.setReaderConfig("lang", lng);
  };
  changeSearch = (searchEngine: string) => {
    ConfigService.setReaderConfig("searchEngine", searchEngine);
  };
  handleJump = (url: string) => {
    openExternalUrl(url);
  };
  handleSetting = (stateName: string) => {
    this.setState({ [stateName]: !this.state[stateName] } as any);
    ConfigService.setReaderConfig(
      stateName,
      this.state[stateName] ? "no" : "yes"
    );
    this.handleRest(this.state[stateName]);
  };
  handleChangeLocation = async () => {
    const { ipcRenderer } = window.require("electron");
    const newPath = await ipcRenderer.invoke("select-path");
    if (!newPath) {
      return;
    }
    let isSuccess = await changePath(newPath);
    if (!isSuccess) {
      toast.error(this.props.t("Change failed"));
      return;
    }
    ConfigService.setItem("storageLocation", newPath);
    this.setState({ storageLocation: newPath });
    toast.success(this.props.t("Change successful"));
    this.props.handleFetchBooks();
  };
  handleSwitchLibrary = async () => {
    const { ipcRenderer } = window.require("electron");
    const newPath = await ipcRenderer.invoke("select-path");
    if (!newPath) {
      return;
    }
    let isSuccess = await changeLibrary(newPath);
    if (!isSuccess) {
      toast.error(this.props.t("Switch failed"));
      return;
    }
    ConfigService.setItem("storageLocation", newPath);
    this.setState({ storageLocation: newPath });
    toast.success(this.props.t("Switch successful"));
    this.props.handleFetchBooks();
  };
  handleMergeWord = () => {
    if (this.state.isOpenInMain && !this.state.isMergeWord) {
      toast(this.props.t("Please turn off open books in the main window"));
      return;
    }
    if (this.state.isAutoFullscreen && !this.state.isMergeWord) {
      toast(this.props.t("Please turn off auto open book in full screen"));
      return;
    }
    this.handleSetting("isMergeWord");
    if (ConfigService.getReaderConfig("isMergeWord") === "yes") {
      ConfigService.setReaderConfig("isHideBackground", "yes");
    }
  };
  handleOpenInMain = () => {
    if (this.state.isMergeWord && !this.state.isOpenInMain) {
      toast(this.props.t("Please turn off merge with word first"));
      return;
    }
    this.handleSetting("isOpenInMain");
  };
  loadServerInfo = async () => {
    this.setState({ isServerLoading: true });
    const [health, stats] = await Promise.all([
      DatabaseService.getHealth(),
      DatabaseService.getStats()
    ]);
    this.setState({
      serverHealth: health,
      serverStats: stats,
      isServerLoading: false
    });
  };
  loadTags = async () => {
    const tags = await DatabaseService.getTags();
    this.setState({ tags });
  };
  handleEditTag = (tag: any) => {
    this.setState({
      editingTagId: tag.id,
      editingTagName: tag.name,
      editingTagColor: tag.color || "#3498db"
    });
  };
  handleCancelEditTag = () => {
    this.setState({
      editingTagId: null,
      editingTagName: "",
      editingTagColor: "#3498db"
    });
  };
  handleSaveTag = async () => {
    if (!this.state.editingTagId) {
      return;
    }
    const result = await DatabaseService.updateTag(this.state.editingTagId, {
      name: this.state.editingTagName,
      color: this.state.editingTagColor
    });
    if (result) {
      toast.success(this.props.t("Edition successful"));
      this.handleCancelEditTag();
      this.loadTags();
    } else {
      toast.error(this.props.t("Change failed"));
    }
  };
  handleDeleteSetting = async () => {
    const key = this.state.settingKeyToDelete.trim();
    if (!key) {
      return;
    }
    const success = await DatabaseService.deleteSetting(key);
    if (success) {
      toast.success(this.props.t("Deletion successful"));
      this.setState({ settingKeyToDelete: "" });
    } else {
      toast.error(this.props.t("Delete failed"));
    }
  };
  renderSwitchOption = (optionList: any[]) => {
    return optionList.map((item) => {
      return (
        <div
          style={item.isElectron ? (isElectron ? {} : { display: "none" }) : {}}
          key={item.propName}
        >
          <div className="setting-dialog-new-title" key={item.title}>
            <span style={{ width: "calc(100% - 100px)" }}>
              <Trans>{item.title}</Trans>
            </span>

            <span
              className="single-control-switch"
              onClick={() => {
                switch (item.propName) {
                  case "isMergeWord":
                    this.handleMergeWord();
                    break;
                  case "isOpenInMain":
                    this.handleOpenInMain();
                    break;
                  default:
                    this.handleSetting(item.propName);
                    break;
                }
              }}
              style={this.state[item.propName] ? {} : { opacity: 0.6 }}
            >
              <span
                className="single-control-button"
                style={
                  this.state[item.propName]
                    ? {
                        transform: "translateX(20px)",
                        transition: "transform 0.5s ease",
                      }
                    : {
                        transform: "translateX(0px)",
                        transition: "transform 0.5s ease",
                      }
                }
              ></span>
            </span>
          </div>
          <p className="setting-option-subtitle">
            <Trans>{item.desc}</Trans>
          </p>
        </div>
      );
    });
  };
  render() {
    return (
      <>
        <MobileAppSetting />
        {this.renderSwitchOption(generalSettingList)}

        {isElectron && (
          <>
            <div className="setting-dialog-new-title">
              <Trans>Change storage location</Trans>

              <span
                className="change-location-button"
                onClick={() => {
                  this.handleChangeLocation();
                }}
              >
                <Trans>Select</Trans>
              </span>
            </div>
            <p className="setting-option-subtitle">
              <Trans>
                {
                  "Modify the storage location of the library, and the library will be moved to the new location. Please ensure that the new folder is empty"
                }
              </Trans>
            </p>
            <div className="setting-dialog-location-title">
              {this.state.storageLocation}
            </div>
          </>
        )}
        {isElectron && (
          <>
            <div className="setting-dialog-new-title">
              <Trans>Switch Library</Trans>

              <span
                className="change-location-button"
                onClick={() => {
                  this.handleSwitchLibrary();
                }}
              >
                <Trans>Select</Trans>
              </span>
            </div>
            <p className="setting-option-subtitle">
              <Trans>
                {
                  "Switch between multiple libraries without affecting the original library. For multi-device synchronization in the free version, please refer to the documentation"
                }
              </Trans>
            </p>
            <div className="setting-dialog-location-title">
              {this.state.storageLocation}
            </div>
          </>
        )}

        <div className="setting-dialog-new-title">
          <Trans>Language</Trans>
          <select
            name=""
            className="lang-setting-dropdown"
            onChange={(event) => {
              this.changeLanguage(event.target.value);
            }}
          >
            {langList.map((item) => (
              <option
                value={item.value}
                key={item.value}
                className="lang-setting-option"
                selected={
                  item.value === (ConfigService.getReaderConfig("lang") || "zhCN")
                    ? true
                    : false
                }
              >
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="setting-dialog-new-title">
          <Trans>Default search engine</Trans>
          <select
            name=""
            className="lang-setting-dropdown"
            onChange={(event) => {
              this.changeSearch(event.target.value);
            }}
          >
            {searchList.map((item) => (
              <option
                value={item.value}
                key={item.value}
                className="lang-setting-option"
                selected={
                  item.value ===
                  (ConfigService.getReaderConfig("searchEngine") ||
                    (navigator.language === "zh-CN" ? "baidu" : "google"))
                    ? true
                    : false
                }
              >
                {this.props.t(item.label)}
              </option>
            ))}
          </select>
        </div>
        <div className="setting-dialog-new-title">
          <Trans>Server status</Trans>
          <span
            className="change-location-button"
            onClick={() => {
              this.loadServerInfo();
            }}
          >
            <Trans>Refresh</Trans>
          </span>
        </div>
        <div className="setting-option-subtitle">
          {this.state.isServerLoading
            ? "..."
            : this.state.serverHealth
            ? `${this.state.serverHealth.status || "OK"}`
            : this.props.t("Empty")}
        </div>
        {this.state.serverStats ? (
          <div className="server-stats-grid">
            <div className="server-stats-item">
              <Trans>Books</Trans>: {this.state.serverStats.total_books}
            </div>
            <div className="server-stats-item">
              <Trans>Notes</Trans>: {this.state.serverStats.total_notes}
            </div>
            <div className="server-stats-item">
              <Trans>Bookmarks</Trans>: {this.state.serverStats.total_bookmarks}
            </div>
          </div>
        ) : null}
        <div className="setting-dialog-new-title">
          <Trans>Book tags</Trans>
          <span
            className="change-location-button"
            onClick={() => {
              this.loadTags();
            }}
          >
            <Trans>Refresh</Trans>
          </span>
        </div>
        <div className="server-tags-list">
          {this.state.tags.map((tag: any) => (
            <div className="server-tag-row" key={tag.id}>
              {this.state.editingTagId === tag.id ? (
                <>
                  <input
                    className="server-tag-input"
                    value={this.state.editingTagName}
                    onChange={(event) => {
                      this.setState({ editingTagName: event.target.value });
                    }}
                  />
                  <input
                    className="server-tag-color"
                    type="color"
                    value={this.state.editingTagColor}
                    onChange={(event) => {
                      this.setState({ editingTagColor: event.target.value });
                    }}
                  />
                  <div
                    className="note-filter-button"
                    onClick={this.handleSaveTag}
                  >
                    <Trans>Confirm</Trans>
                  </div>
                  <div
                    className="note-filter-button secondary"
                    onClick={this.handleCancelEditTag}
                  >
                    <Trans>Cancel</Trans>
                  </div>
                </>
              ) : (
                <>
                  <div className="server-tag-name">{tag.name}</div>
                  <div
                    className="server-tag-color-preview"
                    style={{ backgroundColor: tag.color || "#3498db" }}
                  ></div>
                  <div
                    className="note-filter-button"
                    onClick={() => {
                      this.handleEditTag(tag);
                    }}
                  >
                    <Trans>Edit</Trans>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="setting-dialog-new-title">
          <Trans>Delete setting</Trans>
        </div>
        <div className="setting-delete-row">
          <input
            className="setting-delete-input"
            value={this.state.settingKeyToDelete}
            onChange={(event) => {
              this.setState({ settingKeyToDelete: event.target.value });
            }}
            placeholder={this.props.t("Setting key")}
          />
          <div
            className="note-filter-button"
            onClick={this.handleDeleteSetting}
          >
            <Trans>Delete</Trans>
          </div>
        </div>
      </>
    );
  }
}

export default GeneralSetting;
