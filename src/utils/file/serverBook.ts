// 服务端电子书 → 本机阅读器。
// 书籍文件本身就放在 /mnt/mydatac/ebook（koodo-server 的 /api/books/<key>.<ext> 可直读），
// 所以这里只需构造 BookModel 并交给阅读器，无需重复上传。
import Book from "../../models/Book";
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import type { ServerBook } from "../../services/libraryApi";
import { bookCoverUrl } from "../../services/libraryApi";

export function splitFilename(filename: string) {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return { key: filename, format: "" };
  return {
    key: filename.slice(0, dot),
    format: filename.slice(dot + 1).toLowerCase(),
  };
}

export function toBookModel(book: ServerBook): Book | null {
  if (!book.filename) return null;
  const { key, format } = splitFilename(book.filename);
  if (!key || !format) return null;
  return new Book(
    key,
    book.title || key,
    book.author || "",
    book.summary || "",
    "",
    bookCoverUrl(book),
    format.toUpperCase(),
    book.publisher || "",
    book.filesize || 0,
    book.pages || 0,
    key,
    "utf-8",
    null,
    book.id
  );
}

export function openServerBook(book: ServerBook) {
  const model = toBookModel(book);
  if (!model) {
    throw new Error("这本书缺少文件，无法阅读");
  }
  const { key, format } = splitFilename(book.filename as string);
  // 阅读页是独立路由，进去时 redux 是空的，阅读器会退回 tempBook，所以先写入。
  ConfigService.setItem("tempBook", JSON.stringify(model));
  ConfigService.setListConfig(key, "recentBooks");
  // 同标签页跳转：不会被浏览器的弹窗拦截挡住，返回时浏览器后退即可
  window.location.hash = `#/${format}/${key}?title=${encodeURIComponent(
    model.name
  )}&file=${key}`;
  return model;
}
