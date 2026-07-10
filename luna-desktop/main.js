const { app, BrowserWindow, ipcMain, dialog, Notification, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { exec } = require('child_process');
const Database = require('better-sqlite3');

let win;
let db;
const OLLAMA_URL = 'http://127.0.0.1:11434';

// ---------- DB SETUP ----------
function initDb() {
  const dbPath = path.join(app.getPath('userData'), 'luna.db');
  db = new Database(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS memories (id INTEGER PRIMARY KEY AUTOINCREMENT, content TEXT, created_at TEXT);
    CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, content TEXT, created_at TEXT);
    CREATE TABLE IF NOT EXISTS todos (id INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT, done INTEGER DEFAULT 0, created_at TEXT);
    CREATE TABLE IF NOT EXISTS reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT, due_at TEXT, fired INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS chat_history (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, content TEXT, created_at TEXT);
    CREATE TABLE IF NOT EXISTS permissions_log (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT, detail TEXT, created_at TEXT);
  `);
}

function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
function logPermission(action, detail) {
  db.prepare('INSERT INTO permissions_log (action, detail, created_at) VALUES (?, ?, ?)').run(action, detail, new Date().toISOString());
}

// ---------- WINDOW ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

app.whenReady().then(() => {
  initDb();
  createWindow();
  startReminderLoop();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------- REMINDERS ----------
function startReminderLoop() {
  setInterval(() => {
    const now = new Date().toISOString();
    const due = db.prepare('SELECT * FROM reminders WHERE fired = 0 AND due_at <= ?').all(now);
    for (const r of due) {
      if (Notification.isSupported()) {
        new Notification({ title: 'Luna reminder', body: r.text }).show();
      }
      db.prepare('UPDATE reminders SET fired = 1 WHERE id = ?').run(r.id);
    }
  }, 30 * 1000);
}

// ---------- OLLAMA HELPERS ----------
function ollamaChat(model, messages, onChunk) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ model, messages, stream: true });
    const req = http.request(
      `${OLLAMA_URL}/api/chat`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' } },
      (res) => {
        let full = '';
        res.on('data', (chunk) => {
          const lines = chunk.toString().split('\n').filter(Boolean);
          for (const line of lines) {
            try {
              const parsed = JSON.parse(line);
              if (parsed.message && parsed.message.content) {
                full += parsed.message.content;
                onChunk(parsed.message.content);
              }
            } catch (e) { /* ignore partial json */ }
          }
        });
        res.on('end', () => resolve(full));
      }
    );
    req.on('error', (err) => reject(err));
    req.write(body);
    req.end();
  });
}

function ollamaGenerateOnce(model, prompt) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ model, prompt, stream: false });
    const req = http.request(
      `${OLLAMA_URL}/api/generate`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data).response);
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function listOllamaModels() {
  return new Promise((resolve) => {
    http.get(`${OLLAMA_URL}/api/tags`, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data).models.map((m) => m.name));
        } catch {
          resolve([]);
        }
      });
    }).on('error', () => resolve([]));
  });
}

// ---------- INTENT ROUTING ----------
// Lightweight rule-based router: catches clear task commands before falling
// back to open-ended conversation with the LLM. Keeps automation fast and
// deterministic instead of depending on the model to call "tools".
function parseIntent(text) {
  const t = text.trim();
  const lower = t.toLowerCase();

  let m;
  if ((m = lower.match(/^(?:create |add |make )?(?:a )?note[:\-]?\s*(.*)/)) && lower.includes('note')) {
    return { type: 'note', content: m[1] || t };
  }
  if (lower.match(/\b(to-?do|todo)\b/)) {
    const content = t.replace(/^(add|create) (a )?(to-?do|todo)( item)?[:\-]?\s*/i, '');
    return { type: 'todo', content };
  }
  if ((m = lower.match(/remind me (?:to |about )?(.*?)(?: at | on |$)(.*)/))) {
    return { type: 'reminder', text: m[1], when: m[2] || '' };
  }
  if ((m = lower.match(/^open (.+)/))) {
    return { type: 'open_app', app: m[1].trim() };
  }
  if ((m = lower.match(/find (?:my )?(.+)|search (?:for )?(.+)/))) {
    return { type: 'search_files', query: (m[1] || m[2] || '').trim() };
  }
  if (lower.includes('organize') && lower.includes('download')) {
    return { type: 'organize_downloads' };
  }
  return { type: 'chat' };
}

function tryOpenApp(name) {
  const platform = process.platform;
  const clean = name.toLowerCase();
  const map = {
    win32: {
      spotify: 'start spotify:',
      notepad: 'start notepad',
      calculator: 'start calc',
      calendar: 'start outlookcal:',
      browser: 'start msedge',
      chrome: 'start chrome',
      vscode: 'code',
      explorer: 'start explorer',
    },
    darwin: {
      spotify: 'open -a Spotify',
      notes: 'open -a Notes',
      calculator: 'open -a Calculator',
      calendar: 'open -a Calendar',
      browser: 'open -a Safari',
      chrome: 'open -a "Google Chrome"',
      vscode: 'open -a "Visual Studio Code"',
      finder: 'open .',
    },
    linux: {
      spotify: 'spotify',
      calculator: 'gnome-calculator',
      browser: 'xdg-open https://',
      files: 'nautilus',
    },
  };
  const table = map[platform] || map.linux;
  const cmd = table[clean];
  return new Promise((resolve) => {
    if (!cmd) return resolve({ ok: false, message: `I don't know how to open "${name}" on this OS yet.` });
    exec(cmd, (err) => {
      resolve({ ok: !err, message: err ? `Couldn't open ${name}: ${err.message}` : `Opened ${name}.` });
    });
  });
}

function searchLocalFiles(query, roots) {
  const results = [];
  const q = query.toLowerCase();
  function walk(dir, depth) {
    if (depth > 3 || results.length >= 25) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= 25) return;
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1);
      } else if (e.name.toLowerCase().includes(q)) {
        results.push(full);
      }
    }
  }
  for (const r of roots) walk(r, 0);
  return results;
}

function organizeDownloads() {
  const dlDir = path.join(os.homedir(), 'Downloads');
  if (!fs.existsSync(dlDir)) return { ok: false, message: 'Downloads folder not found.' };
  const buckets = {
    Images: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'],
    Documents: ['.pdf', '.doc', '.docx', '.txt', '.md', '.xlsx', '.pptx'],
    Videos: ['.mp4', '.mov', '.mkv', '.avi'],
    Audio: ['.mp3', '.wav', '.flac'],
    Archives: ['.zip', '.rar', '.7z', '.tar', '.gz'],
    Other: [],
  };
  let moved = 0;
  const entries = fs.readdirSync(dlDir, { withFileTypes: true });
  for (const e of entries) {
    if (!e.isFile()) continue;
    const ext = path.extname(e.name).toLowerCase();
    let bucket = 'Other';
    for (const [name, exts] of Object.entries(buckets)) {
      if (exts.includes(ext)) { bucket = name; break; }
    }
    const bucketDir = path.join(dlDir, bucket);
    if (!fs.existsSync(bucketDir)) fs.mkdirSync(bucketDir);
    const dest = path.join(bucketDir, e.name);
    if (!fs.existsSync(dest)) {
      fs.renameSync(path.join(dlDir, e.name), dest);
      moved++;
    }
  }
  return { ok: true, message: `Organized ${moved} file(s) in Downloads by type.` };
}

// ---------- IPC ----------
ipcMain.handle('settings:get', () => ({
  userName: getSetting('userName', ''),
  assistantName: getSetting('assistantName', 'Luna'),
  language: getSetting('language', 'English'),
  theme: getSetting('theme', 'dark'),
  model: getSetting('model', 'qwen2.5:7b-instruct'),
  personality: getSetting('personality', 'friendly and concise'),
  responseLength: getSetting('responseLength', 'concise'),
  onboarded: getSetting('onboarded', '0'),
}));

ipcMain.handle('settings:save', (_e, payload) => {
  for (const [k, v] of Object.entries(payload)) setSetting(k, String(v));
  return true;
});

ipcMain.handle('models:list', () => listOllamaModels());

ipcMain.handle('system:ram', () => Math.round(os.totalmem() / 1024 / 1024 / 1024));

ipcMain.handle('memory:add', (_e, content) => {
  db.prepare('INSERT INTO memories (content, created_at) VALUES (?, ?)').run(content, new Date().toISOString());
  return true;
});
ipcMain.handle('memory:list', () => db.prepare('SELECT * FROM memories ORDER BY id DESC').all());
ipcMain.handle('memory:delete', (_e, id) => {
  db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  return true;
});
ipcMain.handle('memory:clear', () => {
  db.prepare('DELETE FROM memories').run();
  return true;
});

ipcMain.handle('notes:list', () => db.prepare('SELECT * FROM notes ORDER BY id DESC').all());
ipcMain.handle('notes:add', (_e, { title, content }) => {
  db.prepare('INSERT INTO notes (title, content, created_at) VALUES (?, ?, ?)').run(title, content, new Date().toISOString());
  return true;
});

ipcMain.handle('todos:list', () => db.prepare('SELECT * FROM todos ORDER BY id DESC').all());
ipcMain.handle('todos:add', (_e, task) => {
  db.prepare('INSERT INTO todos (task, created_at) VALUES (?, ?)').run(task, new Date().toISOString());
  return true;
});
ipcMain.handle('todos:toggle', (_e, id) => {
  db.prepare('UPDATE todos SET done = 1 - done WHERE id = ?').run(id);
  return true;
});

ipcMain.handle('reminders:list', () => db.prepare('SELECT * FROM reminders ORDER BY due_at ASC').all());
ipcMain.handle('reminders:add', (_e, { text, due_at }) => {
  db.prepare('INSERT INTO reminders (text, due_at) VALUES (?, ?)').run(text, due_at);
  return true;
});

ipcMain.handle('permissions:log', () => db.prepare('SELECT * FROM permissions_log ORDER BY id DESC LIMIT 100').all());
ipcMain.handle('privacy:clearAll', () => {
  db.exec(`DELETE FROM memories; DELETE FROM notes; DELETE FROM todos; DELETE FROM reminders;
            DELETE FROM chat_history; DELETE FROM permissions_log;`);
  return true;
});

ipcMain.handle('history:list', () => db.prepare('SELECT * FROM chat_history ORDER BY id ASC').all());
ipcMain.handle('history:clear', () => {
  db.prepare('DELETE FROM chat_history').run();
  return true;
});

ipcMain.handle('files:select', async () => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'Documents', extensions: ['pdf', 'txt', 'md'] }],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('files:summarize', async (_e, filePath) => {
  logPermission('read_file', filePath);
  const ext = path.extname(filePath).toLowerCase();
  let text = '';
  if (ext === '.pdf') {
    const pdfParse = require('pdf-parse');
    const buf = fs.readFileSync(filePath);
    const parsed = await pdfParse(buf);
    text = parsed.text;
  } else {
    text = fs.readFileSync(filePath, 'utf-8');
  }
  const model = getSetting('model', 'qwen2.5:7b-instruct');
  const clipped = text.slice(0, 12000);
  const summary = await ollamaGenerateOnce(model, `Summarize the following document in a few clear bullet points:\n\n${clipped}`);
  return summary;
});

ipcMain.handle('task:run', async (_e, message) => {
  const intent = parseIntent(message);
  switch (intent.type) {
    case 'note': {
      const content = intent.content || message;
      db.prepare('INSERT INTO notes (title, content, created_at) VALUES (?, ?, ?)').run(
        content.slice(0, 40) || 'Note', content, new Date().toISOString()
      );
      return { handled: true, reply: `Saved a note: "${content}"` };
    }
    case 'todo': {
      const content = intent.content || message;
      db.prepare('INSERT INTO todos (task, created_at) VALUES (?, ?)').run(content, new Date().toISOString());
      return { handled: true, reply: `Added to your to-do list: "${content}"` };
    }
    case 'reminder': {
      const due = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // default: 1hr out (demo-simple)
      db.prepare('INSERT INTO reminders (text, due_at) VALUES (?, ?)').run(intent.text || message, due);
      return { handled: true, reply: `Reminder set: "${intent.text}". I'll notify you (demo default: ~1 hour from now — set an exact time in the Reminders panel).` };
    }
    case 'open_app': {
      logPermission('open_app', intent.app);
      const r = await tryOpenApp(intent.app);
      return { handled: true, reply: r.message };
    }
    case 'search_files': {
      logPermission('search_files', intent.query);
      const roots = [path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop')].filter(fs.existsSync);
      const results = searchLocalFiles(intent.query, roots);
      const reply = results.length
        ? `Found ${results.length} match(es):\n` + results.slice(0, 10).map((r) => `• ${r}`).join('\n')
        : `No files found matching "${intent.query}" in Documents, Downloads, or Desktop.`;
      return { handled: true, reply };
    }
    case 'organize_downloads': {
      logPermission('organize_downloads', 'Downloads folder');
      const r = organizeDownloads();
      return { handled: true, reply: r.message };
    }
    default:
      return { handled: false };
  }
});

ipcMain.on('chat:send', async (event, { messages }) => {
  const model = getSetting('model', 'qwen2.5:7b-instruct');
  db.prepare('INSERT INTO chat_history (role, content, created_at) VALUES (?, ?, ?)').run(
    'user', messages[messages.length - 1].content, new Date().toISOString()
  );
  try {
    const full = await ollamaChat(model, messages, (chunk) => {
      event.sender.send('chat:chunk', chunk);
    });
    db.prepare('INSERT INTO chat_history (role, content, created_at) VALUES (?, ?, ?)').run(
      'assistant', full, new Date().toISOString()
    );
    event.sender.send('chat:done', full);
  } catch (err) {
    event.sender.send('chat:error', `Couldn't reach the local model. Is Ollama running? (${err.message})`);
  }
});
