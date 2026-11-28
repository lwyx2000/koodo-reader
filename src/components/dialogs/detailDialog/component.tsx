import React from "react";
import "./updateInfo.css";
import { DetailDialogProps, DetailDialogState } from "./interface";
import { Trans } from "react-i18next";
import Parser from "html-react-parser";
import DOMPurify from "dompurify";
import EmptyCover from "../../emptyCover";
import CoverUtil from "../../../utils/file/coverUtil";
import DatabaseService from "../../../utils/storage/databaseService";
import toast from "react-hot-toast";
import { saveAs } from "file-saver";
import i18n from "../../../i18n";
class DetailDialog extends React.Component<
  DetailDialogProps,
  DetailDialogState
> {
  constructor(props: DetailDialogProps) {
    super(props);
    this.state = {
      backgroundColor: "#333",
      textColor: "#333",
      rating: props.currentBook.rating || null,
      isRatingLoading: false
    };
  }
  componentDidUpdate(prevProps: DetailDialogProps) {
    if (prevProps.currentBook.key !== this.props.currentBook.key) {
      this.setState({ rating: this.props.currentBook.rating || null });
    }
  }
  handleClose = () => {
    this.props.handleDetailDialog(false);
  };
  handleRefreshRating = async () => {
    this.setState({ isRatingLoading: true });
    const result = await DatabaseService.fetchBookRating(
      this.props.currentBook.key
    );
    if (result?.rating) {
      this.setState({ rating: result.rating, isRatingLoading: false });
      toast.success(i18n.t("Update complete"));
    } else {
      this.setState({ isRatingLoading: false });
      toast.error(i18n.t("Fetch failed, error code") + ": 500");
    }
  };
  handleDownload = async () => {
    const response = await DatabaseService.downloadBookById(
      this.props.currentBook.key
    );
    if (!response) {
      toast.error(i18n.t("Download failed, network problem or no backup"));
      return;
    }
    const contentType = response.headers?.["content-type"] || "";
    if (contentType.includes("application/json")) {
      toast.error(i18n.t("Download failed, network problem or no backup"));
      return;
    }
    const filename =
      response.headers?.["content-disposition"]?.split("filename=")[1]?.replace(/"/g, "") ||
      `${this.props.currentBook.name}.${this.props.currentBook.format.toLocaleLowerCase()}`;
    saveAs(new Blob([response.data]), filename);
    toast.success(i18n.t("Download successful"));
  };
  render() {
    return (
      <div
        className="download-desk-container"
        style={{ color: this.state.textColor }}
      >
        <div
          className="detail-dialog-book-info"
          style={{
            paddingTop: "20",
            paddingBottom: "20",
            height: "430px",
          }}
        >
          <div style={{ position: "relative" }}>
            <div className="detail-cover-container">
              {CoverUtil.isCoverExist(this.props.currentBook) ? (
                <img
                  src={CoverUtil.getCover(this.props.currentBook)}
                  alt=""
                  className="detail-cover"
                />
              ) : (
                <div
                  className="detail-cover"
                  style={{ width: "125px", height: "170px" }}
                >
                  <EmptyCover
                    {...{
                      format: this.props.currentBook.format,
                      title: this.props.currentBook.name,
                      scale: 1.2,
                    }}
                  />
                </div>
              )}
            </div>
          </div>

          <p className="detail-dialog-book-title">
            {this.props.currentBook.name}
          </p>
          <p className="detail-dialog-book-author">
            <Trans>{this.props.currentBook.author || "Unknown author"}</Trans>
          </p>

          <div className="detail-sub-info">
            <p className="detail-dialog-book-publisher">
              <p className="detail-sub-title">
                <Trans>Publisher</Trans>
              </p>
              <p className="detail-sub-content-container">
                <p className="detail-sub-content">
                  {this.props.currentBook.publisher}
                </p>
              </p>
            </p>
            <p
              className="detail-dialog-book-divider"
              style={{ backgroundColor: this.state.textColor }}
            ></p>
            <p className="detail-dialog-book-size">
              <p className="detail-sub-title">
                <Trans>File size</Trans>
              </p>
              <p className="detail-sub-content-container">
                <p className="detail-sub-content">
                  {this.props.currentBook.size
                    ? this.props.currentBook.size / 1024 / 1024 > 1
                      ? parseFloat(
                          this.props.currentBook.size / 1024 / 1024 + ""
                        ).toFixed(2) + "Mb"
                      : parseInt(this.props.currentBook.size / 1024 + "") + "Kb"
                    : // eslint-disable-next-line
                      "0" + "Kb"}
                </p>
              </p>
            </p>
            <p
              className="detail-dialog-book-divider"
              style={{ backgroundColor: this.state.textColor }}
            ></p>
            <p className="detail-dialog-book-added">
              <p className="detail-sub-title">
                <Trans>Added on</Trans>
              </p>
              <p className="detail-sub-content-container">
                <p className="detail-sub-content">
                  {new Date(parseInt(this.props.currentBook.key))
                    .toLocaleString()
                    .replace(/:\d{1,2}$/, " ")}
                </p>
              </p>
            </p>
            <p
              className="detail-dialog-book-divider"
              style={{ backgroundColor: this.state.textColor }}
            ></p>
            <p className="detail-dialog-book-added">
              <p className="detail-sub-title">
                <Trans>Format</Trans>
              </p>
              <p className="detail-sub-content-container">
                <p className="detail-sub-content">
                  {this.props.currentBook.format}
                </p>
              </p>
            </p>
          </div>
          <div>
            <p className="detail-dialog-book-desc">
              <Trans>Description</Trans>:
            </p>
            <div className="detail-dialog-book-detail">
              {this.props.currentBook.description ? (
                Parser(DOMPurify.sanitize(this.props.currentBook.description))
              ) : (
                <Trans>Empty</Trans>
              )}
            </div>
          </div>
          <div className="detail-dialog-rating">
            <p className="detail-dialog-book-desc">
              <Trans>Rating</Trans>:
            </p>
            <div className="detail-dialog-book-detail">
              {this.state.rating ? (
                <>
                  {this.state.rating.douban_rating || this.state.rating.rating}
                  {this.state.rating.average_rating
                    ? ` (${this.state.rating.average_rating})`
                    : ""}
                </>
              ) : (
                <Trans>Empty</Trans>
              )}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "center", gap: "10px" }}>
          <div
            className="new-version-open"
            onClick={() => {
              this.handleRefreshRating();
            }}
            style={{ marginTop: "10px", position: "absolute", bottom: "45px" }}
          >
            {this.state.isRatingLoading ? "..." : i18n.t("Refresh rating")}
          </div>
          <div
            className="new-version-open"
            onClick={() => {
              this.handleDownload();
            }}
            style={{ marginTop: "10px", position: "absolute", bottom: "45px", left: "60px" }}
          >
            <Trans>Download</Trans>
          </div>
          <div
            className="new-version-open"
            onClick={() => {
              this.handleClose();
            }}
            style={{ marginTop: "10px", position: "absolute", bottom: "10px" }}
          >
            <Trans>Close</Trans>
          </div>
        </div>
      </div>
    );
  }
}

export default DetailDialog;
