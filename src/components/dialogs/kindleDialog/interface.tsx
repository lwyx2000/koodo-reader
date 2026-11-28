export interface KindleDialogProps {
  handleKindleDialog: (isShow: boolean) => void;
  t: (title: string) => string;
}

export interface KindleDialogState {
  isLoading: boolean;
  importHistory: KindleImportRecord[];
  supportedFormats: string[];
  maxFileSize: number;
  importResult: string | null;
}

export interface KindleImportRecord {
  id: number;
  kindle_email: string;
  book_id: number | null;
  file_name: string;
  status: string;
  error_message: string | null;
  imported_at: string;
}
