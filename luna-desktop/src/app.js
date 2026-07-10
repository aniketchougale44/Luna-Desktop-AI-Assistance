const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let settings = {};
let chosenTheme = 'dark';
let chosenLang = 'English';
let chosenModel = 'qwen2.5:7b-instruct';
let chatMessages = []; // {role, content}

// ---------- signature waveform (idle ambient signal) ----------
(function animateWave() {
  const path = $('#wavePath');
  let t = 0;
  function frame() {
    t += 0.04;
    let d = 'M0 30 ';
    for (let x = 0; x <= 400; x += 8) {
      const y = 30 + Math.sin(x * 0.04 + t) * 8 * Math.sin(t * 0.5);
      d += `L${x} ${y.toFixed(1)} `;
    }
    if (path) path.setAttribute('d', d);
    requestAnimationFrame(frame);
  }
  frame();
})();

function showView(id) {
  $$('.view').forEach((v) => v.classList.remove('active'));
  $(`#${id}`).classList.add('active');
}

function applyTheme(theme) {
  document.body.setAttribute('data-theme', theme);
}

// ---------- INIT ----------
async function init() {
  settings = await window.luna.getSettings();
  applyTheme(settings.theme || 'dark');

  if (settings.onboarded === '1') {
    enterApp();
  } else {
    showView('view-welcome');
  }

  $('#btnStart').onclick = () => showView('view-setup');

  // step 1
  $('#toStep2').onclick = () => {
    settings.userName = $('#inpUserName').value.trim() || 'there';
    settings.assistantName = $('#inpAssistantName').value.trim() || 'Luna';
    $('#setupStep1').classList.add('hidden');
    $('#setupStep2').classList.remove('hidden');
    $('#setupStepNum').textContent = '2';
  };

  // step 2 chip selection
  $$('#themeChoices .chip').forEach((c) => c.onclick = () => {
    $$('#themeChoices .chip').forEach((x) => x.classList.remove('selected'));
    c.classList.add('selected');
    chosenTheme = c.dataset.theme;
    applyTheme(chosenTheme);
  });
  $$('#langChoices .chip').forEach((c) => c.onclick = () => {
    $$('#langChoices .chip').forEach((x) => x.classList.remove('selected'));
    c.classList.add('selected');
    chosenLang = c.dataset.lang;
  });
  $('#themeChoices .chip[data-theme="dark"]').classList.add('selected');
  $('#langChoices .chip[data-lang="English"]').classList.add('selected');

  $('#toStep3').onclick = async () => {
    settings.theme = chosenTheme;
    settings.language = chosenLang;
    $('#setupStep2').classList.add('hidden');
    $('#setupStep3').classList.remove('hidden');
    $('#setupStepNum').textContent = '3';
    await loadModelChoices();
  };

  $('#finishSetup').onclick = async () => {
    settings.model = chosenModel;
    settings.onboarded = '1';
    await window.luna.saveSettings(settings);
    enterApp();
  };

  // nav
  $$('.nav-item').forEach((btn) => btn.onclick = () => {
    $$('.nav-item').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    $$('.panel').forEach((p) => p.classList.remove('active'));
    $(`.panel[data-panel="${btn.dataset.panel}"]`).classList.add('active');
    refreshPanel(btn.dataset.panel);
  });

  $('#chatForm').addEventListener('submit', onSendChat);
  $('#btnNewChat').onclick = () => { chatMessages = []; $('#chatLog').innerHTML = ''; };
  $('#btnAttach').onclick = onSummarizeFile;
  $('#btnSummarize').onclick = onSummarizeFile;

  $('#btnAddNote').onclick = async () => {
    const v = $('#noteInput').value.trim();
    if (!v) return;
    await window.luna.addNote({ title: v.slice(0, 40), content: v });
    $('#noteInput').value = '';
    loadNotes();
  };
  $('#btnAddTodo').onclick = async () => {
    const v = $('#todoInput').value.trim();
    if (!v) return;
    await window.luna.addTodo(v);
    $('#todoInput').value = '';
    loadTodos();
  };
  $('#btnAddReminder').onclick = async () => {
    const text = $('#reminderText').value.trim();
    const time = $('#reminderTime').value;
    if (!text || !time) return;
    await window.luna.addReminder({ text, due_at: new Date(time).toISOString() });
    $('#reminderText').value = '';
    loadReminders();
  };
  $('#btnAddMemory').onclick = async () => {
    const v = $('#memoryInput').value.trim();
    if (!v) return;
    await window.luna.addMemory(v);
    $('#memoryInput').value = '';
    loadMemories();
  };
  $('#btnClearMemory').onclick = async () => {
    if (confirm('Forget everything Luna remembers about you?')) {
      await window.luna.clearMemories();
      loadMemories();
    }
  };
  $('#btnClearAll').onclick = async () => {
    if (confirm('This deletes all notes, to-dos, reminders, memory, and history stored on this device. Continue?')) {
      await window.luna.clearAllData();
      refreshPanel('privacy');
      loadNotes(); loadTodos(); loadReminders(); loadMemories();
    }
  };
  $('#btnSaveSettings').onclick = async () => {
    const payload = {
      assistantName: $('#setAssistantName').value.trim() || 'Luna',
      userName: $('#setUserName').value.trim(),
      theme: $('#setTheme').value,
      personality: $('#setPersonality').value,
      responseLength: $('#setLength').value,
      model: $('#setModel').value,
    };
    await window.luna.saveSettings(payload);
    settings = { ...settings, ...payload };
    applyTheme(settings.theme);
    $('#brandName').textContent = settings.assistantName;
    $('#saveConfirm').textContent = 'Saved.';
    setTimeout(() => ($('#saveConfirm').textContent = ''), 2000);
  };

  window.luna.onChatChunk((chunk) => appendStreamChunk(chunk));
  window.luna.onChatDone((full) => finalizeStream(full));
  window.luna.onChatError((msg) => finalizeStream(null, msg));
}

async function loadModelChoices() {
  const ram = await window.luna.getRam();
  $('#ramAmount').textContent = ram;
  const installed = await window.luna.listModels();

  const catalog = [
    { name: 'qwen2.5:7b-instruct', label: 'Qwen 2.5 · 7B Instruct', desc: 'Best overall quality. Needs ~8GB+ RAM. Strong multilingual support.', minRam: 8 },
    { name: 'qwen2.5:3b-instruct', label: 'Qwen 2.5 · 3B Instruct', desc: 'Lighter, still capable. Good for 6–8GB RAM machines.', minRam: 6 },
    { name: 'llama3.2:3b', label: 'Llama 3.2 · 3B', desc: 'Fast, well-rounded, low memory footprint.', minRam: 6 },
    { name: 'gemma2:2b', label: 'Gemma 2 · 2B', desc: 'Smallest option — best for 4GB RAM machines.', minRam: 4 },
  ];

  const suggested = catalog.find((m) => ram >= m.minRam) || catalog[catalog.length - 1];
  chosenModel = suggested.name;

  const list = $('#modelList');
  list.innerHTML = '';
  catalog.forEach((m) => {
    const el = document.createElement('div');
    el.className = 'model-card' + (m.name === chosenModel ? ' selected' : '');
    const already = installed.includes(m.name) ? ' · already pulled' : '';
    el.innerHTML = `<b>${m.label}</b><span>${m.desc}${already}</span>`;
    el.onclick = () => {
      chosenModel = m.name;
      $$('.model-card').forEach((c) => c.classList.remove('selected'));
      el.classList.add('selected');
    };
    list.appendChild(el);
  });
  $('#modelHint').textContent = `Suggested based on your RAM: ${suggested.label}. Run "ollama pull ${suggested.name}" if you haven't yet.`;
}

async function enterApp() {
  showView('view-app');
  $('#brandName').textContent = settings.assistantName || 'Luna';
  applyTheme(settings.theme || 'dark');
  checkOllamaStatus();
  loadHistory();
  refreshPanel('chat');
  populateSettingsForm();
}

async function populateSettingsForm() {
  $('#setAssistantName').value = settings.assistantName || 'Luna';
  $('#setUserName').value = settings.userName || '';
  $('#setTheme').value = settings.theme || 'dark';
  $('#setPersonality').value = settings.personality || 'friendly and concise';
  $('#setLength').value = settings.responseLength || 'concise';
  const models = await window.luna.listModels();
  const sel = $('#setModel');
  sel.innerHTML = '';
  const known = new Set(['qwen2.5:7b-instruct', 'qwen2.5:3b-instruct', 'llama3.2:3b', 'gemma2:2b', ...(models || [])]);
  known.forEach((m) => {
    const o = document.createElement('option');
    o.value = m; o.textContent = m;
    sel.appendChild(o);
  });
  sel.value = settings.model || 'qwen2.5:7b-instruct';
}

async function checkOllamaStatus() {
  const models = await window.luna.listModels();
  const dot = $('#ollamaStatusDot');
  const text = $('#ollamaStatusText');
  if (models && models.length) {
    dot.className = 'status-dot ok';
    text.textContent = `${settings.model || 'model'} ready`;
  } else {
    dot.className = 'status-dot bad';
    text.textContent = 'Ollama not detected';
  }
}

function refreshPanel(name) {
  if (name === 'tasks') { loadNotes(); loadTodos(); loadReminders(); }
  if (name === 'memory') loadMemories();
  if (name === 'privacy') loadPermissions();
}

async function loadHistory() {
  const rows = await window.luna.listHistory();
  const log = $('#chatLog');
  log.innerHTML = '';
  chatMessages = rows.map((r) => ({ role: r.role, content: r.content }));
  rows.forEach((r) => renderMessage(r.role, r.content));
}

function renderMessage(role, content) {
  const div = document.createElement('div');
  div.className = `msg msg--${role}`;
  div.textContent = content;
  $('#chatLog').appendChild(div);
  $('#chatLog').scrollTop = $('#chatLog').scrollHeight;
  return div;
}

let streamingDiv = null;

async function onSendChat(e) {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  renderMessage('user', text);
  chatMessages.push({ role: 'user', content: text });

  // memory shortcut
  const memMatch = text.match(/^remember (?:that )?(.+)/i);
  if (memMatch) {
    await window.luna.addMemory(memMatch[1]);
    renderMessage('system', `Added to memory: "${memMatch[1]}"`);
    return;
  }

  // try local task routing first (notes/todos/reminders/open app/search/organize)
  const taskResult = await window.luna.runTask(text);
  if (taskResult.handled) {
    renderMessage('assistant', taskResult.reply);
    loadNotes(); loadTodos(); loadReminders();
    return;
  }

  // otherwise, converse with the local model, streamed
  streamingDiv = renderMessage('assistant', '');
  const memories = await window.luna.listMemories();
  const memText = memories.length
    ? `Known facts about the user (only use if relevant): ${memories.map((m) => m.content).join('; ')}`
    : '';
  const sys = `You are ${settings.assistantName || 'Luna'}, a ${settings.personality || 'friendly and concise'} local desktop assistant for ${settings.userName || 'the user'}. Keep replies ${settings.responseLength === 'detailed' ? 'thorough' : 'concise'}. Respond in ${settings.language || 'English'} unless asked otherwise. ${memText}`;
  const payload = [{ role: 'system', content: sys }, ...chatMessages.slice(-12)];
  window.luna.sendChat(payload);
}

function appendStreamChunk(chunk) {
  if (!streamingDiv) return;
  streamingDiv.textContent += chunk;
  $('#chatLog').scrollTop = $('#chatLog').scrollHeight;
}

function finalizeStream(full, errMsg) {
  if (errMsg) {
    if (streamingDiv) streamingDiv.remove();
    renderMessage('system', errMsg);
    streamingDiv = null;
    return;
  }
  if (full) chatMessages.push({ role: 'assistant', content: full });
  streamingDiv = null;
}

async function onSummarizeFile() {
  const path = await window.luna.selectFile();
  if (!path) return;
  $('#summaryBox').textContent = 'Reading and summarizing locally…';
  $$('.panel').forEach((p) => p.classList.remove('active'));
  $('.panel[data-panel="tasks"]').classList.add('active');
  $$('.nav-item').forEach((b) => b.classList.remove('active'));
  $('.nav-item[data-panel="tasks"]').classList.add('active');
  try {
    const summary = await window.luna.summarizeFile(path);
    $('#summaryBox').textContent = summary;
  } catch (err) {
    $('#summaryBox').textContent = `Couldn't summarize: ${err.message}`;
  }
}

async function loadNotes() {
  const rows = await window.luna.listNotes();
  $('#noteList').innerHTML = rows.map((n) => `<li>${escapeHtml(n.content)}</li>`).join('') || '<li>No notes yet.</li>';
}
async function loadTodos() {
  const rows = await window.luna.listTodos();
  $('#todoList').innerHTML = rows.map((t) =>
    `<li><span class="${t.done ? 'done' : ''}" data-id="${t.id}">${escapeHtml(t.task)}</span><button data-toggle="${t.id}">${t.done ? '↺' : '✓'}</button></li>`
  ).join('') || '<li>Nothing on your list.</li>';
  $$('#todoList button[data-toggle]').forEach((b) => b.onclick = async () => {
    await window.luna.toggleTodo(Number(b.dataset.toggle));
    loadTodos();
  });
}
async function loadReminders() {
  const rows = await window.luna.listReminders();
  $('#reminderList').innerHTML = rows.map((r) =>
    `<li>${escapeHtml(r.text)}<span>${new Date(r.due_at).toLocaleString()}${r.fired ? ' · sent' : ''}</span></li>`
  ).join('') || '<li>No reminders set.</li>';
}
async function loadMemories() {
  const rows = await window.luna.listMemories();
  $('#memoryList').innerHTML = rows.map((m) =>
    `<li>${escapeHtml(m.content)}<button data-del="${m.id}">✕</button></li>`
  ).join('') || '<li>Luna hasn\'t stored anything yet.</li>';
  $$('#memoryList button[data-del]').forEach((b) => b.onclick = async () => {
    await window.luna.deleteMemory(Number(b.dataset.del));
    loadMemories();
  });
}
async function loadPermissions() {
  const rows = await window.luna.permissionsLog();
  $('#permList').innerHTML = rows.map((p) =>
    `<li>${p.action} → ${escapeHtml(p.detail)}<span>${new Date(p.created_at).toLocaleString()}</span></li>`
  ).join('') || '<li>No actions logged yet.</li>';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

init();
