# Koodo Reader Server - API 接口与数据库设计文档

## 项目概述

Koodo Reader Server 是一个基于 FastAPI + SQLAlchemy 的电子书阅读管理后端系统，支持多种电子书格式的上传、管理和阅读进度跟踪。

### 技术栈
- **框架**: FastAPI 0.109.0
- **ORM**: SQLAlchemy 2.0.25
- **数据库**: SQLite (aiosqlite)
- **验证**: Pydantic 2.5.3
- **服务器**: Uvicorn 0.27.0

---

## 一、API 接口详细说明

### 1. 基础接口

#### 1.1 健康检查
```
GET /api/health
```
**响应示例**:
```json
{
  "status": "OK",
  "message": "Koodo Reader API is running",
  "version": "1.0.0"
}
```

#### 1.2 统计信息
```
GET /api/stats
```
**响应示例**:
```json
{
  "total_books": 150,
  "total_notes": 45,
  "total_bookmarks": 78,
  "books_reading": 12,
  "format_breakdown": {
    "epub": 80,
    "pdf": 50,
    "mobi": 20
  }
}
```

---

### 2. 书籍管理接口 (Books)

**路由前缀**: `/api/books`

#### 2.1 上传书籍
```
POST /api/books/upload
Content-Type: multipart/form-data
```

**请求参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| file | UploadFile | 是 | 书籍文件（支持 epub/pdf/mobi/azw3/azw/txt/fb2/cbr/cbz/docx/html/md） |
| key | string | 是 | 书籍唯一标识符（建议使用UUID或自定义唯一ID） |
| name | string | 否 | 书籍名称（**重要**：提供正确的书名才能获取豆瓣数据，默认使用文件名） |
| author | string | 否 | 作者（提供作者可提高豆瓣搜索准确度，默认空字符串） |
| format | string | 是 | 书籍格式（必须是以下之一：epub/pdf/mobi/azw3/azw/txt/fb2/cbr/cbz/docx/html/md） |
| fetch_rating | boolean | 否 | 是否自动获取豆瓣评分和封面（默认 true） |

**重要说明**:
1. **name参数非常重要**：
   - 如果不提供name参数，系统会使用文件名作为书名
   - 文件名如果是时间戳或无意义字符串，将无法获取豆瓣数据
   - **建议**：上传时务必提供正确的书名
   
2. **author参数可选但推荐**：
   - 提供作者信息可以显著提高豆瓣搜索的准确度
   - 特别是对于同名书籍，作者信息可以帮助区分

3. **自动获取豆瓣数据**（当 `fetch_rating=true`）：
   - 评分（豆瓣10分制）
   - 封面图片URL
   - 作者、出版社、简介等元数据
   - 如果豆瓣获取失败，会自动尝试Google Books API作为备用

**请求示例**:

**示例1：完整参数（推荐）**
```bash
curl -X POST "http://localhost:8000/api/books/upload" \
  -F "file=@人类简史.pdf" \
  -F "key=book-001" \
  -F "name=人类简史" \
  -F "author=尤瓦尔·赫拉利" \
  -F "format=pdf" \
  -F "fetch_rating=true"
```

**示例2：最小参数（不推荐）**
```bash
# 注意：这种方式可能无法获取豆瓣数据
curl -X POST "http://localhost:8000/api/books/upload" \
  -F "file=@1774709630041.pdf" \
  -F "key=book-002" \
  -F "format=pdf"
# 结果：name会是"1774709630041"，无法匹配豆瓣数据
```

**示例3：前端JavaScript调用**
```javascript
const formData = new FormData();
formData.append('file', fileInput.files[0]);
formData.append('key', 'unique-book-id');
formData.append('name', '人类简史');  // 重要：提供正确的书名
formData.append('author', '尤瓦尔·赫拉利');
formData.append('format', 'pdf');
formData.append('fetch_rating', 'true');

fetch('http://localhost:8000/api/books/upload', {
  method: 'POST',
  body: formData
})
.then(response => response.json())
.then(data => {
  console.log('上传成功:', data);
  console.log('封面:', data.cover);
  console.log('评分:', data.rating);
});
```

**成功响应示例**:
```json
{
  "id": 1,
  "key": "book-001",
  "name": "人类简史",
  "author": "尤瓦尔·赫拉利",
  "description": "十万年前，地球上至少有六种不同的人...",
  "cover": "https://img3.doubanio.com/view/subject/s/public/s27814883.jpg",
  "publisher": "中信出版社",
  "format": "pdf",
  "size": 21302811,
  "file_hash": "sha256-hash",
  "file_path": "/path/to/book.pdf",
  "source": "upload",
  "created_at": "2026-03-28T10:00:00",
  "updated_at": "2026-03-28T10:00:00",
  "rating": {
    "douban_rating": 9.1,
    "douban_votes": 0,
    "average_rating": 4.55
  }
}
```

**失败响应示例（书名无法匹配）**:
```json
{
  "id": 2,
  "key": "book-002",
  "name": "1774709630041",  // 错误的书名
  "author": "",
  "description": "",
  "cover": "",  // 无封面
  "publisher": "",
  "format": "pdf",
  "size": 21302811,
  "rating": null  // 无评分
}
```

**常见问题**:

**Q: 为什么上传后没有封面和评分？**
A: 可能的原因：
1. name参数使用了时间戳或无意义字符串（最常见）
2. 书名在豆瓣中不存在
3. 网络问题导致豆瓣API调用失败

**解决方案**：
1. 上传时提供正确的书名和作者
2. 使用 `POST /api/books/{book_id}/fetch-rating` 手动刷新评分
3. 先更新图书信息，再刷新评分

**Q: 如何为已上传的图书补充封面和评分？**
A: 步骤如下：
```bash
# 1. 更新图书信息
curl -X PUT "http://localhost:8000/api/books/6" \
  -H "Content-Type: application/json" \
  -d '{"name": "人类简史", "author": "尤瓦尔·赫拉利"}'

# 2. 手动刷新评分
curl -X POST "http://localhost:8000/api/books/6/fetch-rating?source=douban"
```

#### 2.2 获取书籍列表
```
GET /api/books?skip=0&limit=100&format=epub&search=keyword
```

**查询参数**:
| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| skip | int | 0 | 跳过记录数 |
| limit | int | 100 | 返回记录数上限 |
| format | string | - | 按格式筛选 |
| search | string | - | 搜索关键词（书名/作者） |

**响应示例**:
```json
{
  "total": 150,
  "books": [
    {
      "id": 1,
      "key": "book-key-1",
      "name": "Book 1",
      "author": "Author 1",
      "format": "epub",
      "size": 1024000,
      "deleted_at": null,
      "rating": {
        "user_rating": null,
        "review": null,
        "douban_rating": 8.5,
        "douban_votes": 1234,
        "average_rating": 4.25
      }
    }
  ]
}
```

**说明**: 从 v1.1.0 开始，所有书籍列表和详情接口都会返回 `rating` 字段，包含用户评分和豆瓣评分信息。

#### 2.3 获取书籍详情
```
GET /api/books/{book_id}
GET /api/books/key/{book_key}
```

**路径参数**:
- `book_id`: 书籍 ID（整数）
- `book_key`: 书籍唯一标识符（字符串）

#### 2.4 更新书籍信息
```
PUT /api/books/{book_id}
Content-Type: application/json
```

**请求体** (BookUpdate):
```json
{
  "name": "New Book Name",
  "author": "New Author",
  "description": "Book description"
}
```

#### 2.5 删除书籍
```
DELETE /api/books/{book_id}?hard=false
```

**查询参数**:
- `hard`: boolean，默认 false。true 为物理删除（删除文件），false 为软删除（设置 deleted_at）

#### 2.6 下载书籍
```
GET /api/books/{book_id}/download
```

**响应示例**:
```json
{
  "path": "/absolute/path/to/book.epub",
  "filename": "Book Name.epub",
  "size": 1024000,
  "format": "epub"
}
```

#### 2.7 恢复已删除书籍
```
POST /api/books/{book_id}/restore
```

#### 2.8 手动获取/刷新评分
```
POST /api/books/{book_id}/fetch-rating?source=douban
```

**查询参数**:
- `source`: string，评分源（默认 "douban"，可选 "google_books"）

**响应示例**:
```json
{
  "success": true,
  "message": "Rating fetched successfully",
  "rating": {
    "source": "douban",
    "rating": 9.1,
    "votes": 0,
    "max_rating": 10.0
  }
}
```

**说明**: 手动刷新书籍的评分信息，支持豆瓣和Google Books两个数据源。

#### 2.9 更新书籍名称
```
PUT /api/books/{book_id}/name
Content-Type: multipart/form-data
```

**功能**: 更新书籍的名称和作者

**请求参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| name | string | 是 | 新的书名 |
| author | string | 否 | 新的作者 |

**使用场景**:
- 上传时文件名是时间戳，导致书名错误
- 需要修正书名以便后续获取豆瓣信息

**请求示例**:
```bash
curl -X PUT "http://localhost:8000/api/books/6/name" \
  -F "name=人类简史" \
  -F "author=尤瓦尔·赫拉利"
```

**前端JavaScript示例**:
```javascript
const formData = new FormData();
formData.append('name', '人类简史');
formData.append('author', '尤瓦尔·赫拉利');

fetch('http://localhost:8000/api/books/6/name', {
  method: 'PUT',
  body: formData
})
.then(response => response.json())
.then(data => {
  console.log('更新成功:', data);
});
```

**响应示例**:
```json
{
  "success": true,
  "message": "Book name updated successfully",
  "book": {
    "id": 6,
    "name": "人类简史",
    "author": "尤瓦尔·赫拉利"
  }
}
```

#### 2.10 同步豆瓣信息
```
POST /api/books/{book_id}/sync-douban
```

**功能**: 根据当前书名和作者从豆瓣获取完整信息

**自动更新内容**:
- 封面图片URL
- 图书评分
- 图书简介
- 出版社信息
- 作者信息（如果之前为空）

**使用场景**:
- 书名更新后，需要补充豆瓣信息
- 手动刷新图书的封面和评分

**请求示例**:
```bash
curl -X POST "http://localhost:8000/api/books/6/sync-douban"
```

**前端JavaScript示例**:
```javascript
fetch('http://localhost:8000/api/books/6/sync-douban', {
  method: 'POST'
})
.then(response => response.json())
.then(data => {
  if (data.success) {
    console.log('同步成功:', data);
    console.log('更新字段:', data.updated_fields);
    console.log('封面:', data.data.cover);
    console.log('评分:', data.data.rating);
  }
});
```

**成功响应示例**:
```json
{
  "success": true,
  "message": "Douban info synced successfully",
  "source": "douban",
  "updated_fields": ["cover", "description", "publisher", "rating"],
  "data": {
    "name": "人类简史",
    "author": "尤瓦尔·赫拉利",
    "cover": "https://img3.doubanio.com/view/subject/s/public/s2...",
    "publisher": "中信出版社",
    "description": "十万年前，地球上至少有六种不同的人...",
    "rating": 9.1
  }
}
```

**豆瓣失败时响应**:
```json
{
  "success": true,
  "message": "Google Books info synced (Douban failed)",
  "source": "google_books",
  "douban_error": "未找到相关书籍",
  "data": {
    "rating": 4.5
  }
}
```

---

### 3. 阅读进度接口 (Reading Progress)

**路由前缀**: `/api/progress`

#### 3.1 获取阅读进度
```
GET /api/progress/{book_key}
```

**路径参数**:
- `book_key`: 书籍唯一标识符

**响应示例**:
```json
{
  "id": 1,
  "book_id": 1,
  "current_page": 50,
  "total_pages": 200,
  "percentage": "25%",
  "current_chapter": "Chapter 3",
  "chapter_index": 2,
  "cfi": "epubcfi(/6/4[chap3]/2)",
  "last_read_at": "2026-03-28T10:30:00"
}
```

#### 3.2 保存阅读进度
```
POST /api/progress/{book_key}
Content-Type: application/json
```

**请求体** (ReadingProgressCreate):
```json
{
  "current_page": 50,
  "total_pages": 200,
  "percentage": "25%",
  "current_chapter": "Chapter 3",
  "chapter_index": 2,
  "cfi": "epubcfi(...)"
}
```

#### 3.3 删除阅读进度
```
DELETE /api/progress/{book_key}
```

---

### 4. 书签管理接口 (Bookmarks)

**路由前缀**: `/api/bookmarks`

#### 4.1 获取书籍的所有书签
```
GET /api/bookmarks/{book_key}
```

**响应示例**:
```json
[
  {
    "id": 1,
    "book_id": 1,
    "cfi": "epubcfi(...)",
    "label": "Important section",
    "percentage": "10%",
    "chapter": "Chapter 1",
    "created_at": "2026-03-28T11:00:00"
  }
]
```

#### 4.2 创建书签
```
POST /api/bookmarks
Content-Type: application/json
```

**请求体** (BookmarkCreate):
```json
{
  "book_id": 1,
  "cfi": "epubcfi(...)",
  "label": "My bookmark",
  "percentage": "10%",
  "chapter": "Chapter 1"
}
```

#### 4.3 更新书签
```
PUT /api/bookmarks/{bookmark_id}
Content-Type: application/json
```

**请求体** (BookmarkUpdate):
```json
{
  "label": "Updated label",
  "percentage": "15%"
}
```

#### 4.4 删除书签
```
DELETE /api/bookmarks/{bookmark_id}
```

---

### 5. 笔记管理接口 (Notes)

**路由前缀**: `/api/notes`

#### 5.1 获取书籍的所有笔记
```
GET /api/notes/{book_key}?color=1&tag=important
```

**查询参数**:
- `color`: integer，按颜色筛选（1-5）
- `tag`: string，按标签筛选

**响应示例**:
```json
[
  {
    "id": 1,
    "book_id": 1,
    "chapter": "Chapter 2",
    "chapter_index": 1,
    "text": "Highlighted text content",
    "cfi": "epubcfi(...)",
    "range_text": "Selected range",
    "notes": "User's annotation",
    "percentage": "20%",
    "color": 1,
    "tags": "[\"important\", \"review\"]",
    "created_at": "2026-03-28T12:00:00",
    "updated_at": "2026-03-28T12:00:00"
  }
]
```

#### 5.2 创建笔记
```
POST /api/notes
Content-Type: application/json
```

**请求体** (NoteCreate):
```json
{
  "book_id": 1,
  "chapter": "Chapter 2",
  "chapter_index": 1,
  "text": "Highlighted text",
  "cfi": "epubcfi(...)",
  "range_text": "Range text",
  "notes": "My note",
  "percentage": "20%",
  "color": 1,
  "tags": "[\"tag1\"]"
}
```

#### 5.3 更新笔记
```
PUT /api/notes/{note_id}
Content-Type: application/json
```

**请求体** (NoteUpdate):
```json
{
  "notes": "Updated note",
  "color": 2,
  "tags": "[\"new-tag\"]"
}
```

#### 5.4 删除笔记
```
DELETE /api/notes/{note_id}
```

#### 5.5 获取所有笔记（跨书籍）
```
GET /api/notes?skip=0&limit=100
```

---

### 6. 标签管理接口 (Tags)

**路由前缀**: `/api/tags`

#### 6.1 获取所有标签
```
GET /api/tags
```

**响应示例**:
```json
[
  {
    "id": 1,
    "name": "Fiction",
    "color": "#3498db",
    "created_at": "2026-03-28T13:00:00"
  }
]
```

#### 6.2 创建标签
```
POST /api/tags
Content-Type: application/json
```

**请求体** (TagCreate):
```json
{
  "name": "Science Fiction",
  "color": "#e74c3c"
}
```

#### 6.3 更新标签
```
PUT /api/tags/{tag_id}
Content-Type: application/json
```

**请求体** (TagUpdate):
```json
{
  "name": "Updated Tag",
  "color": "#2ecc71"
}
```

#### 6.4 删除标签
```
DELETE /api/tags/{tag_id}
```

#### 6.5 为书籍添加标签
```
POST /api/tags/book
Content-Type: application/json
```

**请求体** (BookTagAdd):
```json
{
  "book_id": 1,
  "tag_id": 1
}
```

#### 6.6 移除书籍的标签
```
DELETE /api/tags/book/{book_id}/{tag_id}
```

#### 6.7 获取书籍的所有标签
```
GET /api/tags/book/{book_id}
```

---

### 7. 用户设置接口 (Settings)

**路由前缀**: `/api/settings`

#### 7.1 获取所有设置
```
GET /api/settings
```

#### 7.2 获取单个设置
```
GET /api/settings/key/{setting_key}
```

**响应示例**:
```json
{
  "id": 1,
  "setting_key": "theme",
  "setting_value": "dark",
  "updated_at": "2026-03-28T14:00:00"
}
```

#### 7.3 批量更新设置
```
PUT /api/settings
Content-Type: application/json
```

**请求体** (SettingsBulkUpdate):
```json
{
  "settings": {
    "theme": "dark",
    "fontSize": 14,
    "autoSave": true
  }
}
```

#### 7.4 更新单个设置
```
PUT /api/settings/{setting_key}
Content-Type: application/json
```

**请求体** (UserSettingUpdate):
```json
{
  "setting_value": "light"
}
```

#### 7.5 删除设置
```
DELETE /api/settings/{setting_key}
```

---

### 8. Kindle 导入接口 (Kindle)

**路由前缀**: `/api/kindle`

#### 8.1 导入单个 Kindle 文件
```
POST /api/kindle/import/file
Content-Type: multipart/form-data
```

**请求参数**:
- `file`: UploadFile，Kindle 格式文件（azw3/azw/mobi/pdf）

**响应示例**:
```json
{
  "id": 1,
  "kindle_email": "local",
  "book_id": null,
  "file_name": "book.azw3",
  "file_path": "/path/to/file.azw3",
  "status": "completed",
  "imported_at": "2026-03-28T15:00:00"
}
```

#### 8.2 导入文件夹（USB 模式）
```
POST /api/kindle/import/folder?folder_path=/path/to/kindle
```

**查询参数**:
- `folder_path`: string，Kindle 设备文件夹路径

**响应示例**:
```json
{
  "success": true,
  "import_id": 0,
  "book_id": null,
  "message": "Imported 15 books. 0 errors."
}
```

#### 8.3 获取导入历史
```
GET /api/kindle/history?skip=0&limit=50&status=completed
```

**查询参数**:
- `skip`: integer
- `limit`: integer
- `status`: string（pending/processing/completed/failed）

#### 8.4 获取导入状态
```
GET /api/kindle/status/{import_id}
```

#### 8.5 删除导入记录
```
DELETE /api/kindle/history/{import_id}
```

#### 8.6 获取支持的格式
```
GET /api/kindle/formats
```

**响应示例**:
```json
{
  "formats": ["azw3", "azw", "mobi", "pdf"],
  "max_file_size_mb": 100
}
```

---

## 二、数据库设计详细说明

### 数据库概览

- **数据库类型**: SQLite
- **数据库文件**: `database/koodo.db`
- **ORM 框架**: SQLAlchemy 2.0.25
- **连接方式**: 同步连接（pysqlite）

### 表结构详细设计

#### 1. books（书籍表）

**作用**: 存储所有书籍的基本信息和元数据

**表结构**:
```sql
CREATE TABLE books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key VARCHAR(255) UNIQUE NOT NULL,           -- 书籍唯一标识符
    name VARCHAR(500) NOT NULL,                  -- 书籍名称
    author VARCHAR(500) DEFAULT '',              -- 作者
    description TEXT DEFAULT '',                 -- 描述
    md5 VARCHAR(32),                             -- MD5 哈希值
    cover TEXT DEFAULT '',                       -- 封面图片（Base64 或 URL）
    format VARCHAR(20) NOT NULL,                 -- 书籍格式
    publisher VARCHAR(500) DEFAULT '',           -- 出版社
    size BIGINT DEFAULT 0,                       -- 文件大小（字节）
    page_count INTEGER DEFAULT 0,                -- 页数
    file_path VARCHAR(1000),                     -- 文件存储路径
    charset VARCHAR(50) DEFAULT 'utf-8',         -- 字符编码
    file_hash VARCHAR(64),                       -- SHA256 文件哈希
    source VARCHAR(50) DEFAULT 'upload',         -- 来源（upload/kindle）
    deleted_at DATETIME NULL,                    -- 删除时间（软删除）
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

**索引**:
- `key`: 唯一索引，加速查找
- `deleted_at`: 用于过滤已删除书籍
- `format`: 用于格式筛选

**字段说明**:
- `key`: 前端传入的唯一标识符，用于业务逻辑关联
- `file_hash`: 用于检测重复上传
- `deleted_at`: 软删除标记，NULL 表示未删除
- `source`: 区分书籍来源（普通上传或 Kindle 导入）

---

#### 2. reading_progress（阅读进度表）

**作用**: 记录用户的阅读进度，支持 EPUB CFI 定位

**表结构**:
```sql
CREATE TABLE reading_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER UNIQUE NOT NULL,             -- 书籍 ID（外键）
    current_page INTEGER DEFAULT 0,              -- 当前页码
    total_pages INTEGER DEFAULT 0,               -- 总页数
    percentage VARCHAR(10) DEFAULT '0%',         -- 阅读百分比
    current_chapter VARCHAR(500) DEFAULT '',     -- 当前章节名
    chapter_index INTEGER DEFAULT 0,             -- 章节索引
    cfi TEXT,                                    -- EPUB CFI 位置
    last_read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);
```

**关系**:
- 与 `books` 表：**一对一关系**（一本书只有一个阅读进度）
- `ON DELETE CASCADE`: 删除书籍时自动删除对应的阅读进度

**字段说明**:
- `cfi`: EPUB Canonical Fragment Identifier，用于精确定位 EPUB 内容位置
- `percentage`: 字符串格式（如 "25%"），便于前端展示
- `UNIQUE(book_id)`: 确保每本书只有一个进度记录

---

#### 3. bookmarks（书签表）

**作用**: 存储用户在书籍中添加的书签

**表结构**:
```sql
CREATE TABLE bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,                    -- 书籍 ID（外键）
    cfi TEXT,                                    -- EPUB CFI 位置
    label VARCHAR(500) DEFAULT '',               -- 书签标签/名称
    percentage VARCHAR(10) DEFAULT '0%',         -- 位置百分比
    chapter VARCHAR(500) DEFAULT '',             -- 章节名
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);
```

**关系**:
- 与 `books` 表：**一对多关系**（一本书可以有多个书签）
- `ON DELETE CASCADE`: 删除书籍时自动删除所有书签

**索引**:
- `book_id`: 加速按书籍查询
- `created_at`: 支持按时间排序

---

#### 4. notes（笔记表）

**作用**: 存储用户的高亮、批注和笔记

**表结构**:
```sql
CREATE TABLE notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,                    -- 书籍 ID（外键）
    chapter VARCHAR(500) DEFAULT '',             -- 章节名
    chapter_index INTEGER DEFAULT 0,             -- 章节索引
    text TEXT NOT NULL,                          -- 高亮的原文
    cfi TEXT,                                    -- EPUB CFI 位置
    range_text TEXT,                             -- 选中的文本范围
    notes TEXT DEFAULT '',                       -- 用户的批注/笔记
    percentage VARCHAR(10) DEFAULT '0%',         -- 位置百分比
    color INTEGER DEFAULT 1,                     -- 颜色标记（1-5）
    tags TEXT DEFAULT '[]',                      -- 标签（JSON 数组）
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
);
```

**关系**:
- 与 `books` 表：**一对多关系**（一本书可以有多条笔记）
- `ON DELETE CASCADE`: 删除书籍时自动删除所有笔记

**字段说明**:
- `text`: 用户高亮的原始文本内容
- `notes`: 用户对高亮内容添加的批注
- `color`: 整数值 1-5，对应不同的颜色标记
- `tags`: JSON 格式的标签数组，如 `["important", "review"]`

**索引**:
- `book_id`: 加速按书籍查询
- `color`: 支持按颜色筛选
- `created_at`: 支持按时间排序

---

#### 5. tags（标签表）

**作用**: 存储书籍分类标签的定义

**表结构**:
```sql
CREATE TABLE tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name VARCHAR(100) UNIQUE NOT NULL,           -- 标签名称
    color VARCHAR(7) DEFAULT '#3498db',          -- 标签颜色（十六进制）
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

**索引**:
- `name`: 唯一索引，避免重复标签

**字段说明**:
- `color`: HTML 颜色代码，如 `#3498db`，用于前端展示

---

#### 6. book_tags（书籍 - 标签关联表）

**作用**: 实现书籍与标签的多对多关系

**表结构**:
```sql
CREATE TABLE book_tags (
    book_id INTEGER NOT NULL,                    -- 书籍 ID（外键）
    tag_id INTEGER NOT NULL,                     -- 标签 ID（外键）
    
    PRIMARY KEY (book_id, tag_id),
    
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);
```

**关系**:
- 与 `books` 表：**多对一关系**
- 与 `tags` 表：**多对一关系**
- 联合主键：`(book_id, tag_id)`
- `ON DELETE CASCADE`: 删除书籍或标签时自动删除关联记录

**说明**:
- 这是一个**关联表**（junction table），用于实现书籍和标签的多对多关系
- 一本书可以有多个标签，一个标签也可以应用于多本书

---

#### 7. user_settings（用户设置表）

**作用**: 存储用户的个性化配置

**表结构**:
```sql
CREATE TABLE user_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    setting_key VARCHAR(100) UNIQUE NOT NULL,    -- 设置项键名
    setting_value TEXT,                          -- 设置项值
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

**索引**:
- `setting_key`: 唯一索引，快速查找特定设置

**字段说明**:
- `setting_key`: 设置的唯一标识符，如 `"theme"`, `"fontSize"`
- `setting_value`: 设置的值，可以是字符串、数字、JSON 等（存储为文本）

**示例数据**:
```
id | setting_key | setting_value | updated_at
---|-------------|---------------|----------------
1  | theme       | dark          | 2026-03-28 14:00:00
2  | fontSize    | 14            | 2026-03-28 14:00:00
3  | autoSave    | true          | 2026-03-28 14:00:00
```

---

#### 8. kindle_imports（Kindle 导入记录表）

**作用**: 记录从 Kindle 设备导入书籍的历史

**表结构**:
```sql
CREATE TABLE kindle_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kindle_email VARCHAR(255),                   -- Kindle 邮箱
    book_id INTEGER,                             -- 关联的书籍 ID（外键）
    file_name VARCHAR(500),                      -- 文件名
    file_path VARCHAR(1000),                     -- 文件路径
    status VARCHAR(20) DEFAULT 'pending',        -- 导入状态
    error_message VARCHAR(500),                  -- 错误信息
    imported_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE SET NULL
);
```

**关系**:
- 与 `books` 表：**多对一关系**（可选）
- `ON DELETE SET NULL`: 删除书籍时保留导入记录，但 book_id 设为 NULL

**字段说明**:
- `status`: 导入状态枚举值
  - `pending`: 等待处理
  - `processing`: 处理中
  - `completed`: 已完成
  - `failed`: 失败
- `kindle_email`: 如果是邮件推送，存储 Kindle 邮箱；本地导入则为 "local" 或 "usb"

---

## 三、表关系图

```
┌─────────────────┐
│     books       │
│  (书籍主表)     │
└────────┬────────┘
         │
         ├──────────────────────┐
         │                      │
         │ (1:1)                │ (1:N)
         ▼                      ▼
┌─────────────────┐    ┌─────────────────┐
│reading_progress │    │   bookmarks     │
│  (阅读进度)     │    │   (书签)        │
└─────────────────┘    └─────────────────┘
                              │
                              │ (1:N)
                              ▼
                       ┌─────────────────┐
                       │     notes       │
                       │    (笔记)       │
                       └─────────────────┘
         │
         │ (1:N)
         ▼
┌─────────────────┐
│   book_tags     │◄──────┐
│  (关联表)       │       │
└────────┬────────┘       │
         │                │ (1:N)
         │ (N:1)          ▼
         └────────────►┌─────────────────┐
                       │      tags       │
                       │    (标签)       │
                       └─────────────────┘

         │ (1:N)
         ▼
┌─────────────────┐
│ kindle_imports  │
│  (导入记录)     │
└─────────────────┘

         │ (独立表)
         ▼
┌─────────────────┐
│ user_settings   │
│  (用户设置)     │
└─────────────────┘
```

---

## 四、数据关系说明

### 1. 一对一关系 (1:1)

**books ↔ reading_progress**
- 一本书只能有一个阅读进度
- 通过 `ReadingProgress.book_id` 外键关联
- 删除书籍时，阅读进度级联删除

### 2. 一对多关系 (1:N)

**books → bookmarks**
- 一本书可以有多个书签
- 通过 `Bookmark.book_id` 外键关联
- 删除书籍时，所有书签级联删除

**books → notes**
- 一本书可以有多条笔记
- 通过 `Note.book_id` 外键关联
- 删除书籍时，所有笔记级联删除

**books → book_tags**
- 一本书可以有多个标签关联
- 通过 `BookTag.book_id` 外键关联

**tags → book_tags**
- 一个标签可以关联多本书
- 通过 `BookTag.tag_id` 外键关联

### 3. 多对多关系 (N:M)

**books ↔ tags**
- 通过 `book_tags` 关联表实现
- 一本书可以有多个标签
- 一个标签可以应用于多本书
- 删除书籍或标签时，关联记录级联删除

---

## 五、配置说明

### 环境变量配置 (.env 文件)

```bash
# 应用配置
DEBUG=true
HOST=0.0.0.0
PORT=8000

# 数据库配置
DATABASE_URL=sqlite+aiosqlite:///D:/pythonSpace/kood-reader-server/database/koodo.db

# 文件存储配置
MAX_FILE_SIZE=100  # MB

# 存储目录
STORAGE_DIR=D:/pythonSpace/kood-reader-server/storage/books
```

### 目录结构

```
kood-reader-server/
├── database/
│   └── koodo.db              # SQLite 数据库文件
├── storage/
│   └── books/
│       ├── epub/             # EPUB 格式书籍
│       ├── pdf/              # PDF 格式书籍
│       ├── mobi/             # MOBI 格式书籍
│       ├── azw3/             # AZW3 格式书籍
│       └── kindle/           # Kindle 导入文件
├── app/
│   ├── api/                  # API 路由
│   ├── models/               # 数据模型
│   ├── schemas/              # Pydantic 模式
│   ├── services/             # 业务逻辑层
│   ├── config.py             # 配置管理
│   ├── database.py           # 数据库连接
│   └── main.py               # 应用入口
└── run.py                    # 启动脚本
```

---

## 六、使用示例

### 1. 完整的书籍上传流程

```bash
# 1. 上传书籍
curl -X POST "http://localhost:8000/api/books/upload" \
  -F "file=@book.epub" \
  -F "key=my-book-001" \
  -F "name=My Book" \
  -F "author=Author Name" \
  -F "format=epub"

# 2. 保存阅读进度
curl -X POST "http://localhost:8000/api/progress/my-book-001" \
  -H "Content-Type: application/json" \
  -d '{
    "current_page": 50,
    "total_pages": 200,
    "percentage": "25%",
    "current_chapter": "Chapter 3"
  }'

# 3. 添加书签
curl -X POST "http://localhost:8000/api/bookmarks" \
  -H "Content-Type: application/json" \
  -d '{
    "book_id": 1,
    "cfi": "epubcfi(...)",
    "label": "Important"
  }'

# 4. 添加笔记
curl -X POST "http://localhost:8000/api/notes" \
  -H "Content-Type: application/json" \
  -d '{
    "book_id": 1,
    "text": "Highlighted text",
    "notes": "My comment",
    "color": 1
  }'
```

### 2. 标签管理流程

```bash
# 1. 创建标签
curl -X POST "http://localhost:8000/api/tags" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Fiction",
    "color": "#3498db"
  }'

# 2. 为书籍添加标签
curl -X POST "http://localhost:8000/api/tags/book" \
  -H "Content-Type: application/json" \
  -d '{
    "book_id": 1,
    "tag_id": 1
  }'

# 3. 查看书籍的所有标签
curl "http://localhost:8000/api/tags/book/1"
```

---

## 七、注意事项

### 1. 数据完整性
- 所有外键都设置了级联删除，确保数据一致性
- 软删除机制允许恢复误删的书籍

### 2. 性能优化建议
- 大数据量时建议在以下字段添加索引：
  - `books(format, deleted_at)`
  - `notes(book_id, color)`
  - `bookmarks(book_id)`
  
### 3. 安全考虑
- 文件上传限制了最大大小（默认 100MB）
- 文件格式白名单验证
- 文件哈希值用于去重和完整性校验

### 4. 扩展性
- `user_settings` 表支持动态添加配置项
- `notes.tags` 字段使用 JSON 格式，支持灵活标签系统
- `books.description` 和 `cover` 字段预留扩展空间

---

## 八、常见问题

### Q1: 如何备份数据库？
直接复制 `database/koodo.db` 文件即可。

### Q2: 如何重置数据库？
删除 `database/koodo.db` 文件，重启应用会自动创建新数据库。

### Q3: 支持哪些电子书格式？
epub, pdf, mobi, azw3, azw, txt, fb2, cbr, cbz, docx, html, md

### Q4: 如何实现数据库迁移？
项目使用 Alembic（已包含在 requirements.txt 中），可执行：
```bash
alembic init alembic
alembic revision --autogenerate -m "Initial migration"
alembic upgrade head
```

---

**文档版本**: 1.1.0  
**最后更新**: 2026-03-28  
**适用版本**: Koodo Reader API 1.0.0

---

## 九、豆瓣集成说明

### 1. 功能概述

系统已集成豆瓣图书信息爬虫，支持自动获取：
- 图书评分（豆瓣10分制）
- 封面图片URL
- 作者、出版社、简介等元数据
- ISBN、出版年等信息

### 2. 技术实现

**豆瓣爬虫特点**:
- 使用豆瓣建议搜索接口（JSON格式，反爬弱）
- 随机 bid cookie 绕过限制
- 随机延迟 1-2 秒避免频率限制
- 真实浏览器 User-Agent

**备用方案**:
- 豆瓣获取失败时自动尝试 Google Books API
- Google Books 使用 5 星评分制，自动转换为 10 分制

### 3. 使用示例

**上传时自动获取**:
```bash
curl -X POST "http://localhost:8000/api/books/upload" \
  -F "file=@book.epub" \
  -F "key=test-001" \
  -F "name=人类简史" \
  -F "format=epub" \
  -F "fetch_rating=true"
```

**手动刷新评分**:
```bash
# 使用豆瓣
curl -X POST "http://localhost:8000/api/books/1/fetch-rating?source=douban"

# 使用Google Books
curl -X POST "http://localhost:8000/api/books/1/fetch-rating?source=google_books"
```

### 4. 注意事项

- 豆瓣有反爬限制，每次请求间隔 1-2 秒
- 需要能够访问豆瓣网站
- 建议使用缓存机制减少重复请求
- 封面URL为豆瓣CDN地址，前端可直接使用

### 5. 数据存储

豆瓣获取的数据存储位置：
- `books.cover`: 封面图片URL
- `books.description`: 图书简介
- `books.publisher`: 出版社
- `book_ratings.douban_rating`: 豆瓣评分（10分制）
- `book_ratings.douban_votes`: 评分人数

### 6. 完整使用流程

**场景：上传的文件名是时间戳，需要补充豆瓣信息**

**步骤1**: 上传文件（文件名是时间戳）
```bash
curl -X POST "http://localhost:8000/api/books/upload" \
  -F "file=@1774709630041.pdf" \
  -F "key=book-006" \
  -F "format=pdf"
# 结果：书名是 "1774709630041"，无豆瓣信息
```

**步骤2**: 更新正确的书名
```bash
curl -X PUT "http://localhost:8000/api/books/6/name" \
  -F "name=人类简史" \
  -F "author=尤瓦尔·赫拉利"
```

**步骤3**: 同步豆瓣信息
```bash
curl -X POST "http://localhost:8000/api/books/6/sync-douban"
# 结果：获取到封面、评分、简介等信息
```

**步骤4**: 查看最终结果
```bash
curl "http://localhost:8000/api/books/6"
# 结果：包含完整的豆瓣信息
```

### 7. 前端集成示例

**React示例**:
```javascript
// 修正书名并同步豆瓣信息
async function fixBookInfo(bookId, correctName, author) {
  try {
    // 1. 更新书名
    const formData = new FormData();
    formData.append('name', correctName);
    formData.append('author', author);
    
    const updateResponse = await fetch(
      `http://localhost:8000/api/books/${bookId}/name`,
      {
        method: 'PUT',
        body: formData
      }
    );
    
    if (!updateResponse.ok) {
      throw new Error('更新书名失败');
    }
    
    // 2. 同步豆瓣信息
    const syncResponse = await fetch(
      `http://localhost:8000/api/books/${bookId}/sync-douban`,
      { method: 'POST' }
    );
    
    const syncData = await syncResponse.json();
    
    if (syncData.success) {
      console.log('同步成功:', syncData);
      return syncData;
    } else {
      throw new Error(syncData.message);
    }
  } catch (error) {
    console.error('操作失败:', error);
    throw error;
  }
}

// 使用示例
fixBookInfo(6, '人类简史', '尤瓦尔·赫拉利')
  .then(data => {
    console.log('封面:', data.data.cover);
    console.log('评分:', data.data.rating);
  });
```

### 8. 代码结构

```
app/services/
├── rating_service.py          # 评分服务主文件
│   ├── DoubanService          # 豆瓣爬虫类
│   │   ├── search_book()      # 搜索图书
│   │   └── get_book_detail()  # 获取详情
│   └── RatingService          # 评分服务类
│       ├── fetch_douban_rating()      # 豆瓣评分
│       ├── fetch_google_books_rating() # Google评分
│       └── save_or_update_rating()    # 保存评分
```

### 9. 测试验证

运行测试脚本验证功能：

```bash
python test_douban_simple.py
```

测试结果：
- ✅ 评分获取成功（9.1/10）
- ✅ 封面URL获取成功
- ✅ 简介获取成功
- ✅ 出版社信息获取成功

### 10. 后续优化建议

1. **缓存机制**：添加Redis缓存豆瓣数据，减少请求
2. **批量更新**：支持批量刷新图书评分
3. **定时任务**：定期更新热门图书的评分
4. **封面下载**：可选下载封面到本地存储

### 11. 注意事项

1. **重启服务器**: 添加新接口后需要重启服务器
   ```bash
   # 停止当前服务器 (Ctrl+C)
   # 重新启动
   python run.py
   ```

2. **调用顺序**: 建议先调用 `update-name` 再调用 `sync-douban`

3. **豆瓣限制**: 豆瓣有反爬限制，每次请求间隔1-2秒

4. **备用方案**: 豆瓣失败时会自动尝试Google Books API
