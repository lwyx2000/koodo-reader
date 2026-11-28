import React from "react";
import "./navList.css";
import { Trans } from "react-i18next";
import { NavListProps, NavListState } from "./interface";
import DeleteIcon from "../../../components/deleteIcon";
import toast from "react-hot-toast";
import { ConfigService } from "../../../assets/lib/kookit-extra-browser.min";
import { classes, colors, lines } from "../../../constants/themeList";
import DatabaseService from "../../../utils/storage/databaseService";
class NavList extends React.Component<NavListProps, NavListState> {
  constructor(props: NavListProps) {
    super(props);
    this.state = {
      deleteIndex: -1,
      editingBookmarkId: null,
      editingLabel: "",
      editingPercentage: "",
      filterColor: "",
      filterTag: "",
      filteredNotes: null
    };
  }
  componentDidMount(): void {
    this.props.htmlBook.rendition.on("rendered", () => {
      this.handleDisplayBookmark();
    });
  }
  async handleJump(cfi: string) {
    //bookmark redirect
    if (!cfi) {
      toast(this.props.t("Wrong bookmark"));
      return;
    }
    let bookLocation;
    try {
      bookLocation = JSON.parse(cfi) || {};
    } catch (error) {
      bookLocation = {
        cfi: cfi,
      };
    }

    await this.props.htmlBook.rendition.goToPosition(
      JSON.stringify({
        text: bookLocation.text,
        chapterTitle: bookLocation.chapterTitle,
        chapterDocIndex: bookLocation.chapterDocIndex,
        chapterHref: bookLocation.chapterHref,
        count: bookLocation.hasOwnProperty("cfi")
          ? "ignore"
          : bookLocation.count,
        percentage: bookLocation.percentage,
        cfi: bookLocation.cfi,
        page: bookLocation.page,
      })
    );
  }
  handleDisplayBookmark() {
    this.props.handleShowBookmark(false);
    let bookLocation: {
      text: string;
      count: string;
      chapterTitle: string;
      chapterDocIndex: string;
      chapterHref: string;
      percentage: string;
      cfi: string;
    } = ConfigService.getObjectConfig(
      this.props.currentBook.key,
      "recordLocation",
      {}
    );
    this.props.bookmarks.forEach((item) => {
      if (item.cfi === JSON.stringify(bookLocation)) {
        this.props.handleShowBookmark(true);
      }
    });
  }
  handleShowDelete = (index: number) => {
    this.setState({ deleteIndex: index });
  };
  handleOpenEditBookmark = (bookmark: any) => {
    this.setState({
      editingBookmarkId: bookmark.key,
      editingLabel: bookmark.label || "",
      editingPercentage: bookmark.percentage || ""
    });
  };
  handleCloseEditBookmark = () => {
    this.setState({
      editingBookmarkId: null,
      editingLabel: "",
      editingPercentage: ""
    });
  };
  handleSaveEditBookmark = async () => {
    if (!this.state.editingBookmarkId) {
      return;
    }
    const success = await DatabaseService.updateBookmark(
      this.state.editingBookmarkId,
      {
        label: this.state.editingLabel,
        percentage: this.state.editingPercentage
      }
    );
    if (success) {
      toast.success(this.props.t("Edition successful"));
      this.props.handleFetchBookmarks();
      this.handleCloseEditBookmark();
    } else {
      toast.error(this.props.t("Change failed"));
    }
  };
  handleApplyNoteFilter = async () => {
    const colorValue = this.state.filterColor ? parseInt(this.state.filterColor) : undefined;
    const tagValue = this.state.filterTag.trim();
    if (!colorValue && !tagValue) {
      this.setState({ filteredNotes: null });
      return;
    }
    const notes = await DatabaseService.getNotesByBookKey(
      this.props.currentBook.key,
      colorValue,
      tagValue || undefined
    );
    this.setState({ filteredNotes: notes });
  };
  handleResetNoteFilter = () => {
    this.setState({ filterColor: "", filterTag: "", filteredNotes: null });
  };
  convertColorCode = (color: string) => {
    let colorType = color.split("-")[0];
    let colorIndex = parseInt(color.split("-")[1]);
    return colorType === "color"
      ? { backgroundColor: colors[colorIndex] }
      : {
          borderBottom: `2px solid ${lines[colorIndex]}`,
          display: "inline",
        };
  };
  render() {
    let currentData: any = (
      (this.props.currentTab === "bookmarks"
        ? this.props.bookmarks
        : this.props.currentTab === "notes"
        ? (this.state.filteredNotes || this.props.notes).filter(
            (item) => item.notes !== ""
          )
        : this.props.digests) as any
    ).filter((item: any) => {
      return item.bookKey === this.props.currentBook.key;
    });
    const renderBookNavList = () => {
      return currentData.reverse().map((item: any, index: number) => {
        const bookmarkProps = {
          itemKey: item.key,
          mode: this.props.currentTab === "bookmarks" ? "bookmarks" : "notes",
        };
        return (
          <li
            className="book-bookmark-list"
            key={item.key}
            onMouseEnter={() => {
              this.handleShowDelete(index);
            }}
            onMouseLeave={() => {
              this.handleShowDelete(-1);
            }}
          >
            <div
              style={{
                margin: "5px",
                marginTop: "10px",
                marginBottom: "10px",
                width: "100%",
                maxHeight: "198px",
              }}
            >
              <p
                className="book-bookmark-digest"
                style={
                  item.color !== undefined && item.color !== null
                    ? this.convertColorCode(classes[item.color])
                    : {}
                }
                onClick={async () => {
                  await this.handleJump(item.cfi);
                }}
              >
                {this.props.currentTab === "bookmarks"
                  ? item.label
                  : this.props.currentTab === "notes"
                  ? item.text
                  : item.text}
              </p>
              <div style={{ marginTop: "10px", fontWeight: "bold" }}>
                {this.props.currentTab === "notes" ? item.notes : null}
              </div>
            </div>

            <div className="bookmark-page-list-item-title">
              <Trans>{item.chapter}</Trans>
            </div>
            <div className="book-bookmark-progress">
              {Math.floor(item.percentage * 100)}%
            </div>
            {this.props.currentTab === "bookmarks" ? (
              <div
                className="bookmark-edit-icon"
                onClick={() => {
                  this.handleOpenEditBookmark(item);
                }}
              >
                <span className="icon-edit-line"></span>
              </div>
            ) : null}
            {this.state.deleteIndex === index ? (
              <DeleteIcon {...bookmarkProps} />
            ) : null}
          </li>
        );
      });
    };
    if (!currentData[0]) {
      return (
        <div className="navigation-panel-empty-bookmark">
          <Trans>Empty</Trans>
        </div>
      );
    }
    return (
      <div className="book-bookmark-container">
        {this.props.currentTab === "notes" ? (
          <div className="note-filter-bar">
            <select
              className="note-filter-select"
              value={this.state.filterColor}
              onChange={(event) => {
                this.setState({ filterColor: event.target.value });
              }}
            >
              <option value="">{this.props.t("All")}</option>
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
              <option value="5">5</option>
            </select>
            <input
              className="note-filter-input"
              value={this.state.filterTag}
              placeholder={this.props.t("Tag")}
              onChange={(event) => {
                this.setState({ filterTag: event.target.value });
              }}
            />
            <div
              className="note-filter-button"
              onClick={this.handleApplyNoteFilter}
            >
              <Trans>Confirm</Trans>
            </div>
            <div
              className="note-filter-button secondary"
              onClick={this.handleResetNoteFilter}
            >
              <Trans>Cancel</Trans>
            </div>
          </div>
        ) : null}
        <ul className="book-bookmark">{renderBookNavList()}</ul>
        {this.state.editingBookmarkId ? (
          <div className="bookmark-edit-dialog">
            <div className="bookmark-edit-title">
              <Trans>Edit</Trans>
            </div>
            <div className="bookmark-edit-row">
              <input
                className="bookmark-edit-input"
                value={this.state.editingLabel}
                placeholder={this.props.t("Label")}
                onChange={(event) => {
                  this.setState({ editingLabel: event.target.value });
                }}
              />
            </div>
            <div className="bookmark-edit-row">
              <input
                className="bookmark-edit-input"
                value={this.state.editingPercentage}
                placeholder={this.props.t("Percentage")}
                onChange={(event) => {
                  this.setState({ editingPercentage: event.target.value });
                }}
              />
            </div>
            <div className="bookmark-edit-actions">
              <div
                className="note-filter-button secondary"
                onClick={this.handleCloseEditBookmark}
              >
                <Trans>Cancel</Trans>
              </div>
              <div
                className="note-filter-button"
                onClick={this.handleSaveEditBookmark}
              >
                <Trans>Confirm</Trans>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }
}

export default NavList;
