// 加载环境变量
require('dotenv').config();

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const http = require('http');

const app = express();
const PORT = process.env.PORT || 3001;
const PYTHON_API_PORT = process.env.PYTHON_API_PORT || 8000;
const PYTHON_API_HOST = process.env.PYTHON_API_HOST || 'localhost';

// 显示当前工作目录
console.log('Current working directory:', process.cwd());
console.log('__dirname:', __dirname);

// 日志中间件
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} ${res.statusCode} ${duration}ms`);
  });
  next();
});

// 中间件
app.use(cors());
app.use(express.json());

// 书籍存储目录配置 - 可通过环境变量设置
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
const BOOKS_DIR = path.join(UPLOADS_DIR, 'ebook');
console.log(`Books will be stored in: ${BOOKS_DIR}`);

// 确保uploads和ebook目录存在
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  console.log(`Created uploads directory: ${UPLOADS_DIR}`);
}
if (!fs.existsSync(BOOKS_DIR)) {
  fs.mkdirSync(BOOKS_DIR, { recursive: true });
  console.log(`Created ebook directory: ${BOOKS_DIR}`);
}

// 检查目录权限
try {
  const testFile = path.join(BOOKS_DIR, '.permission-test');
  fs.writeFileSync(testFile, 'test');
  fs.unlinkSync(testFile);
  console.log(`Directory ${BOOKS_DIR} is writable`);
} catch (error) {
  console.error(`WARNING: Directory ${BOOKS_DIR} is not writable:`, error);
}

// 配置multer用于文件上传
const storage = multer.diskStorage({
  destination: function(req, file, cb) {
    console.log(`Setting destination to: ${BOOKS_DIR}`);
    
    // 确保目录存在
    if (!fs.existsSync(BOOKS_DIR)) {
      console.log(`Directory ${BOOKS_DIR} does not exist, creating it...`);
      fs.mkdirSync(BOOKS_DIR, { recursive: true });
    }
    
    // 检查目录权限
    try {
      const testFile = path.join(BOOKS_DIR, '.multer-test');
      fs.writeFileSync(testFile, 'test');
      fs.unlinkSync(testFile);
      console.log(`Confirmed directory ${BOOKS_DIR} is writable for multer`);
    } catch (error) {
      console.error(`ERROR: Directory ${BOOKS_DIR} is not writable for multer:`, error);
    }
    
    cb(null, BOOKS_DIR);
  },
  filename: function(req, file, cb) {
    // 使用原始文件名
    console.log(`Setting filename to: ${file.originalname}`);
    cb(null, file.originalname);
  }
});

// 设置文件大小限制 (默认100MB，可通过环境变量配置)
const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE || 100) * 1024 * 1024; // MB to bytes
const upload = multer({ 
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE
  }
});

// 打印multer配置
console.log('Multer configuration:');
console.log('- Storage type:', storage.getFilename ? 'diskStorage' : 'unknown');
console.log('- Max file size:', `${MAX_FILE_SIZE / (1024 * 1024)}MB`);

// 书籍上传接口

// ===== AI provider config (OpenAI-compatible) =====
// Stored outside ebook dir so it is never listed as a book. API key stays server-side.
const AI_CONFIG_DIR = process.env.AI_CONFIG_DIR || path.join(UPLOADS_DIR, 'ai');
const AI_CONFIG_PATH = path.join(AI_CONFIG_DIR, 'config.json');
if (!fs.existsSync(AI_CONFIG_DIR)) {
  fs.mkdirSync(AI_CONFIG_DIR, { recursive: true });
}
function readAiConfig() {
  try {
    if (!fs.existsSync(AI_CONFIG_PATH)) return { enabled: false, baseUrl: '', apiKey: '', model: '' };
    const c = JSON.parse(fs.readFileSync(AI_CONFIG_PATH, 'utf8'));
    return {
      enabled: !!c.enabled,
      baseUrl: c.baseUrl || '',
      apiKey: c.apiKey || '',
      model: c.model || '',
      updatedAt: c.updatedAt || ''
    };
  } catch (e) {
    console.error('Read AI config error:', e);
    return { enabled: false, baseUrl: '', apiKey: '', model: '' };
  }
}
function maskKey(k) {
  if (!k) return '';
  return k.length <= 8 ? '****' : k.slice(0, 4) + '****' + k.slice(-4);
}

app.get('/api/ai/config', (req, res) => {
  const c = readAiConfig();
  res.json({
    enabled: c.enabled,
    baseUrl: c.baseUrl,
    apiKeyMasked: maskKey(c.apiKey),
    model: c.model,
    updatedAt: c.updatedAt
  });
});

app.post('/api/ai/config', (req, res) => {
  const b = req.body || {};
  const baseUrl = String(b.baseUrl || '').trim().replace(/\/+$/, '');
  const model = String(b.model || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const prev = readAiConfig();
  const cfg = {
    enabled: !!b.enabled,
    baseUrl,
    apiKey: apiKey || prev.apiKey,
    model,
    updatedAt: new Date().toISOString()
  };
  if (!baseUrl || !cfg.apiKey || !model) {
    return res.status(400).json({ error: 'baseUrl, apiKey and model are required' });
  }
  try {
    fs.writeFileSync(AI_CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    res.json({ ok: true, enabled: cfg.enabled, baseUrl, apiKeyMasked: maskKey(cfg.apiKey), model, updatedAt: cfg.updatedAt });
  } catch (e) {
    console.error('Save AI config error:', e);
    res.status(500).json({ error: 'Failed to save AI config' });
  }
});

app.delete('/api/ai/config', (req, res) => {
  try {
    if (fs.existsSync(AI_CONFIG_PATH)) fs.unlinkSync(AI_CONFIG_PATH);
    res.json({ ok: true });
  } catch (e) {
    console.error('Delete AI config error:', e);
    res.status(500).json({ error: 'Failed to delete AI config' });
  }
});

// POST /api/ai/chat: OpenAI-compatible streaming proxy.
// body: { prompt, system?, stream?, temperature? }
app.post('/api/ai/chat', async (req, res) => {
  const c = readAiConfig();
  if (!c.enabled || !c.baseUrl || !c.apiKey || !c.model) {
    return res.status(400).json({ error: 'AI provider not configured' });
  }
  const b = req.body || {};
  const prompt = String(b.prompt || '');
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });
  const system = String(b.system || 'You are a helpful assistant.');
  const useStream = b.stream !== false;
  const payload = {
    model: c.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt }
    ],
    stream: useStream,
    temperature: typeof b.temperature === 'number' ? b.temperature : 0.3
  };
  const url = c.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  try {
    const upstream = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + c.apiKey
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000)
    });
    if (!upstream.ok) {
      const txt = await upstream.text();
      console.error('AI upstream error', upstream.status, txt.slice(0, 300));
      return res.status(502).json({ error: 'AI provider error: ' + upstream.status, detail: txt.slice(0, 300) });
    }
    if (useStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line || !line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          try {
            const obj = JSON.parse(data);
            const delta = obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content;
            if (delta) res.write('data: ' + JSON.stringify({ text: delta }) + '\n\n');
          } catch (e) { /* ignore malformed chunk */ }
        }
      }
      res.write('data: ' + JSON.stringify({ done: true }) + '\n\n');
      res.end();
    } else {
      const obj = await upstream.json();
      const text = obj.choices && obj.choices[0] && obj.choices[0].message && obj.choices[0].message.content;
      res.json({ text: text || '' });
    }
  } catch (e) {
    console.error('AI proxy error:', e);
    if (!res.headersSent) res.status(502).json({ error: 'AI request failed: ' + (e.message || e) });
    else res.end();
  }
});

// 实际探测 OpenAI 兼容接口。配置可以来自表单（未保存也能测）或服务端已保存的配置。
async function doAiPing(c, res) {
  const baseUrl = String(c.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(c.apiKey || '').trim();
  const model = String(c.model || '').trim();
  if (!baseUrl || !apiKey || !model) {
    return res.status(400).json({ ok: false, error: '请先填写接口地址、API Key 和模型，再测试连接' });
  }
  try {
    const upstream = await fetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with OK only.' }], stream: false, max_tokens: 5 }),
      signal: AbortSignal.timeout(20000)
    });
    const txt = await upstream.text();
    res.json({ ok: upstream.ok, status: upstream.status, detail: txt.slice(0, 300) });
  } catch (e) {
    res.json({ ok: false, error: e.message || String(e) });
  }
}

// GET：兼容旧前端，用服务端已保存的配置
app.get('/api/ai/ping', async (req, res) => {
  const c = readAiConfig();
  if (!c.enabled) {
    return res.status(400).json({ ok: false, error: 'AI 未启用，请先保存配置并勾选「启用自定义 AI」' });
  }
  await doAiPing(c, res);
});

// POST：用请求里带的临时配置测试，留空的字段回退到已保存配置。
// 这样在设置页填完就能点「测试连接」，不必先保存。
app.post('/api/ai/ping', async (req, res) => {
  const b = req.body || {};
  const saved = readAiConfig();
  await doAiPing({
    baseUrl: b.baseUrl || saved.baseUrl,
    apiKey: b.apiKey || saved.apiKey,
    model: b.model || saved.model
  }, res);
});

app.post('/api/books/upload', function(req, res) {
  console.log('Received upload request');
  console.log('Request body:', req.body);
  console.log('Request files:', req.files);
  
  upload.single('file')(req, res, function(err) {
    if (err) {
      console.error('Multer error:', err);
      return res.status(500).json({ error: 'Upload failed', details: err.message });
    }
    
    try {
      if (!req.file) {
        console.error('Upload error: No file uploaded');
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const { key, format } = req.body;
      const filePath = path.join(BOOKS_DIR, req.file.filename);
      
      console.log(`Book uploaded: ${key}.${format} (${Math.round(req.file.size / 1024 / 1024 * 100) / 100}MB)`);
      console.log(`File saved to: ${filePath}`);
      console.log(`File exists: ${fs.existsSync(filePath)}`);
      
      // 检查文件是否确实被保存
      if (!fs.existsSync(filePath)) {
        console.error(`ERROR: File was not saved to ${filePath}`);
        
        // 检查multer的临时文件
        console.log('Multer file object:', req.file);
        
        // 尝试手动复制文件
        if (req.file.path && fs.existsSync(req.file.path)) {
          console.log(`Trying to manually copy file from ${req.file.path} to ${filePath}`);
          fs.copyFileSync(req.file.path, filePath);
          console.log(`Manual copy successful: ${fs.existsSync(filePath)}`);
        }
      } else {
        const stats = fs.statSync(filePath);
        console.log(`File size on disk: ${Math.round(stats.size / 1024 / 1024 * 100) / 100}MB`);
      }
      
      res.json({ 
        message: 'Book uploaded successfully',
        filename: req.file.filename,
        key,
        format,
        path: filePath
      });
    } catch (error) {
      console.error('Upload error:', error);
      res.status(500).json({ error: 'Upload failed', details: error.message });
    }
  });
});

// 辅助函数：查找文件的所有可能位置
function findFilePath(filename) {
  // 首先检查标准目录
  const ebookPath = path.join(BOOKS_DIR, filename);
  if (fs.existsSync(ebookPath)) {
    return ebookPath;
  }
  
  // 然后检查uploads根目录
  const uploadsPath = path.join(UPLOADS_DIR, filename);
  if (fs.existsSync(uploadsPath)) {
    console.log(`Found book in uploads directory instead of ebook subdirectory: ${uploadsPath}`);
    return uploadsPath;
  }
  
  // 文件不存在
  return null;
}

// 书籍下载接口
app.get('/api/books/:filename', (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = findFilePath(filename);
    
    if (!filePath) {
      console.error(`Download error: Book not found - ${filename}`);
      return res.status(404).json({ error: 'Book not found' });
    }
    
    const stats = fs.statSync(filePath);
    console.log(`Book downloaded: ${filename} (${Math.round(stats.size / 1024 / 1024 * 100) / 100}MB)`);
    
    res.sendFile(filePath);
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).json({ error: 'Download failed' });
  }
});

// 检查书籍是否存在
app.head('/api/books/:filename', (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = findFilePath(filename);
    
    if (filePath) {
      res.status(200).end();
    } else {
      res.status(404).end();
    }
  } catch (error) {
    console.error('Check existence error:', error);
    res.status(500).end();
  }
});

// 删除书籍接口
app.delete('/api/books/:filename', (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = findFilePath(filename);
    
    if (!filePath) {
      // 即使文件不存在也返回成功，因为客户端需要继续执行后续逻辑
      console.log(`Delete requested for non-existent file: ${filename} - treating as success`);
      return res.json({ message: 'Book deleted successfully (file not found)' });
    }
    
    fs.unlinkSync(filePath);
    console.log(`Book deleted: ${filename}`);
    
    res.json({ message: 'Book deleted successfully' });
  } catch (error) {
    console.error('Delete error:', error);
    res.status(500).json({ error: 'Delete failed' });
  }
});

// 获取所有书籍列表
app.get('/api/books', (req, res) => {
  try {
    // 合并两个目录中的文件列表
    const ebookFiles = fs.readdirSync(BOOKS_DIR).map(file => ({
      file,
      path: path.join(BOOKS_DIR, file)
    }));
    
    // 检查直接在uploads目录下的文件（排除目录）
    const uploadsFiles = fs.readdirSync(UPLOADS_DIR)
      .filter(file => {
        const filePath = path.join(UPLOADS_DIR, file);
        return fs.statSync(filePath).isFile();
      })
      .map(file => ({
        file,
        path: path.join(UPLOADS_DIR, file)
      }));
    
    // 合并并去重（如果文件名相同，优先使用ebook目录的文件）
    const allFiles = [...ebookFiles];
    for (const uploadFile of uploadsFiles) {
      if (!allFiles.some(f => f.file === uploadFile.file)) {
        allFiles.push(uploadFile);
      }
    }
    
    // 转换为API响应格式
    const books = allFiles.map(({ file, path: filePath }) => {
      const stats = fs.statSync(filePath);
      return {
        filename: file,
        size: stats.size,
        modified: stats.mtime
      };
    });
    
    console.log(`Listed ${books.length} books`);
    res.json(books);
  } catch (error) {
    console.error('List books error:', error);
    res.status(500).json({ error: 'Failed to list books' });
  }
});

// 健康检查接口
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'Koodo Reader Server is running',
    config: {
      booksDir: BOOKS_DIR,
      maxFileSize: `${MAX_FILE_SIZE / (1024 * 1024)}MB`
    }
  });
});

// ===== Python FastAPI proxy (from dev branch) =====
function proxyRequest(req, res, targetPath) {
  const options = {
    host: PYTHON_API_HOST,
    port: PYTHON_API_PORT,
    path: targetPath,
    method: req.method,
    headers: req.headers
  };

  const proxyReq = http.request(options, (proxyRes) => {
    const contentType = proxyRes.headers['content-type'] || '';
    if (contentType.includes('application/octet-stream')) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', proxyRes.headers['content-disposition'] || 'attachment');
    } else {
      res.setHeader('Content-Type', contentType || 'application/json');
    }
    res.writeHead(proxyRes.statusCode);
    proxyRes.pipe(res, { end: true });
  });

  proxyReq.on('error', (err) => {
    console.error(`Proxy error for ${targetPath}:`, err.message);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Backend API unavailable', details: err.message });
    } else {
      res.end();
    }
  });

  if (req.body && Object.keys(req.body).length) {
    proxyReq.write(JSON.stringify(req.body));
  }
  req.pipe(proxyReq, { end: true });
}

app.get('/api/health/python', (req, res) => {
  const pyReq = http.get(`http://${PYTHON_API_HOST}:${PYTHON_API_PORT}/api/health`, (pyRes) => {
    let data = '';
    pyRes.on('data', chunk => data += chunk);
    pyRes.on('end', () => {
      res.json({ ok: true, status: pyRes.statusCode, body: data.slice(0, 500) });
    });
  });
  pyReq.on('error', (err) => {
    res.json({ ok: false, error: err.message });
  });
  pyReq.setTimeout(3000, () => pyReq.destroy());
});

// Progress API
app.get('/api/progress/:bookKey', (req, res) => proxyRequest(req, res, `/api/progress/${req.params.bookKey}`));
app.post('/api/progress/:bookKey', (req, res) => proxyRequest(req, res, `/api/progress/${req.params.bookKey}`));

// Bookmarks API
app.get('/api/bookmarks/:bookKey', (req, res) => proxyRequest(req, res, `/api/bookmarks/${req.params.bookKey}`));
app.post('/api/bookmarks', (req, res) => proxyRequest(req, res, '/api/bookmarks'));
app.put('/api/bookmarks/:id', (req, res) => proxyRequest(req, res, `/api/bookmarks/${req.params.id}`));
app.delete('/api/bookmarks/:id', (req, res) => proxyRequest(req, res, `/api/bookmarks/${req.params.id}`));

// Notes API
app.get('/api/notes/:bookKey', (req, res) => proxyRequest(req, res, `/api/notes/${req.params.bookKey}`));
app.post('/api/notes', (req, res) => proxyRequest(req, res, '/api/notes'));
app.put('/api/notes/:id', (req, res) => proxyRequest(req, res, `/api/notes/${req.params.id}`));
app.delete('/api/notes/:id', (req, res) => proxyRequest(req, res, `/api/notes/${req.params.id}`));

// Tags API
app.get('/api/tags', (req, res) => proxyRequest(req, res, '/api/tags'));
app.post('/api/tags', (req, res) => proxyRequest(req, res, '/api/tags'));
app.put('/api/tags/:id', (req, res) => proxyRequest(req, res, `/api/tags/${req.params.id}`));
app.delete('/api/tags/:id', (req, res) => proxyRequest(req, res, `/api/tags/${req.params.id}`));

// Settings API
app.get('/api/settings', (req, res) => proxyRequest(req, res, '/api/settings'));
app.put('/api/settings', (req, res) => proxyRequest(req, res, '/api/settings'));

// Kindle API
app.get('/api/kindle/formats', (req, res) => proxyRequest(req, res, '/api/kindle/formats'));
app.post('/api/kindle/import/file', (req, res) => proxyRequest(req, res, '/api/kindle/import/file'));
app.post('/api/kindle/import/folder', (req, res) => proxyRequest(req, res, '/api/kindle/import/folder'));
app.get('/api/kindle/history', (req, res) => proxyRequest(req, res, '/api/kindle/history'));
app.get('/api/kindle/status/:id', (req, res) => proxyRequest(req, res, `/api/kindle/status/${req.params.id}`));

// Stats API
app.get('/api/stats', (req, res) => proxyRequest(req, res, '/api/stats'));

// 服务静态文件：优先 server/dist，其次项目根目录 build
const distDir = path.join(__dirname, 'dist');
const buildDir = path.join(__dirname, '..', 'build');
const staticDir = fs.existsSync(distDir) ? distDir : (fs.existsSync(buildDir) ? buildDir : null);

if (staticDir) {
  app.use(express.static(staticDir));
  console.log(`Serving static files from: ${staticDir}`);

  // 所有不匹配的路由返回 index.html
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api/')) {
      res.sendFile(path.join(staticDir, 'index.html'));
    }
  });
} else {
  console.log(`No static files to serve (${distDir} or ${buildDir} do not exist)`);
}

// 启动服务器
app.listen(PORT, () => {
  console.log(`Koodo Reader Server running on port ${PORT}`);
  console.log(`API available at: http://localhost:${PORT}/api/health`);
  if (staticDir) {
    console.log(`Web app available at: http://localhost:${PORT}`);
  }
});

module.exports = app;