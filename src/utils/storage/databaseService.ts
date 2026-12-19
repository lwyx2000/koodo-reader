const isElectron = false;
import { getStorageLocation } from "../common";
import localforage from "localforage";
import SqlUtil from "../file/sqlUtil";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import axios from "axios";
import BookModel from "../../models/Book";
import toast from "react-hot-toast";
import i18n from "../../i18n";
import { getAuthToken } from "../../services/auth";
declare var window: any;

const isDev = process.env.NODE_ENV === 'development';
const API_BASE_URL = isDev ? 'http://localhost:8000' : '';

// 统一给所有 axios 请求注入登录令牌。后端除公开接口外都需要 Authorization: Bearer <token>，
// 而本文件里大量请求（书架 /api/books、进度、书签、笔记、标签、设置等）原先没带 token，
// 导致登录后书架仍报 401。公开接口会忽略多余 token，故全局注入安全。
axios.interceptors.request.use((config) => {
  try {
    const token = getAuthToken();
    if (token) {
      config.headers = config.headers || {};
      (config.headers as any).Authorization = `Bearer ${token}`;
    }
  } catch (e) {
    /* ignore */
  }
  return config;
});

const getCoverUrl = (cover: string): string => {
  if (!cover) {
    return '/default-cover.png';
  }
  if (cover.startsWith('http://') || cover.startsWith('https://')) {
    return cover;
  }
  return `${API_BASE_URL}${cover}`;
};

let booksCache: any[] | null = null;
let booksCacheTime = 0;
let booksFetchPromise: Promise<any[]> | null = null;
const BOOKS_CACHE_DURATION = 5000;

class DatabaseService {
  // ==================== Books ====================
  
  static async getDbBuffer(dbName: string) {
    let sqlUtil = new SqlUtil();
    let records = await this.getAllRecords(dbName);
    return sqlUtil.JsonToDbBuffer(records, dbName);
  }

  static async getAllRecords(dbName: string): Promise<any[]> {
    if (dbName === "books") {
      return await this.getBooks();
    }
    
    const records: any[] = (await localforage.getItem(dbName)) || [];
    return records;
  }

  static clearBooksCache() {
    booksCache = null;
    booksCacheTime = 0;
  }

  static async getBooks(): Promise<any[]> {
    const now = Date.now();
    if (booksCache && (now - booksCacheTime) < BOOKS_CACHE_DURATION) {
      return booksCache;
    }

    if (booksFetchPromise) {
      return booksFetchPromise;
    }

    booksFetchPromise = (async () => {
      try {
        const response = await axios.get(`${API_BASE_URL}/api/books`);
        const backendBooks = response.data.books || [];
        booksCache = backendBooks.map((book: any) => ({
          key: book.key,
          name: book.name,
          author: book.author || "",
          description: book.description || "",
          md5: book.md5 || "",
          cover: getCoverUrl(book.cover),
          format: book.format,
          publisher: book.publisher || "",
          size: book.size || 0,
          page: book.page_count || 0,
          path: book.file_path || "",
          charset: book.charset || "utf-8",
          rating: book.rating || null
        }));
        booksCacheTime = now;
        return booksCache || [];
      } finally {
        booksFetchPromise = null;
      }
    })();

    return booksFetchPromise;
  }

  static async getBookIdByKey(bookKey: string): Promise<number | null> {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/books/key/${bookKey}`);
      return response.data?.id ?? null;
    } catch (error) {
      console.error("Failed to get book id:", error);
      return null;
    }
  }

  static async getBookById(bookId: number) {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/books/${bookId}`);
      return response.data;
    } catch (error) {
      console.error("Failed to get book by id:", error);
      return null;
    }
  }

  static async updateBookInfo(bookKey: string, payload: { name?: string; author?: string; description?: string }) {
    try {
      const bookId = await this.getBookIdByKey(bookKey);
      if (!bookId) {
        return false;
      }
      await axios.put(`${API_BASE_URL}/api/books/${bookId}`, payload);
      return true;
    } catch (error) {
      console.error("Failed to update book info:", error);
      return false;
    }
  }

  static async fetchBookRating(bookKey: string, source: string = "douban") {
    try {
      const bookId = await this.getBookIdByKey(bookKey);
      if (!bookId) {
        return null;
      }
      const response = await axios.post(`${API_BASE_URL}/api/books/${bookId}/fetch-rating?source=${source}`);
      return response.data;
    } catch (error) {
      console.error("Failed to fetch book rating:", error);
      return null;
    }
  }

  static async restoreBook(bookKey: string) {
    try {
      const bookId = await this.getBookIdByKey(bookKey);
      if (!bookId) {
        return false;
      }
      await axios.post(`${API_BASE_URL}/api/books/${bookId}/restore`);
      return true;
    } catch (error) {
      console.error("Failed to restore book:", error);
      return false;
    }
  }

  static async deleteBookHard(bookKey: string) {
    try {
      const bookId = await this.getBookIdByKey(bookKey);
      if (!bookId) {
        return false;
      }
      await axios.delete(`${API_BASE_URL}/api/books/${bookId}?hard=true`);
      return true;
    } catch (error) {
      console.error("Failed to hard delete book:", error);
      return false;
    }
  }

  static async downloadBookById(bookKey: string) {
    try {
      const bookId = await this.getBookIdByKey(bookKey);
      if (!bookId) {
        return null;
      }
      const response = await axios.get(`${API_BASE_URL}/api/books/${bookId}/download`, {
        responseType: "blob",
        validateStatus: () => true
      });
      return response;
    } catch (error) {
      console.error("Failed to download book:", error);
      return null;
    }
  }

  static async saveAllRecords(records: any[], dbName: string, isRecord = true) {
    // Books are managed by backend, no localforage storage
    if (dbName !== "books") {
      await localforage.setItem(dbName, records);
    }
    
    if (isRecord && dbName === "books") {
      for (const record of records) {
        ConfigService.setSyncRecord(
          {
            type: "database",
            catergory: "sqlite",
            name: dbName,
            key: record.key,
          },
          { operation: "save", time: Date.now() }
        );
      }
    }
  }

  static async saveRecord(record: any, dbName: string) {
    if (dbName === "books") {
      // Books are managed by backend only
      return;
    }
    const records = (await this.getAllRecords(dbName)) || [];
    const existingIndex = records.findIndex((r: any) => r.key === record.key);
    if (existingIndex >= 0) {
      records[existingIndex] = record;
    } else {
      records.push(record);
    }
    await localforage.setItem(dbName, records);
  }

  static async deleteRecord(key: string, dbName: string) {
    if (dbName === "books") {
      const response = await axios.get(`${API_BASE_URL}/api/books/key/${key}`);
      if (response.data && response.data.id) {
        await axios.delete(`${API_BASE_URL}/api/books/${response.data.id}`);
      }
      booksCache = null;
      return;
    }
    
    const records = (await this.getAllRecords(dbName)) || [];
    const filtered = records.filter((r: any) => r.key !== key);
    await localforage.setItem(dbName, filtered);
  }

  static async getRecord(key: string, dbName: string) {
    const records = (await this.getAllRecords(dbName)) || [];
    return records.find((r: any) => r.key === key);
  }

  static async addBooks(books: BookModel[]) {
    // Books are managed by backend - no local operation needed
    // The actual book upload is handled by BookUtil.uploadBookToServer
  }

  static async deleteBooks(keys: string[]) {
    // Books are managed by backend only
    for (const key of keys) {
      try {
        const response = await axios.get(`${API_BASE_URL}/api/books/key/${key}`);
        if (response.data && response.data.id) {
          await axios.delete(`${API_BASE_URL}/api/books/${response.data.id}`);
        }
      } catch (error) {
        console.error("Failed to delete book from backend:", error);
      }
    }
  }

  static async saveBooks(books: BookModel[]) {
    // Books are managed by backend - no local operation needed
  }

  static async updateRecord(record: any, dbName: string) {
    if (dbName === "books") {
      await this.updateBookInfo(record.key, {
        name: record.name,
        author: record.author,
        description: record.description
      });
      return;
    }
    await this.saveRecord(record, dbName);
  }

  static async updateAllRecords(records: any[], dbName: string) {
    await this.saveAllRecords(records, dbName);
  }

  static async getRecordsByBookKey(bookKey: string, dbName: string) {
    const records = await this.getAllRecords(dbName);
    if (dbName === "bookmarks") {
      return records.filter((r: any) => r.bookKey === bookKey);
    } else if (dbName === "notes") {
      return records.filter((r: any) => r.bookKey === bookKey);
    } else if (dbName === "words") {
      return records.filter((r: any) => r.bookKey === bookKey);
    }
    return records;
  }

  static async getRecordsByBookKeys(bookKeys: string[], dbName: string) {
    const records = await this.getAllRecords(dbName);
    return records.filter((r: any) => bookKeys.includes(r.bookKey));
  }

  static async deleteRecordsByBookKey(bookKey: string, dbName: string) {
    // Delete from backend
    if (dbName === "bookmarks") {
      const bookmarks = await this.getBookmarks(bookKey);
      for (const bookmark of bookmarks) {
        await this.deleteBookmark(bookmark.key);
      }
    } else if (dbName === "notes") {
      const notes = await this.getNotes(bookKey);
      for (const note of notes) {
        await this.deleteNote(note.key);
      }
    }
    
    // Also delete from localforage
    const records = await this.getAllRecords(dbName);
    const filtered = records.filter((r: any) => r.bookKey !== bookKey);
    await localforage.setItem(dbName, filtered);
  }

  // ==================== Reading Progress ====================

  static async getReadingProgress(bookKey: string) {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/progress/${bookKey}`);
      const progress = response.data;
      
      if (!progress || progress.id === 0) {
        return null;
      }
      
      return {
        bookKey: bookKey,
        currentPage: progress.current_page,
        totalPages: progress.total_pages,
        percentage: progress.percentage,
        currentChapter: progress.current_chapter,
        chapterIndex: progress.chapter_index,
        cfi: progress.cfi
      };
    } catch (error) {
      console.error("Failed to get reading progress:", error);
      return null;
    }
  }

  static async saveReadingProgress(bookKey: string, progress: any) {
    try {
      await axios.post(`${API_BASE_URL}/api/progress/${bookKey}`, {
        current_page: progress.currentPage,
        total_pages: progress.totalPages,
        percentage: progress.percentage,
        current_chapter: progress.currentChapter,
        chapter_index: progress.chapterIndex,
        cfi: progress.cfi
      });
    } catch (error) {
      console.error("Failed to save reading progress:", error);
    }
  }

  static async deleteReadingProgress(bookKey: string) {
    try {
      await axios.delete(`${API_BASE_URL}/api/progress/${bookKey}`);
    } catch (error) {
      console.error("Failed to delete reading progress:", error);
    }
  }

  // ==================== Bookmarks ====================

  static async getBookmarks(bookKey: string) {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/bookmarks/${bookKey}`);
      
      // Convert backend format to frontend format
      return response.data.map((bookmark: any) => ({
        key: bookmark.id.toString(),
        bookKey: bookKey,
        cfi: bookmark.cfi,
        label: bookmark.label,
        percentage: bookmark.percentage,
        chapter: bookmark.chapter
      }));
    } catch (error) {
      console.error("Failed to get bookmarks:", error);
      return [];
    }
  }

  static async addBookmark(bookmark: any) {
    try {
      // First get book_id from bookKey
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${bookmark.bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        console.error("Book not found:", bookmark.bookKey);
        return;
      }

      await axios.post(`${API_BASE_URL}/api/bookmarks`, {
        book_id: bookResponse.data.id,
        cfi: bookmark.cfi,
        label: bookmark.label,
        percentage: bookmark.percentage,
        chapter: bookmark.chapter
      });
    } catch (error) {
      console.error("Failed to add bookmark:", error);
    }
  }

  static async deleteBookmark(bookmarkId: string) {
    try {
      await axios.delete(`${API_BASE_URL}/api/bookmarks/${bookmarkId}`);
    } catch (error) {
      console.error("Failed to delete bookmark:", error);
    }
  }

  // ==================== Notes ====================

  static async getNotes(bookKey: string) {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/notes/${bookKey}`);
      
      return response.data.map((note: any) => ({
        key: note.id.toString(),
        bookKey: bookKey,
        chapter: note.chapter,
        chapterIndex: note.chapter_index,
        text: note.text,
        cfi: note.cfi,
        range: note.range_text,
        notes: note.notes,
        percentage: note.percentage,
        color: note.color,
        tag: JSON.parse(note.tags || "[]")
      }));
    } catch (error) {
      console.error("Failed to get notes:", error);
      return [];
    }
  }

  static async getNotesByBookKey(bookKey: string, color?: number, tag?: string) {
    try {
      const params = new URLSearchParams();
      if (color !== undefined && color !== null) {
        params.append("color", String(color));
      }
      if (tag) {
        params.append("tag", tag);
      }
      const query = params.toString();
      const response = await axios.get(`${API_BASE_URL}/api/notes/${bookKey}${query ? `?${query}` : ""}`);
      return response.data.map((note: any) => ({
        key: note.id.toString(),
        bookKey: bookKey,
        chapter: note.chapter,
        chapterIndex: note.chapter_index,
        text: note.text,
        cfi: note.cfi,
        range: note.range_text,
        notes: note.notes,
        percentage: note.percentage,
        color: note.color,
        tag: JSON.parse(note.tags || "[]")
      }));
    } catch (error) {
      console.error("Failed to get notes by filter:", error);
      return [];
    }
  }

  static async getAllNotesFromServer(skip: number = 0, limit: number = 100) {
    try {
      const [notesResponse, booksResponse] = await Promise.all([
        axios.get(`${API_BASE_URL}/api/notes?skip=${skip}&limit=${limit}`),
        axios.get(`${API_BASE_URL}/api/books`)
      ]);
      const bookIdMap = new Map<number, string>();
      const backendBooks = booksResponse.data.books || [];
      backendBooks.forEach((book: any) => {
        if (book.id !== undefined && book.key) {
          bookIdMap.set(book.id, book.key);
        }
      });
      return notesResponse.data.map((note: any) => ({
        key: note.id.toString(),
        bookKey: note.book_key || bookIdMap.get(note.book_id) || "",
        chapter: note.chapter,
        chapterIndex: note.chapter_index,
        text: note.text,
        cfi: note.cfi,
        range: note.range_text,
        notes: note.notes,
        percentage: note.percentage,
        color: note.color,
        tag: JSON.parse(note.tags || "[]")
      }));
    } catch (error) {
      console.error("Failed to get notes from server:", error);
      return [];
    }
  }

  static async addNote(note: any) {
    try {
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${note.bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        console.error("Book not found:", note.bookKey);
        return;
      }

      await axios.post(`${API_BASE_URL}/api/notes`, {
        book_id: bookResponse.data.id,
        chapter: note.chapter,
        chapter_index: note.chapterIndex,
        text: note.text,
        cfi: note.cfi,
        range_text: note.range,
        notes: note.notes,
        percentage: note.percentage,
        color: note.color,
        tags: JSON.stringify(note.tag || [])
      });
    } catch (error) {
      console.error("Failed to add note:", error);
    }
  }

  static async updateNote(noteId: string, note: any) {
    try {
      await axios.put(`${API_BASE_URL}/api/notes/${noteId}`, {
        notes: note.notes,
        color: note.color,
        tags: JSON.stringify(note.tag || [])
      });
    } catch (error) {
      console.error("Failed to update note:", error);
    }
  }

  static async deleteNote(noteId: string) {
    try {
      await axios.delete(`${API_BASE_URL}/api/notes/${noteId}`);
    } catch (error) {
      console.error("Failed to delete note:", error);
    }
  }

  // ==================== Tags ====================

  static async getTags() {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/tags`);
      return response.data.map((tag: any) => ({
        id: tag.id,
        name: tag.name,
        color: tag.color
      }));
    } catch (error) {
      console.error("Failed to get tags:", error);
      return [];
    }
  }

  static async createTag(name: string, color: string) {
    try {
      const response = await axios.post(`${API_BASE_URL}/api/tags`, {
        name,
        color
      });
      return response.data;
    } catch (error) {
      console.error("Failed to create tag:", error);
      return null;
    }
  }

  static async deleteTag(tagId: number) {
    try {
      await axios.delete(`${API_BASE_URL}/api/tags/${tagId}`);
    } catch (error) {
      console.error("Failed to delete tag:", error);
    }
  }

  static async addTagToBook(bookKey: string, tagId: number) {
    try {
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        return;
      }

      await axios.post(`${API_BASE_URL}/api/tags/book`, {
        book_id: bookResponse.data.id,
        tag_id: tagId
      });
    } catch (error) {
      console.error("Failed to add tag to book:", error);
    }
  }

  static async removeTagFromBook(bookKey: string, tagId: number) {
    try {
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        return;
      }

      await axios.delete(`${API_BASE_URL}/api/tags/book/${bookResponse.data.id}/${tagId}`);
    } catch (error) {
      console.error("Failed to remove tag from book:", error);
    }
  }

  static async getBookTags(bookKey: string) {
    try {
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        return [];
      }

      const response = await axios.get(`${API_BASE_URL}/api/tags/book/${bookResponse.data.id}`);
      return response.data.map((tag: any) => ({
        id: tag.id,
        name: tag.name,
        color: tag.color
      }));
    } catch (error) {
      console.error("Failed to get book tags:", error);
      return [];
    }
  }

  // ==================== Settings ====================

  static async getSettings() {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/settings`);
      const settings: any = {};
      response.data.forEach((setting: any) => {
        settings[setting.setting_key] = setting.setting_value;
      });
      return settings;
    } catch (error) {
      console.error("Failed to get settings:", error);
      return {};
    }
  }

  static async saveSettings(settings: Record<string, any>) {
    try {
      await axios.put(`${API_BASE_URL}/api/settings`, {
        settings
      });
    } catch (error) {
      console.error("Failed to save settings:", error);
    }
  }

  static async getSetting(key: string) {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/settings/key/${key}`);
      return response.data.setting_value;
    } catch (error) {
      console.error("Failed to get setting:", error);
      return null;
    }
  }

  static async saveSetting(key: string, value: string) {
    try {
      await axios.put(`${API_BASE_URL}/api/settings/${key}`, {
        setting_value: value
      });
    } catch (error) {
      console.error("Failed to save setting:", error);
    }
  }

  // ==================== Book Name & Douban Sync ====================

  static async updateBookName(bookKey: string, name: string, author: string) {
    try {
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        console.error("Book not found:", bookKey);
        return null;
      }

      const formData = new FormData();
      formData.append('name', name);
      formData.append('author', author);

      const response = await axios.put(
        `${API_BASE_URL}/api/books/${bookResponse.data.id}/name`,
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' }
        }
      );
      return response.data;
    } catch (error) {
      console.error("Failed to update book name:", error);
      return null;
    }
  }

  static async syncDouban(bookKey: string) {
    try {
      const bookResponse = await axios.get(`${API_BASE_URL}/api/books/key/${bookKey}`);
      if (!bookResponse.data || !bookResponse.data.id) {
        console.error("Book not found:", bookKey);
        return null;
      }

      const response = await axios.post(
        `${API_BASE_URL}/api/books/${bookResponse.data.id}/sync-douban`
      );
      return response.data;
    } catch (error) {
      console.error("Failed to sync Douban info:", error);
      return null;
    }
  }

  static async updateBookmark(bookmarkId: string, payload: { label?: string; percentage?: string }) {
    try {
      await axios.put(`${API_BASE_URL}/api/bookmarks/${bookmarkId}`, payload);
      return true;
    } catch (error) {
      console.error("Failed to update bookmark:", error);
      return false;
    }
  }

  static async updateTag(tagId: number, payload: { name?: string; color?: string }) {
    try {
      const response = await axios.put(`${API_BASE_URL}/api/tags/${tagId}`, payload);
      return response.data;
    } catch (error) {
      console.error("Failed to update tag:", error);
      return null;
    }
  }

  static async deleteSetting(key: string) {
    try {
      await axios.delete(`${API_BASE_URL}/api/settings/${key}`);
      return true;
    } catch (error) {
      console.error("Failed to delete setting:", error);
      return false;
    }
  }

  static async getHealth() {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/health`);
      return response.data;
    } catch (error) {
      console.error("Failed to get health:", error);
      return null;
    }
  }

  static async getStats() {
    try {
      const response = await axios.get(`${API_BASE_URL}/api/stats`);
      return response.data;
    } catch (error) {
      console.error("Failed to get stats:", error);
      return null;
    }
  }
}

export default DatabaseService;
