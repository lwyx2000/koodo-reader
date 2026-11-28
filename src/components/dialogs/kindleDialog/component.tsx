import React from "react";
import "./kindleDialog.css";
import { KindleDialogProps, KindleDialogState, KindleImportRecord } from "./interface";
import { Trans } from "react-i18next";
import axios from "axios";
import toast from "react-hot-toast";

const SERVER_BASE_URL = process.env.REACT_APP_SERVER_URL || 
                        (process.env.NODE_ENV === 'development' ? 'http://localhost:8000' : window.location.origin);

class KindleDialog extends React.Component<KindleDialogProps, KindleDialogState> {
  constructor(props: KindleDialogProps) {
    super(props);
    this.state = {
      isLoading: false,
      importHistory: [],
      supportedFormats: [],
      maxFileSize: 100,
      importResult: null,
    };
  }

  componentDidMount() {
    this.loadSupportedFormats();
    this.loadImportHistory();
  }

  loadSupportedFormats = async () => {
    try {
      const response = await axios.get(`${SERVER_BASE_URL}/api/kindle/formats`);
      this.setState({
        supportedFormats: response.data.formats || [],
        maxFileSize: response.data.max_file_size_mb || 100,
      });
    } catch (error) {
      console.error("Failed to load Kindle formats:", error);
    }
  };

  loadImportHistory = async () => {
    try {
      const response = await axios.get(`${SERVER_BASE_URL}/api/kindle/history`);
      this.setState({ importHistory: response.data || [] });
    } catch (error) {
      console.error("Failed to load import history:", error);
    }
  };

  handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    this.setState({ isLoading: true });

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const formData = new FormData();
      formData.append('file', file);

      try {
        const response = await axios.post(
          `${SERVER_BASE_URL}/api/kindle/import/file`,
          formData,
          {
            headers: {
              'Content-Type': 'multipart/form-data',
            },
            timeout: 300000,
            onUploadProgress: (progressEvent) => {
              const percentCompleted = Math.round(
                (progressEvent.loaded * 100) / (progressEvent.total || file.size)
              );
              console.log(`Upload progress: ${percentCompleted}%`);
            },
          }
        );

        toast.success(this.props.t("Kindle book imported successfully") + `: ${file.name}`);
      } catch (error) {
        console.error("Import error:", error);
        toast.error(this.props.t("Failed to import") + `: ${file.name}`);
      }
    }

    this.setState({ isLoading: false });
    this.loadImportHistory();
  };

  getStatusBadge = (status: string) => {
    const statusClass = `kindle-status-badge status-${status}`;
    return (
      <span className={statusClass}>
        {status}
      </span>
    );
  };

  render() {
    const { t } = this.props;
    const { isLoading, importHistory, supportedFormats, maxFileSize } = this.state;

    return (
      <div className="kindle-dialog-container">
        <div className="kindle-dialog-overlay" onClick={() => this.props.handleKindleDialog(false)} />
        <div className="kindle-dialog">
          <div className="kindle-dialog-header">
            <h2>
              <span className="kindle-icon">📚</span>
              {t("Kindle Import")}
            </h2>
            <button className="close-btn" onClick={() => this.props.handleKindleDialog(false)}>
              ×
            </button>
          </div>

          <div className="kindle-dialog-content">
            <div className="kindle-upload-section">
              <h3>{t("Import from Computer")}</h3>
              <p className="format-info">
                {t("Supported formats")}: {supportedFormats.join(", ")} | 
                {t("Max file size")}: {maxFileSize}MB
              </p>
              
              <div className="upload-area">
                <input
                  type="file"
                  id="kindle-file-input"
                  multiple
                  accept={supportedFormats.map(f => `.${f}`).join(",")}
                  onChange={this.handleFileUpload}
                  disabled={isLoading}
                  style={{ display: "none" }}
                />
                <label htmlFor="kindle-file-input" className="upload-label">
                  {isLoading ? (
                    <span className="loading">{t("Importing...")}</span>
                  ) : (
                    <>
                      <span className="upload-icon">📤</span>
                      <span>{t("Click to select Kindle books")}</span>
                      <span className="upload-hint">
                        {t("or drag and drop files here")}
                      </span>
                    </>
                  )}
                </label>
              </div>
            </div>

            <div className="kindle-history-section">
              <h3>{t("Import History")}</h3>
              {importHistory.length === 0 ? (
                <p className="no-history">{t("No import history")}</p>
              ) : (
                <div className="history-list">
                  <table>
                    <thead>
                      <tr>
                        <th>{t("File Name")}</th>
                        <th>{t("Status")}</th>
                        <th>{t("Date")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importHistory.map((record: KindleImportRecord) => (
                        <tr key={record.id}>
                          <td>{record.file_name}</td>
                          <td>{this.getStatusBadge(record.status)}</td>
                          <td>{new Date(record.imported_at).toLocaleDateString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="kindle-dialog-footer">
            <button className="btn-secondary" onClick={() => this.props.handleKindleDialog(false)}>
              {t("Close")}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default KindleDialog;
