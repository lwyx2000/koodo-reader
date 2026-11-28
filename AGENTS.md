# AGENTS.md - Agentic Coding Guidelines for Koodo Reader

## Project Overview

Koodo Reader is a web-based ebook reader built with React and TypeScript. The project now uses:
- **Frontend**: React 17 with TypeScript, Redux for state management
- **Backend**: Python FastAPI + SQLite database (in `/backend` directory)
- **Note**: Electron desktop app has been removed

## Project Structure

```
koodo-reader/
├── backend/                 # Python FastAPI backend
│   ├── app/
│   │   ├── api/           # API endpoints
│   │   ├── models/        # SQLAlchemy models
│   │   ├── schemas/       # Pydantic schemas
│   │   └── config.py      # Configuration
│   ├── storage/           # File storage
│   │   └── books/         # Book files
│   │       ├── epub/
│   │       ├── pdf/
│   │       └── kindle/
│   ├── database/          # SQLite database
│   ├── requirements.txt
│   └── run.py
├── server/                # Express proxy server
├── src/                   # React frontend
└── package.json
```

## Build, Lint, and Test Commands

### Development
```bash
# Start backend (Python FastAPI)
cd backend && pip install -r requirements.txt
python run.py

# Start Express proxy server
cd server && npm start

# Start React frontend
npm start:frontend
```

### Building
```bash
npm run build          # Build React app for production
```

### Testing
```bash
npm test               # Run React tests
npm test -- --testPathPattern=filename  # Single test
```

## Backend API Endpoints

### Books
| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/books/upload` | Upload book (supports fetch_rating=true) |
| GET | `/api/books` | List books |
| GET | `/api/books/{id}` | Get book |
| GET | `/api/books/key/{book_key}` | Get book by key |
| PUT | `/api/books/{id}` | Update book |
| DELETE | `/api/books/{id}` | Delete book |
| POST | `/api/books/{id}/restore` | Restore book |
| POST | `/api/books/{id}/fetch-rating` | Fetch rating (douban/google_books) |

### Reading Progress
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/progress/{book_key}` | Get progress |
| POST | `/api/progress/{book_key}` | Save progress |
| DELETE | `/api/progress/{book_key}` | Delete progress |

### Bookmarks
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/bookmarks/{book_key}` | List bookmarks |
| POST | `/api/bookmarks` | Create bookmark |
| PUT | `/api/bookmarks/{id}` | Update bookmark |
| DELETE | `/api/bookmarks/{id}` | Delete bookmark |

### Notes
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/notes/{book_key}` | List notes |
| GET | `/api/notes` | List all notes |
| POST | `/api/notes` | Create note |
| PUT | `/api/notes/{id}` | Update note |
| DELETE | `/api/notes/{id}` | Delete note |

### Tags
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/tags` | List tags |
| POST | `/api/tags` | Create tag |
| PUT | `/api/tags/{id}` | Update tag |
| DELETE | `/api/tags/{id}` | Delete tag |
| POST | `/api/tags/book` | Add tag to book |
| DELETE | `/api/tags/book/{book_id}/{tag_id}` | Remove tag from book |
| GET | `/api/tags/book/{book_id}` | Get book tags |

### Kindle
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/kindle/formats` | Supported formats |
| POST | `/api/kindle/import/file` | Import file |
| POST | `/api/kindle/import/folder` | Import folder (USB mode) |
| GET | `/api/kindle/history` | Import history |
| GET | `/api/kindle/status/{id}` | Import status |

### Settings
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/settings` | Get all settings |
| GET | `/api/settings/key/{key}` | Get setting |
| PUT | `/api/settings` | Bulk update settings |
| PUT | `/api/settings/{key}` | Update setting |

### System
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Health check |
| GET | `/api/stats` | Library statistics |

## Database Schema

### Tables
- **books**: Book metadata (includes rating from Douban/Google Books)
- **reading_progress**: Reading progress
- **bookmarks**: Bookmarks
- **notes**: Notes and highlights
- **tags**: Book tags
- **book_tags**: Book-Tag relationship
- **user_settings**: User settings
- **kindle_imports**: Kindle import history

### Douban Integration
- Upload with `fetch_rating=true` to automatically get book info
- Rating data includes: douban_rating, douban_votes, average_rating
- Manual refresh via `/api/books/{id}/fetch-rating?source=douban`

## Code Style Guidelines

### File Organization
- Each component has three files:
  - `index.tsx` - exports
  - `component.tsx` - implementation
  - `interface.tsx` - types
- Use this pattern for all new features

### TypeScript
- Target: ES5
- Strict mode enabled
- `noImplicitAny: false` allowed
- Use explicit types for props and state

### React Components
- Uses **class components** (not hooks)
- Extend `React.Component<Props, State>`
- Props/State in separate `interface.tsx`

### Redux
- Store in `src/store/index.tsx`
- Reducers in `src/store/reducers/`
- Use Redux Thunk

### Naming
- Files: camelCase
- Components: PascalCase
- Interfaces: PascalCase

### Import Order
1. React imports
2. External libraries
3. CSS
4. Internal modules
5. Assets

## Common Patterns

### Component Template
```typescript
import React from "react";
import "./component.css";
import { ComponentProps, ComponentState } from "./interface";

class MyComponent extends React.Component<ComponentProps, ComponentState> {
  constructor(props: ComponentProps) {
    super(props);
    this.state = { /* initial state */ };
  }

  render() {
    return (/* JSX */);
  }
}

export default MyComponent;
```

## Running the Application

1. **Start Python Backend**:
```bash
cd backend
pip install -r requirements.txt
python run.py
```
Backend runs on port 8000 by default.

2. **Start Express Proxy**:
```bash
cd server
npm install
npm start
```
Proxy runs on port 3001.

3. **Start React Frontend**:
```bash
npm start:frontend
```
Frontend runs on port 3000.

## Important Notes

- Node.js >=20.0.0 required
- Python 3.8+ required for backend
- No existing test suite
- Uses Create React App (react-scripts 5.0.1)
- ESLint uses `react-app` preset
- Books are stored in backend (no localforage for books)
- Other data (notes, bookmarks, settings) still uses localforage
