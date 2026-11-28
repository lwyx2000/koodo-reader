// Koodo Reader Server - Express Backend
// This server proxies requests to Python FastAPI backend and serves static files

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const http = require('http');

const app = express();
const PORT = process.env.PORT || 3001;
const PYTHON_API_PORT = process.env.PYTHON_API_PORT || 8000;
const PYTHON_API_HOST = process.env.PYTHON_API_HOST || 'localhost';

// Middleware
app.use(cors());
app.use(express.json());

// Create proxy to Python API
const apiProxy = http.createClient(3000, 'localhost', {
  timeout: 60000
});

function proxyRequest(req, res, targetPath) {
  const options = {
    host: PYTHON_API_HOST,
    port: PYTHON_API_PORT,
    path: targetPath,
    method: req.method,
    headers: req.headers
  };

  const proxyReq = http.request(options, (proxyRes) => {
    // Handle file download
    if (proxyRes.headers['content-type'] && 
        proxyRes.headers['content-type'].includes('application/octet-stream')) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', proxyRes.headers['content-disposition'] || 'attachment');
    } else {
      res.setHeader('Content-Type', 'application/json');
    }
    
    res.writeHead(proxyRes.statusCode);
    proxyRes.pipe(res, { end: true });
  });

  proxyReq.on('error', (err) => {
    console.error(`Proxy error for ${targetPath}:`, err.message);
    res.status(502).json({ error: 'Backend API unavailable', details: err.message });
  });

  if (req.body) {
    proxyReq.write(JSON.stringify(req.body));
  }
  req.pipe(proxyReq, { end: true });
}

// Health check - check Python API
app.get('/api/health', (req, res) => {
  const checkPython = () => {
    const req = http.get(`http://${PYTHON_API_HOST}:${PYTHON_API_PORT}/api/health`, (pythonRes) => {
      let data = '';
      pythonRes.on('data', chunk => data += chunk);
      pythonRes.on('end', () => {
        try {
          const pythonData = JSON.parse(data);
          res.json({
            status: 'OK',
            python_api: 'connected',
            python_version: pythonData.version,
            message: 'Koodo Reader Server is running'
          });
        } catch(e) {
          res.json({
            status: 'OK',
            python_api: 'connected',
            message: 'Koodo Reader Server is running'
          });
        }
      });
    });
    req.on('error', () => {
      res.json({
        status: 'OK',
        python_api: 'disconnected',
        message: 'Koodo Reader Server is running (Python API not available)'
      });
    });
    req.setTimeout(3000);
  };
  checkPython();
});

// Books API - Proxy to Python
app.post('/api/books/upload', (req, res) => {
  // For file uploads, we need special handling
  // This is handled by the Python API directly
  proxyRequest(req, res, '/api/books/upload');
});

app.get('/api/books', (req, res) => {
  const query = new URLSearchParams(req.query).toString();
  proxyRequest(req, res, `/api/books?${query}`);
});

app.get('/api/books/:id', (req, res) => {
  proxyRequest(req, res, `/api/books/${req.params.id}`);
});

app.put('/api/books/:id', (req, res) => {
  proxyRequest(req, res, `/api/books/${req.params.id}`);
});

app.delete('/api/books/:id', (req, res) => {
  proxyRequest(req, res, `/api/books/${req.params.id}`);
});

app.get('/api/books/:id/download', (req, res) => {
  proxyRequest(req, res, `/api/books/${req.params.id}/download`);
});

// Progress API
app.get('/api/progress/:bookKey', (req, res) => {
  proxyRequest(req, res, `/api/progress/${req.params.bookKey}`);
});

app.post('/api/progress/:bookKey', (req, res) => {
  proxyRequest(req, res, `/api/progress/${req.params.bookKey}`);
});

// Bookmarks API
app.get('/api/bookmarks/:bookKey', (req, res) => {
  proxyRequest(req, res, `/api/bookmarks/${req.params.bookKey}`);
});

app.post('/api/bookmarks', (req, res) => {
  proxyRequest(req, res, '/api/bookmarks');
});

app.put('/api/bookmarks/:id', (req, res) => {
  proxyRequest(req, res, `/api/bookmarks/${req.params.id}`);
});

app.delete('/api/bookmarks/:id', (req, res) => {
  proxyRequest(req, res, `/api/bookmarks/${req.params.id}`);
});

// Notes API
app.get('/api/notes/:bookKey', (req, res) => {
  proxyRequest(req, res, `/api/notes/${req.params.bookKey}`);
});

app.post('/api/notes', (req, res) => {
  proxyRequest(req, res, '/api/notes');
});

app.put('/api/notes/:id', (req, res) => {
  proxyRequest(req, res, `/api/notes/${req.params.id}`);
});

app.delete('/api/notes/:id', (req, res) => {
  proxyRequest(req, res, `/api/notes/${req.params.id}`);
});

// Tags API
app.get('/api/tags', (req, res) => {
  proxyRequest(req, res, '/api/tags');
});

app.post('/api/tags', (req, res) => {
  proxyRequest(req, res, '/api/tags');
});

app.put('/api/tags/:id', (req, res) => {
  proxyRequest(req, res, `/api/tags/${req.params.id}`);
});

app.delete('/api/tags/:id', (req, res) => {
  proxyRequest(req, res, `/api/tags/${req.params.id}`);
});

// Settings API
app.get('/api/settings', (req, res) => {
  proxyRequest(req, res, '/api/settings');
});

app.put('/api/settings', (req, res) => {
  proxyRequest(req, res, '/api/settings');
});

// Kindle API
app.get('/api/kindle/formats', (req, res) => {
  proxyRequest(req, res, '/api/kindle/formats');
});

app.post('/api/kindle/import/file', (req, res) => {
  proxyRequest(req, res, '/api/kindle/import/file');
});

app.post('/api/kindle/import/folder', (req, res) => {
  proxyRequest(req, res, '/api/kindle/import/folder');
});

app.get('/api/kindle/history', (req, res) => {
  proxyRequest(req, res, '/api/kindle/history');
});

app.get('/api/kindle/status/:id', (req, res) => {
  proxyRequest(req, res, `/api/kindle/status/${req.params.id}`);
});

// Stats API
app.get('/api/stats', (req, res) => {
  proxyRequest(req, res, '/api/stats');
});

// Serve static files from React build
const distDir = path.join(__dirname, '..', 'build');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  console.log(`Serving static files from: ${distDir}`);

  // SPA fallback
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api/')) {
      res.sendFile(path.join(distDir, 'index.html'));
    }
  });
} else {
  console.log(`No static files to serve (${distDir} does not exist)`);
}

// Start server
app.listen(PORT, () => {
  console.log(`Koodo Reader Server running on port ${PORT}`);
  console.log(`API available at: http://localhost:${PORT}/api`);
  console.log(`Python API should be running on: http://localhost:${PYTHON_API_PORT}`);
});

module.exports = app;
