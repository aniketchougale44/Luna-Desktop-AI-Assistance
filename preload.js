const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('luna', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (payload) => ipcRenderer.invoke('settings:save', payload),
  listModels: () => ipcRenderer.invoke('models:list'),
  getRam: () => ipcRenderer.invoke('system:ram'),

  addMemory: (content) => ipcRenderer.invoke('memory:add', content),
  listMemories: () => ipcRenderer.invoke('memory:list'),
  deleteMemory: (id) => ipcRenderer.invoke('memory:delete', id),
  clearMemories: () => ipcRenderer.invoke('memory:clear'),

  listNotes: () => ipcRenderer.invoke('notes:list'),
  addNote: (note) => ipcRenderer.invoke('notes:add', note),

  listTodos: () => ipcRenderer.invoke('todos:list'),
  addTodo: (task) => ipcRenderer.invoke('todos:add', task),
  toggleTodo: (id) => ipcRenderer.invoke('todos:toggle', id),

  listReminders: () => ipcRenderer.invoke('reminders:list'),
  addReminder: (r) => ipcRenderer.invoke('reminders:add', r),

  permissionsLog: () => ipcRenderer.invoke('permissions:log'),
  clearAllData: () => ipcRenderer.invoke('privacy:clearAll'),

  listHistory: () => ipcRenderer.invoke('history:list'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),

  selectFile: () => ipcRenderer.invoke('files:select'),
  summarizeFile: (path) => ipcRenderer.invoke('files:summarize', path),

  runTask: (message) => ipcRenderer.invoke('task:run', message),

  sendChat: (messages) => ipcRenderer.send('chat:send', { messages }),
  onChatChunk: (cb) => ipcRenderer.on('chat:chunk', (_e, chunk) => cb(chunk)),
  onChatDone: (cb) => ipcRenderer.on('chat:done', (_e, full) => cb(full)),
  onChatError: (cb) => ipcRenderer.on('chat:error', (_e, msg) => cb(msg)),
});
