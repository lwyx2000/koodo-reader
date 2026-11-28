import React from "react";
import "./noteList.css";
import { NoteListProps, NoteListState } from "./interface";
import CardList from "../cardList";
import NoteTag from "../../../components/noteTag";
import NoteModel from "../../../models/Note";
import Empty from "../../emptyPage";
import DatabaseService from "../../../utils/storage/databaseService";
import i18n from "../../../i18n";
import { Trans } from "react-i18next";

class NoteList extends React.Component<NoteListProps, NoteListState> {
  constructor(props: NoteListProps) {
    super(props);
    this.state = {
      tag: [],
      useServerNotes: false,
      serverNotes: [],
      serverSkip: "0",
      serverLimit: "100",
      isServerLoading: false
    };
  }
  UNSAFE_componentWillMount() {
    this.props.handleFetchNotes();
  }
  handleTag = (tag: string[]) => {
    this.setState({ tag });
  };
  handleFilter = (items: any, arr: number[]) => {
    let itemArr: any[] = [];
    arr.forEach((item) => {
      items[item] && itemArr.push(items[item]);
    });
    return itemArr;
  };
  filterTag = (notes: NoteModel[]) => {
    let temp: NoteModel[] = [];
    for (let i = 0; i < notes.length; i++) {
      let flag = false;
      for (let j = 0; j < this.state.tag.length; j++) {
        if (notes[i].tag && notes[i].tag.indexOf(this.state.tag[j]) > -1) {
          flag = true;
          break;
        }
      }
      if (flag) {
        temp.push(notes[i]);
      }
    }
    return temp;
  };
  handleLoadServerNotes = async () => {
    this.setState({ isServerLoading: true });
    const skip = parseInt(this.state.serverSkip) || 0;
    const limit = parseInt(this.state.serverLimit) || 100;
    const notes = await DatabaseService.getAllNotesFromServer(skip, limit);
    this.setState({
      serverNotes: notes,
      useServerNotes: true,
      isServerLoading: false
    });
  };
  handleUseLocalNotes = () => {
    this.setState({ useServerNotes: false });
  };
  render() {
    const sourceNotes = this.state.useServerNotes
      ? this.state.serverNotes
      : this.props.notes;
    const noteProps = {
      cards: this.props.isSearch
        ? this.handleFilter(
            sourceNotes.filter((item) => item.notes !== ""),
            this.props.searchResults
          )
        : this.state.tag.length > 0
        ? this.filterTag(sourceNotes.filter((item) => item.notes !== ""))
        : sourceNotes.filter((item) => item.notes !== ""),
      mode: "note",
    };
    return (
      <div
        className="note-list-container-parent"
        style={
          this.props.isCollapsed
            ? { width: "calc(100vw - 70px)", left: "70px" }
            : {}
        }
      >
        <div className="note-server-bar">
          <input
            className="note-server-input"
            value={this.state.serverSkip}
            onChange={(event) => {
              this.setState({ serverSkip: event.target.value });
            }}
            placeholder={i18n.t("Skip")}
          />
          <input
            className="note-server-input"
            value={this.state.serverLimit}
            onChange={(event) => {
              this.setState({ serverLimit: event.target.value });
            }}
            placeholder={i18n.t("Limit")}
          />
          <div
            className="note-filter-button"
            onClick={this.handleLoadServerNotes}
          >
            {this.state.isServerLoading ? "..." : i18n.t("Server")}
          </div>
          {this.state.useServerNotes ? (
            <div
              className="note-filter-button secondary"
              onClick={this.handleUseLocalNotes}
            >
              <Trans>Cancel</Trans>
            </div>
          ) : null}
        </div>
        <div className="note-tags">
          <NoteTag {...{ handleTag: this.handleTag }} />
        </div>
        {noteProps.cards.length === 0 ? (
          <div
            style={{
              position: "fixed",
              left: 0,
              top: 0,
              width: "100%",
              height: "100%",
              zIndex: -1,
            }}
          >
            {this.state.tag.length === 0 && <Empty />}
          </div>
        ) : (
          <CardList {...noteProps} />
        )}
      </div>
    );
  }
}

export default NoteList;
