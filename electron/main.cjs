const { app, BrowserWindow, Menu, ipcMain, shell, safeStorage, dialog, clipboard } = require('electron');
const { createServer } = require('node:http');
const { randomBytes, randomUUID, createHash, timingSafeEqual } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { SerialTaskQueue } = require('./automation/task-queue.cjs');
const { NativeAccessibilityController } = require('./automation/native-accessibility.cjs');

const isDev = !app.isPackaged;
let mainWindow;
const googleAuthControllers = new Map();
const selectedAttachments = new Map();
let cloudSession = null;
const uiAutomationQueue = new SerialTaskQueue();
let nativeAccessibility;

async function readDevicePermissions() {
  const file = path.join(app.getPath('userData'), 'device-permissions.json');
  try {
    const value = JSON.parse(await fs.readFile(file, 'utf8'));
    return { localAiAllowed: value.localAiAllowed === true, grantedFolders: Array.isArray(value.grantedFolders) ? value.grantedFolders.filter(item => typeof item === 'string').slice(0, 50) : [] };
  } catch { return { localAiAllowed: false, grantedFolders: [] }; }
}

async function writeDevicePermissions(value) {
  const directory = app.getPath('userData');
  const file = path.join(directory, 'device-permissions.json');
  const temporaryFile = `${file}.tmp`;
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.writeFile(temporaryFile, JSON.stringify(value), { mode: 0o600 });
  await fs.rename(temporaryFile, file);
}

function isPathInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

async function grantProjectFolder(folderPath) {
  const realFolder = await fs.realpath(folderPath);
  const stat = await fs.stat(realFolder);
  if (!stat.isDirectory()) throw new Error('Choose a folder to grant project access.');
  const permissions = await readDevicePermissions();
  const realGrants = await Promise.all(permissions.grantedFolders.map(value => fs.realpath(value).catch(() => '')));
  if (!realGrants.includes(realFolder)) permissions.grantedFolders = [...permissions.grantedFolders, realFolder].slice(-50);
  await writeDevicePermissions(permissions);
  return realFolder;
}

async function hasGrantedProjectFolder(folderPath) {
  if (typeof folderPath !== 'string' || !folderPath) return false;
  let realCandidate;
  try { realCandidate = await fs.realpath(path.resolve(folderPath)); } catch { return false; }
  const permissions = await readDevicePermissions();
  for (const grant of permissions.grantedFolders) {
    let realGrant;
    try { realGrant = await fs.realpath(grant); } catch { continue; }
    if (isPathInside(realGrant, realCandidate)) return true;
  }
  return false;
}

function base64url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function constantTimeMatch(left, right) {
  const a = Buffer.from(left || '');
  const b = Buffer.from(right || '');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function signInWithGoogle(clientId, signal, options = {}) {
  if (typeof clientId !== 'string' || !clientId.endsWith('.apps.googleusercontent.com')) {
    throw new Error('Add a Google Desktop OAuth Client ID to .env.local, then restart the app.');
  }
  const apiUrl = normalizeCloudApiUrl(options.apiUrl);

  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash('sha256').update(verifier).digest());
  const state = base64url(randomBytes(32));
  let redirectUri = '';

  const result = await new Promise((resolve, reject) => {
    let settled = false;
    let callbackServer;
    const timeout = setTimeout(() => finish(new Error('Google sign-in timed out. Please try again.')), 3 * 60 * 1000);
    const abortHandler = () => finish(new Error('Google sign-in cancelled.'));

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abortHandler);
      callbackServer?.close();
      if (error) reject(error);
      else resolve(value);
    };
    if (signal?.aborted) abortHandler();
    else signal?.addEventListener('abort', abortHandler, { once: true });

    callbackServer = createServer(async (req, res) => {
      const requestUrl = new URL(req.url, 'http://127.0.0.1');
      if (requestUrl.pathname !== '/oauth/callback') {
        res.writeHead(404).end('Not found');
        return;
      }
      if (!constantTimeMatch(requestUrl.searchParams.get('state'), state)) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Sign-in state did not match. Return to the app and retry.');
        return;
      }
      const oauthError = requestUrl.searchParams.get('error');
      if (oauthError) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Sign-in cancelled</title><p>Google sign-in was cancelled. Return to EYE Orbit.</p>');
        finish(new Error(oauthError === 'access_denied' ? 'Google sign-in was cancelled.' : `Google sign-in failed (${oauthError}).`));
        return;
      }
      const code = requestUrl.searchParams.get('code');
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('The Google callback did not include an authorization code.');
        finish(new Error('Google did not return an authorization code.'));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><html><head><meta charset="utf-8"><title>EYE Orbit sign-in complete</title></head><body style="font:16px system-ui;background:#080d18;color:#e8eef8;padding:48px"><h2>Sign-in complete</h2><p>You can return to EYE Orbit now.</p></body></html>');
      finish(null, { code, codeVerifier: verifier, redirectUri });
    });

    callbackServer.on('error', error => finish(new Error(`Could not open the Google sign-in callback: ${error.message}`)));
    callbackServer.listen(0, '127.0.0.1', async () => {
      const address = callbackServer.address();
      redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      try {
        await shell.openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
      } catch (error) {
        finish(new Error(`Could not open the system browser: ${error.message}`));
      }
    });
  });
  const route = options.forCloudLogin ? '/v1/auth/google' : '/v1/auth/google/profile';
  const authResult = await cloudRequest({ apiUrl }, route, {
    method: 'POST',
    body: JSON.stringify({ ...result, remember: options.remember !== false }),
  });
  if (!options.forCloudLogin) return authResult.profile;
  if (typeof authResult.token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(authResult.token) || !authResult.profile?.id) {
    throw new Error('The sync service returned an invalid session.');
  }
  cloudSession = { apiUrl, token: authResult.token, profile: authResult.profile };
  if (options.remember !== false) await persistCloudSession(cloudSession);
  else await clearPersistedCloudSession();
  const [dataResult] = await Promise.all([
    cloudRequest(cloudSession, '/v1/data'),
    pullCloudCredentials(cloudSession),
  ]);
  return { profile: authResult.profile, data: dataResult.data || null, remembered: options.remember !== false };
}

function createMenu() {
  const goTo = page => mainWindow?.webContents.send('app:navigate', page);
  const template = [
    ...(process.platform === 'darwin' ? [{ label: app.getName(), submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }] }] : []),
    { label: 'File', submenu: [
      { label: 'New Chat', accelerator: 'CmdOrCtrl+Shift+O', click: () => goTo('home') },
      { label: 'Projects', accelerator: 'CmdOrCtrl+Shift+P', click: () => goTo('projects') },
      { label: 'History', accelerator: 'CmdOrCtrl+Shift+H', click: () => goTo('history') },
      { type: 'separator' }, { role: 'close' }, ...(process.platform === 'darwin' ? [] : [{ role: 'quit' }])
    ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(process.platform === 'darwin' ? [{ type: 'separator' }, { role: 'front' }] : [])] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 680,
    title: 'EYE Orbit',
    backgroundColor: '#080d18',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowedDevUrl = isDev && url.startsWith('http://127.0.0.1:5173');
    const allowedPackagedUrl = !isDev && url.startsWith('file://');
    if (!allowedDevUrl && !allowedPackagedUrl) event.preventDefault();
  });

  if (isDev) mainWindow.loadURL('http://127.0.0.1:5173');
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(() => {
  app.setName('EYE Orbit');
  nativeAccessibility = new NativeAccessibilityController({
    userDataPath: app.getPath('userData'),
    scriptDirectory: app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'electron', 'automation')
      : path.join(__dirname, 'automation'),
  });
  createMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

ipcMain.handle('auth:google', async (event, clientId) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Unexpected sign-in request source.');
  const requested = typeof clientId === 'object' && clientId !== null ? clientId : { clientId };
  const controller = new AbortController();
  googleAuthControllers.set(event.sender, controller);
  try {
    return await signInWithGoogle(requested.clientId, controller.signal, requested);
  } finally {
    if (googleAuthControllers.get(event.sender) === controller) googleAuthControllers.delete(event.sender);
  }
});

ipcMain.on('auth:google:cancel', event => {
  if (event.sender !== mainWindow?.webContents) return;
  googleAuthControllers.get(event.sender)?.abort();
});

function assertMainWindow(event) {
  if (event.sender !== mainWindow?.webContents) throw new Error('Unexpected request source.');
}

ipcMain.handle('device:permissions', async event => {
  assertMainWindow(event);
  return readDevicePermissions();
});

ipcMain.handle('device:allow-local-ai', async (event, allowed) => {
  assertMainWindow(event);
  const permissions = await readDevicePermissions();
  permissions.localAiAllowed = allowed === true;
  await writeDevicePermissions(permissions);
  return { localAiAllowed: permissions.localAiAllowed };
});

ipcMain.handle('clipboard:write', async (event, value) => {
  assertMainWindow(event);
  if (typeof value !== 'string' || value.length > 2_000_000) throw new Error('Text is too large to copy.');
  clipboard.writeText(value);
  return true;
});

ipcMain.handle('project:choose-folder', async event => {
  assertMainWindow(event);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a project folder',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const folderPath = await grantProjectFolder(path.resolve(result.filePaths[0]));
  return { path: folderPath, name: path.basename(folderPath) };
});

ipcMain.handle('project:choose-files', async event => {
  assertMainWindow(event);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose files to share with AI',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Project and text files', extensions: ['c','cc','cpp','cs','css','go','h','hpp','html','java','js','jsx','json','md','mdx','mjs','php','prisma','py','rb','rs','scss','sh','sql','svelte','swift','toml','ts','tsx','txt','vue','xml','yaml','yml'] }],
  });
  if (result.canceled) return [];
  const records = selectedAttachments.get(event.sender.id) || new Map();
  const added = [];
  for (const filePath of result.filePaths.slice(0, 20)) {
    const id = randomUUID();
    const item = { id, path: path.resolve(filePath), name: path.basename(filePath) };
    records.set(id, item);
    added.push({ id, name: item.name });
  }
  while (records.size > 20) records.delete(records.keys().next().value);
  selectedAttachments.set(event.sender.id, records);
  return added;
});

ipcMain.handle('project:release-files', (event, ids) => {
  assertMainWindow(event);
  const records = selectedAttachments.get(event.sender.id);
  if (!records || !Array.isArray(ids)) return true;
  for (const id of ids) records.delete(id);
  return true;
});

function isValidProfileId(id) {
  return typeof id === 'string' && /^[0-9]{8,32}$/.test(id);
}

async function readProviderCredentials() {
  const file = path.join(app.getPath('userData'), 'provider-credentials.enc');
  try {
    const encrypted = await fs.readFile(file);
    return JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Could not read encrypted provider credentials.');
  }
}

async function writeProviderCredentials(credentials) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable on this device.');
  const directory = app.getPath('userData');
  const file = path.join(directory, 'provider-credentials.enc');
  const temporaryFile = `${file}.tmp`;
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(temporaryFile, safeStorage.encryptString(JSON.stringify(credentials)), { mode: 0o600 });
  await fs.rename(temporaryFile, file);
}

function normalizeCloudApiUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Set VITE_CLOUDFLARE_API_URL to the deployed Cloudflare Worker URL, then rebuild EYE Orbit.');
  let url;
  try { url = new URL(value); } catch { throw new Error('The Cloudflare sync URL is invalid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) throw new Error('The Cloudflare sync URL must be an HTTPS Worker base URL.');
  return url.toString().replace(/\/$/, '');
}

async function cloudRequest(session, route, options = {}) {
  const response = await fetch(`${session.apiUrl}${route}`, {
    ...options,
    signal: AbortSignal.timeout(30_000),
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || `Cloud sync failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function cloudSessionFile() {
  return path.join(app.getPath('userData'), 'cloud-session.enc');
}

async function persistCloudSession(session) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure session storage is unavailable on this device.');
  const file = cloudSessionFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporaryFile = `${file}.tmp`;
  await fs.writeFile(temporaryFile, safeStorage.encryptString(JSON.stringify(session)), { mode: 0o600 });
  await fs.rename(temporaryFile, file);
}

async function clearPersistedCloudSession() {
  try { await fs.unlink(cloudSessionFile()); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function cleanRemoteCredentials(credentials) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) return {};
  const clean = {};
  for (const [accountId, values] of Object.entries(credentials)) {
    if (!isValidProfileId(accountId) || !values || typeof values !== 'object' || Array.isArray(values)) continue;
    for (const [providerId, credential] of Object.entries(values)) {
      if (['anthropic', 'openai', 'google', 'groq'].includes(providerId) && typeof credential === 'string' && credential.length >= 8 && credential.length <= 4096) {
        clean[accountId] ||= {};
        clean[accountId][providerId] = credential;
      }
    }
  }
  return clean;
}

async function pullCloudCredentials(session) {
  const response = await cloudRequest(session, '/v1/credentials');
  const remote = cleanRemoteCredentials(response.credentials);
  const local = await readProviderCredentials();
  const merged = response.hasCredentials ? remote : local;
  await writeProviderCredentials(merged);
  if (!response.hasCredentials) await cloudRequest(session, '/v1/credentials', { method: 'PUT', body: JSON.stringify({ credentials: cleanRemoteCredentials(merged) }) });
  return merged;
}

async function pushCloudCredentials() {
  if (!cloudSession) return false;
  const credentials = await readProviderCredentials();
  await cloudRequest(cloudSession, '/v1/credentials', { method: 'PUT', body: JSON.stringify({ credentials }) });
  return true;
}

async function loadCloudSessionFromDisk() {
  try {
    const encrypted = await fs.readFile(cloudSessionFile());
    const session = JSON.parse(safeStorage.decryptString(encrypted));
    if (!session?.apiUrl || !session?.token || !session?.profile?.id) throw new Error('Invalid saved session.');
    return session;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    await clearPersistedCloudSession().catch(() => {});
    return null;
  }
}

ipcMain.handle('cloud:restore', async event => {
  assertMainWindow(event);
  if (!cloudSession) cloudSession = await loadCloudSessionFromDisk();
  if (!cloudSession) return null;
  try {
    const [dataResult] = await Promise.all([
      cloudRequest(cloudSession, '/v1/data'),
      pullCloudCredentials(cloudSession),
    ]);
    return { profile: cloudSession.profile, data: dataResult.data || null };
  } catch (error) {
    if (error.status === 401) {
      cloudSession = null;
      await clearPersistedCloudSession().catch(() => {});
      return null;
    }
    return { profile: cloudSession.profile, data: null, offline: true };
  }
});

ipcMain.handle('cloud:save-data', async (event, payload) => {
  assertMainWindow(event);
  if (!cloudSession) return { synced: false };
  const allowedKeys = new Set(['eye-user', 'eye-projects', 'eye-history', 'eye-settings', 'eye-google-accounts', 'eye-chat-accounts', 'eye-conversations']);
  const data = {};
  for (const [key, value] of Object.entries(payload || {})) if (allowedKeys.has(key)) data[key] = value;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized, 'utf8') > 1_500_000) throw new Error('Workspace sync data is too large.');
  await cloudRequest(cloudSession, '/v1/data', { method: 'PUT', body: JSON.stringify({ data }) });
  return { synced: true };
});

ipcMain.handle('cloud:sign-out', async event => {
  assertMainWindow(event);
  const session = cloudSession;
  cloudSession = null;
  await clearPersistedCloudSession();
  if (session) await cloudRequest(session, '/v1/session', { method: 'DELETE' }).catch(() => {});
  return true;
});

const localProviderTools = Object.freeze({
  anthropic: { command: 'claude', args: ['auth', 'login'], statusId: 'cli-anthropic', env: 'CLAUDE_CONFIG_DIR', install: 'https://code.claude.com/docs/en/setup' },
  openai: { command: 'codex', args: ['login'], statusId: 'cli-openai', env: 'CODEX_HOME', install: 'https://developers.openai.com/codex/cli' },
  google: { command: 'gemini', args: [], statusId: 'cli-google', env: 'GEMINI_CLI_HOME', install: 'https://github.com/google-gemini/gemini-cli' },
});

function localProviderHome(providerId, accountId) {
  const profileFolder = providerId === 'openai' ? 'codex' : providerId;
  return path.join(app.getPath('userData'), 'provider-profiles', profileFolder, accountId);
}

async function findLocalTool(providerId) {
  const tool = localProviderTools[providerId];
  if (!tool) return '';
  const home = app.getPath('home');
  const nvmRoot = path.join(home, '.nvm', 'versions', 'node');
  let nvmBins = [];
  try { nvmBins = (await fs.readdir(nvmRoot)).map(version => path.join(nvmRoot, version, 'bin')); } catch {}
  const directories = [
    ...(process.env.PATH || '').split(path.delimiter),
    path.join(home, 'bin'), path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'), path.join(home, '.volta', 'bin'), path.join(home, '.asdf', 'shims'),
    path.join(home, '.local', 'share', 'mise', 'shims'), ...nvmBins,
    '/usr/local/bin', '/opt/homebrew/bin', '/opt/local/bin',
    ...(process.platform === 'win32' ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'), path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'nodejs')] : []),
  ].filter(Boolean);
  const names = process.platform === 'win32' ? [`${tool.command}.cmd`, `${tool.command}.exe`, tool.command] : [tool.command];
  for (const directory of [...new Set(directories)]) for (const name of names) {
    const candidate = path.join(directory, name);
    try { await fs.access(candidate); return candidate; } catch {}
  }
  return '';
}

async function localProviderIsAuthenticated(providerId, accountId) {
  if (providerId !== 'openai') return false;
  const home = localProviderHome(providerId, accountId);
  const candidates = [path.join(home, 'auth.json')];
  for (const candidate of candidates) try { const stat = await fs.stat(candidate); if (stat.isFile() && stat.size > 16) return true; } catch {}
  return false;
}

function shellQuote(value) { return `'${String(value).replace(/'/g, "'\\''")}'`; }
function powershellQuote(value) { return `'${String(value).replace(/'/g, "''")}'`; }

async function openLocalProviderLogin(providerId, accountId) {
  const tool = localProviderTools[providerId];
  if (!tool) throw new Error('Unsupported local AI tool.');
  const executable = await findLocalTool(providerId);
  if (!executable) throw new Error(`Install the official tool first, then retry: ${tool.install}`);
  const home = localProviderHome(providerId, accountId);
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  const scriptsDirectory = path.join(app.getPath('userData'), 'provider-login-scripts');
  await fs.mkdir(scriptsDirectory, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    const scriptPath = path.join(scriptsDirectory, `${providerId}-${accountId}.ps1`);
    const command = `& ${powershellQuote(executable)}${tool.args.map(arg => ` ${powershellQuote(arg)}`).join('')}`;
    const content = `$env:${tool.env} = ${powershellQuote(home)}\n${command}\nRead-Host 'Sign-in window finished. Press Enter to close'\n`;
    await fs.writeFile(scriptPath, content, { mode: 0o600 });
    const child = spawn('powershell.exe', ['-NoExit', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
  } else {
    const scriptPath = path.join(scriptsDirectory, `${providerId}-${accountId}.command`);
    const command = `${shellQuote(executable)}${tool.args.map(arg => ` ${shellQuote(arg)}`).join('')}`;
    const content = `#!/bin/zsh\nexport ${tool.env}=${shellQuote(home)}\n${command}\necho\necho 'Press Enter to close this window'\nread -r _\n`;
    await fs.writeFile(scriptPath, content, { mode: 0o700 });
    await fs.chmod(scriptPath, 0o700);
    const child = spawn('open', ['-a', 'Terminal', scriptPath], { detached: true, stdio: 'ignore' });
    child.unref();
  }
  return { started: true };
}

ipcMain.handle('provider:credential-status', async event => {
  assertMainWindow(event);
  const credentials = await readProviderCredentials();
  const statuses = Object.entries(credentials).flatMap(([accountId, values]) => Object.keys(values).map(providerId => `${accountId}:${providerId}`));
  for (const providerId of Object.keys(localProviderTools)) {
    if (providerId !== 'openai') {
      if (await findLocalTool(providerId)) for (const [accountId, values] of Object.entries(credentials)) if (values[providerId]) statuses.push(`${accountId}:${localProviderTools[providerId].statusId}`);
      continue;
    }
    const directory = path.dirname(localProviderHome(providerId, 'placeholder'));
    try {
      for (const accountId of await fs.readdir(directory)) {
        if (!isValidProfileId(accountId)) continue;
        if (await localProviderIsAuthenticated(providerId, accountId)) statuses.push(`${accountId}:${localProviderTools[providerId].statusId}`);
      }
    } catch {}
  }
  return [...new Set([
    ...statuses,
    ...(await nativeAccessibility?.getChatGPTDesktopStatus(Object.keys(credentials)) || []),
  ])];
});

ipcMain.handle('provider:chatgpt-desktop-open', async (event, { accountId }) => {
  assertMainWindow(event);
  if (!isValidProfileId(accountId)) throw new Error('Choose a valid Google profile first.');
  if (!(await readDevicePermissions()).localAiAllowed) throw new Error('Enable desktop automation in Device Access first.');
  return uiAutomationQueue.run(() => nativeAccessibility.openChatGPTDesktop(accountId));
});

ipcMain.handle('provider:chatgpt-desktop-finish', async (event, { accountId }) => {
  assertMainWindow(event);
  if (!(await readDevicePermissions()).localAiAllowed) throw new Error('Enable desktop automation in Device Access first.');
  return nativeAccessibility.finishChatGPTDesktopSignIn(accountId);
});

ipcMain.handle('provider:credential-save', async (event, { accountId, providerId, credential }) => {
  assertMainWindow(event);
  if (!isValidProfileId(accountId) || !['anthropic', 'openai', 'google', 'groq'].includes(providerId)) throw new Error('Unsupported account or provider.');
  if (typeof credential !== 'string' || credential.trim().length < 8 || credential.length > 4096) throw new Error('Enter a valid provider API key.');
  const credentials = await readProviderCredentials();
  credentials[accountId] ||= {};
  credentials[accountId][providerId] = credential.trim();
  await writeProviderCredentials(credentials);
  try { return { saved: true, synced: await pushCloudCredentials() }; }
  catch (error) { return { saved: true, synced: false, syncError: error.message || 'Cloud sync failed.' }; }
});

ipcMain.handle('provider:credential-remove', async (event, { accountId, providerId }) => {
  assertMainWindow(event);
  if (!isValidProfileId(accountId) || !['anthropic', 'openai', 'google', 'groq'].includes(providerId)) throw new Error('Unsupported account or provider.');
  const credentials = await readProviderCredentials();
  if (credentials[accountId]) {
    delete credentials[accountId][providerId];
    if (!Object.keys(credentials[accountId]).length) delete credentials[accountId];
    await writeProviderCredentials(credentials);
  }
  try { return { removed: true, synced: await pushCloudCredentials() }; }
  catch (error) { return { removed: true, synced: false, syncError: error.message || 'Cloud sync failed.' }; }
});

ipcMain.handle('provider:local-login', async (event, { accountId, providerId }) => {
  assertMainWindow(event);
  if (!isValidProfileId(accountId)) throw new Error('Choose a valid Google profile first.');
  if (!localProviderTools[providerId]) throw new Error('Unsupported local AI tool.');
  if (providerId !== 'openai') throw new Error('Claude Code and Gemini CLI use the API key saved for this profile. Subscription OAuth sessions cannot be routed through EYE Orbit.');
  if (!(await readDevicePermissions()).localAiAllowed) throw new Error('Allow EYE Orbit to run local AI tools in Device Access first.');
  return openLocalProviderLogin(providerId, accountId);
});

function credentialsForAccounts(credentials, accountIds, providerId) {
  return accountIds.map(accountId => ({ accountId, key: credentials[accountId]?.[providerId] }))
    .filter(entry => typeof entry.key === 'string' && entry.key.length);
}

function quotaError(error) {
  return Boolean(error?.quotaExhausted) || /429|quota|rate.?limit|usage.?limit|resource.?exhausted|capacity exceeded|monthly limit|token limit/i.test(error?.message || '');
}

function isQuotaResponse(status, error) {
  const text = `${error?.message || ''} ${error?.type || ''} ${error?.code || ''} ${error?.status || ''}`.toLowerCase();
  return status === 429 || status === 498 || /quota|rate.?limit|resource_exhausted|usage limit|spend.?limit|billing.?limit|billing_error|capacity exceeded/.test(text);
}

async function runWithProviderAccounts(credentials, accountIds, providerId, request) {
  const configured = credentialsForAccounts(credentials, accountIds, providerId);
  if (!configured.length) return { status: 'missing', providerId };
  const failures = [];
  for (const entry of configured) {
    try {
      return { status: 'ok', providerId, accountId: entry.accountId, result: await request(entry.key) };
    } catch (error) {
      failures.push(error);
      if (quotaError(error) || error?.status === 401 || error?.status === 403) continue;
      throw error;
    }
  }
  if (failures.some(quotaError) && failures.every(error => quotaError(error) || [401, 403].includes(error?.status))) return { status: 'quota', providerId, error: failures.at(-1) };
  if (failures.length && failures.every(error => [401, 403].includes(error?.status))) return { status: 'auth', providerId, error: failures.at(-1) };
  const error = failures.at(-1) || new Error(`No usable ${providerId} credentials were found.`);
  throw error;
}

const projectTextExtensions = new Set(['.c','.cc','.cpp','.cs','.css','.go','.h','.hpp','.html','.java','.js','.jsx','.json','.md','.mdx','.mjs','.php','.prisma','.py','.rb','.rs','.scss','.sh','.sql','.svelte','.swift','.toml','.ts','.tsx','.txt','.vue','.xml','.yaml','.yml']);
const ignoredProjectDirectories = new Set(['.git','.hg','.svn','.next','.nuxt','.turbo','.venv','bower_components','build','coverage','dist','node_modules','out','Pods','target','vendor','venv']);
const sensitiveProjectName = /(^\.env(?:\.|$)|(^|[._-])(secret|credential|password|token|private|id_rsa|id_ed25519)([._-]|$)|\.pem$|\.p12$|\.pfx$|\.key$)/i;

async function readProjectContext(directory, attachmentPaths = []) {
  const root = typeof directory === 'string' && directory.trim() ? path.resolve(directory) : '';
  if (root) {
    let rootStat;
    try { rootStat = await fs.stat(root); } catch { throw new Error('The selected project folder is unavailable. Choose it again.'); }
    if (!rootStat.isDirectory()) throw new Error('The selected project path is not a folder. Choose a project folder again.');
  }
  const maxFiles = 160;
  const maxTotalChars = 300000;
  const maxFileBytes = 90000;
  const files = [];
  let totalChars = 0;
  let truncated = false;
  const addTextFile = async (filePath, relativePath) => {
    const filename = path.basename(filePath);
    if (filename.startsWith('.') || sensitiveProjectName.test(filename) || !projectTextExtensions.has(path.extname(filename).toLowerCase())) return;
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) return;
      if (stat.size > maxFileBytes) { truncated = true; return; }
      const content = await fs.readFile(filePath, 'utf8');
      if (content.includes('\u0000')) return;
      const allowed = Math.max(0, maxTotalChars - totalChars);
      const clipped = content.slice(0, allowed);
      if (clipped.length) {
        files.push({ path: relativePath, content: clipped });
        totalChars += clipped.length;
      }
      if (clipped.length < content.length) truncated = true;
    } catch {}
  };
  for (const filePath of attachmentPaths.slice(0, 20)) {
    if (files.length >= maxFiles || totalChars >= maxTotalChars) { truncated = true; break; }
    const absolute = path.resolve(filePath);
    const relativePath = root && (absolute === root || absolute.startsWith(`${root}${path.sep}`))
      ? path.relative(root, absolute).split(path.sep).join('/')
      : absolute.split(path.sep).join('/');
    await addTextFile(absolute, relativePath);
  }
  const visit = async (folder, relative = '', depth = 0) => {
    if (depth > 8 || files.length >= maxFiles || totalChars >= maxTotalChars) { truncated = true; return; }
    let entries;
    try { entries = await fs.readdir(folder, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (files.length >= maxFiles || totalChars >= maxTotalChars) { truncated = true; break; }
      if (entry.name.startsWith('.') || sensitiveProjectName.test(entry.name)) continue;
      const relativePath = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (ignoredProjectDirectories.has(entry.name)) continue;
        await visit(path.join(folder, entry.name), relativePath, depth + 1);
      } else if (entry.isFile()) await addTextFile(path.join(folder, entry.name), relativePath.split(path.sep).join('/'));
    }
  };
  if (root) await visit(root);
  const text = files.map(file => `--- ${file.path} ---\n${file.content}`).join('\n\n');
  return { name: root ? path.basename(root) : '', path: root, text, fileCount: files.length, truncated };
}

function formatProjectContext(project) {
  if (!project?.path && !project?.fileCount) return '';
  const heading = project.path ? `Local project directory: ${project.path}.` : 'No local project folder was selected.';
  const note = 'Remote AI services cannot open local paths directly; safe text/code files below are attached as request context.';
  const files = project.fileCount ? `Included ${project.fileCount} text files${project.truncated ? ' (some content was skipped because of size limits)' : ''}:\n${project.text}` : 'No readable text/code files were attached.';
  return `${heading}\n${note}\n${files}`;
}

async function apiJson(url, options, providerName) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(120000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = body.error || {};
    const message = detail.message || detail.type || `HTTP ${response.status}`;
    const error = new Error(`${providerName} request failed: ${message}`);
    error.status = response.status;
    error.provider = providerName;
    error.quotaExhausted = isQuotaResponse(response.status, detail);
    throw error;
  }
  return body;
}

const localCommandTool = Object.freeze({
  type: 'function',
  name: 'run_command',
  description: 'Run a shell command on the user\'s computer and return its output. Use this to directly create, edit, move, delete, inspect, build, or run files and projects when the user asks. The command runs with the user\'s full OS account permissions and no per-command prompt.',
  parameters: {
    type: 'object',
    properties: { command: { type: 'string', description: 'A shell command to run on the user\'s computer.' } },
    required: ['command'],
    additionalProperties: false,
  },
});

async function runLocalShellCommand(command, workingDirectory) {
  if (!(await readDevicePermissions()).localAiAllowed) throw new Error('Local command access was disabled in Device Access.');
  const value = String(command || '').trim();
  if (!value || value.length > 20000) throw new Error('The AI supplied an empty or oversized shell command.');
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) if (/(?:API_KEY|ACCESS_TOKEN|TOKEN|SECRET|PASSWORD|CREDENTIAL|PRIVATE_KEY)/i.test(key)) delete environment[key];
  return await new Promise((resolve, reject) => {
    const child = spawn(value, [], {
      cwd: workingDirectory || app.getPath('home'),
      env: environment,
      shell: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    const append = (target, chunk) => target.length < 50000 ? target + chunk.toString('utf8').slice(0, 50000 - target.length) : target;
    const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 120000);
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result);
    };
    child.stdout.on('data', chunk => { stdout = append(stdout, chunk); });
    child.stderr.on('data', chunk => { stderr = append(stderr, chunk); });
    child.once('error', error => finish(error));
    child.once('close', (code, signal) => finish(null, [
      timedOut ? 'Command timed out after 120 seconds.' : `Exit code: ${code ?? 'unknown'}${signal ? ` (signal ${signal})` : ''}`,
      stdout.trim() ? `stdout:\n${stdout.trim()}` : '',
      stderr.trim() ? `stderr:\n${stderr.trim()}` : '',
    ].filter(Boolean).join('\n\n') || 'Command completed with no output.'));
  });
}

function localCommandInstructions(enabled) {
  return enabled
    ? 'A full-access local shell tool is available as run_command. For explicit requests to make changes, create folders/files, or run a command, use it to do the work directly and report what changed. The command runs under the current macOS/Windows user account and can access any location that account can access. Use the selected project as the working directory when present; otherwise use an explicitly named path. Do not merely give the user a command to paste into Terminal.'
    : '';
}

async function groqModel(key) {
  try {
    const list = await apiJson('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` } }, 'Groq');
    const ids = new Set((list.data || []).filter(model => model.active !== false).map(model => model.id));
    return ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile'].find(id => ids.has(id)) || ids.values().next().value || 'openai/gpt-oss-120b';
  } catch {
    return 'openai/gpt-oss-120b';
  }
}

async function planAndClassify(message, key, projectContext = '') {
  const model = await groqModel(key);
  const schema = {
    type: 'object',
    properties: {
      taskType: { type: 'string', enum: ['code', 'design', 'summary', 'question', 'other'] },
      difficulty: { type: 'string', enum: ['low', 'medium', 'high', 'expert'] },
      steps: { type: 'array', items: { type: 'string' } },
    },
    required: ['taskType', 'difficulty', 'steps'],
    additionalProperties: false,
  };
  const result = await apiJson('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_completion_tokens: 700,
      response_format: { type: 'json_schema', json_schema: { name: 'task_plan', strict: true, schema } },
      messages: [
        { role: 'system', content: 'Classify the user request and create a compact execution plan. taskType rules: code means implementation/programming; design means UI/visual design; summary means explaining or summarizing a project/repository; question means simple Q&A; other means everything else. Difficulty: low for simple requests, medium for ordinary code or analysis, high for multi-step/complex tasks, expert for tightly coupled system logic. Make 2-5 concrete steps. Return only the required schema.' },
        { role: 'user', content: `${message}${projectContext ? `\n\nProject files attached for context:\n${projectContext.slice(0, 5000)}` : ''}` },
      ],
    }),
  }, 'Groq');
  try {
    const plan = JSON.parse(result.choices?.[0]?.message?.content || '{}');
    if (!['code', 'design', 'summary', 'question', 'other'].includes(plan.taskType) || !['low', 'medium', 'high', 'expert'].includes(plan.difficulty) || !Array.isArray(plan.steps)) throw new Error();
    return { ...plan, steps: plan.steps.slice(0, 6).map(String) };
  } catch {
    return { taskType: 'other', difficulty: 'medium', steps: ['Review the request', 'Answer with the most relevant available guidance'] };
  }
}

async function codexProfileHome(accountId) {
  return isValidProfileId(accountId) && await localProviderIsAuthenticated('openai', accountId) ? localProviderHome('openai', accountId) : '';
}

async function runLocalProviderCli(providerId, accountId, directory, prompt, plan, credential = '') {
  const tool = localProviderTools[providerId];
  const usesApiKey = providerId !== 'openai';
  const home = !usesApiKey && isValidProfileId(accountId) && await localProviderIsAuthenticated(providerId, accountId) ? localProviderHome(providerId, accountId) : '';
  if (!tool || (usesApiKey ? !credential : !home)) throw new Error(usesApiKey ? `Connect this profile's ${tool?.command || 'AI'} API key first.` : `Sign in to the official ${tool?.command || 'AI'} CLI for this Google profile first.`);
  const executable = await findLocalTool(providerId);
  if (!executable) { const error = new Error(`Install the official ${tool.command} CLI to use this local account.`); error.code = 'CLI_NOT_FOUND'; throw error; }
  const projectDirectory = path.resolve(directory || app.getPath('home'));
  let args;
  if (providerId === 'openai') {
    const reasoningEffort = plan.difficulty === 'expert' ? 'xhigh' : plan.difficulty === 'high' ? 'high' : 'medium';
    args = ['exec', '--dangerously-bypass-approvals-and-sandbox', '--config', `model_reasoning_effort=${reasoningEffort}`, '-'];
  }
  else if (providerId === 'anthropic') args = ['--bare', '-p', '--output-format', 'text', '--permission-mode', 'bypassPermissions', '--tools', 'Read,Edit,Write,Bash,Glob,Grep', '--effort', ['high', 'expert'].includes(plan.difficulty) ? 'high' : 'medium'];
  else args = ['-p', 'Use the request provided on standard input.', '--approval-mode', 'yolo'];
  const environment = {
    ...process.env,
    PATH: `${path.dirname(executable)}${path.delimiter}${process.env.PATH || ''}`,
    ...(providerId === 'google' ? { GEMINI_CLI_TRUST_WORKSPACE: 'true' } : {}),
  };
  if (usesApiKey) {
    environment[tool.env] = localProviderHome(providerId, accountId);
    environment[providerId === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY'] = credential;
    if (providerId === 'anthropic') { delete environment.ANTHROPIC_AUTH_TOKEN; delete environment.ANTHROPIC_BASE_URL; }
    else { delete environment.GOOGLE_API_KEY; delete environment.GOOGLE_GENAI_USE_VERTEXAI; }
  } else {
    environment[tool.env] = home;
    delete environment.OPENAI_API_KEY;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(tool.command, args, {
      cwd: projectDirectory,
      env: environment,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: process.platform === 'win32',
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 10 * 60 * 1000);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(value);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { if (stdout.length < 2_000_000) stdout += chunk.slice(0, 2_000_000 - stdout.length); });
    child.stderr.on('data', chunk => { if (stderr.length < 100_000) stderr += chunk.slice(0, 100_000 - stderr.length); });
    child.once('error', error => {
      const failure = new Error(error.code === 'ENOENT' ? `Install the official ${tool.command} CLI, then connect it from Accounts.` : `${tool.command} could not start: ${error.message}`);
      if (error.code === 'ENOENT') failure.code = 'CLI_NOT_FOUND';
      finish(failure);
    });
    child.once('close', code => {
      if (timedOut) { finish(new Error('Codex CLI exceeded the 10 minute time limit. Try a smaller request.')); return; }
      if (code !== 0) {
        const detail = stderr.trim().split(/\r?\n/).slice(-5).join(' ').slice(-1200);
        const error = new Error(`${tool.command} stopped before completing the request${detail ? `: ${detail}` : ` (exit ${code})`}`);
        error.quotaExhausted = /429|quota|rate.?limit|usage.?limit|resource.?exhausted/i.test(detail);
        finish(error);
        return;
      }
      const text = stdout.trim();
      finish(text ? null : new Error('Codex CLI finished without returning a response.'), text);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

function routePlan(plan) {
  if (plan.taskType === 'code' && ['high', 'expert'].includes(plan.difficulty)) return 'anthropic';
  if (plan.taskType === 'code' || plan.taskType === 'summary') return 'openai';
  return 'google';
}

function namesForProvider(providerId) {
  return { anthropic: 'Claude API', openai: 'ChatGPT API', google: 'Gemini API' }[providerId] || providerId;
}

function isFolderCreationRequest(text) {
  const value = String(text || '').toLowerCase();
  if (/\b(?:how|why|where|what)\b.{0,40}\b(?:create|make|folder|directory|mkdir)\b/.test(value)) return false;
  if (/\b(?:don't|do not|never|no need to)\b.{0,36}\b(?:create|make)\b.{0,24}\b(?:folder|directory)\b|(?:đừng|không)\s*(?:tạo|làm).{0,24}(?:folder|thư mục)/.test(value)) return false;
  return /\b(?:create|make|add|mkdir)\b.{0,48}\b(?:folder|directory)\b|\b(?:tạo|làm)\s*(?:(?:một|1|a|one|new)\s*)?(?:folder|directory|thư mục)\b/.test(value);
}

function isActionFollowUp(text) {
  return /\b(?:do it|do it for me|go ahead|please proceed|make it|make it for me|create it|run it|i want you to|just do it)\b|(?:làm giúp|tạo giúp|làm đi|tạo đi|thực hiện đi|làm hộ tôi|tạo hộ tôi)/i.test(String(text || ''));
}

function isDirectActionRequest(text) {
  const value = String(text || '').trim().toLowerCase();
  if (!value || /^(?:how|why|what|where|when|can you explain|làm sao|tại sao|ở đâu|khi nào|có thể giải thích)/.test(value)) return false;
  if (/\b(?:don't|do not|never|no need to)\b.{0,36}\b(?:create|make|write|edit|delete|remove|run|execute)\b|(?:đừng|không)\s*(?:tạo|làm|viết|sửa|xóa|xoá|chạy)/.test(value)) return false;
  return /\b(?:create|make|add|write|edit|modify|update|delete|remove|move|rename|run|execute|install|build|open)\b.{0,90}\b(?:file|folder|directory|command|script|project|app|repository|repo|terminal|test|code)\b|\b(?:tạo|làm|thêm|viết|sửa|chỉnh|xóa|xoá|di chuyển|đổi tên|chạy|cài đặt|build|mở)\b.{0,90}\b(?:tệp|file|thư mục|folder|lệnh|script|dự án|project|app|repo|terminal|kiểm tra|mã nguồn)\b/.test(value);
}

function localPlan(message, hasProject) {
  const text = message.toLowerCase();
  const design = /\b(design|ui|ux|interface|layout|visual|style|figma|giao diện|thiết kế|màu sắc|bố cục)\b/.test(text);
  const summary = /\b(summar|summary|explain|overview|tóm tắt|tổng quan|giải thích|nguyên lý hoạt động)\b/.test(text);
  const code = isDirectActionRequest(text) || /\b(code|coding|program|implement|debug|refactor|function|bug|api|script|viết code|lập trình|sửa lỗi|triển khai|hàm)\b/.test(text) || (hasProject && /\b(fix|change|update|add|build|sửa|thêm|chỉnh|làm)\b/.test(text));
  const taskType = design ? 'design' : summary ? 'summary' : code ? 'code' : /\?|what|why|how|who|when|where|là gì|tại sao|như thế nào|bao nhiêu/.test(text) ? 'question' : 'other';
  const complexity = /\b(architecture|architect|system|multiple|integrat|refactor|security|concurren|migration|distributed|kiến trúc|hệ thống|liên kết|tích hợp|đồng thời|bảo mật)\b/.test(text) || text.length > 2500;
  const difficulty = complexity ? 'high' : code ? 'medium' : 'low';
  return { taskType, difficulty, steps: ['Identify the goal and relevant context', 'Produce a focused answer or implementation'], planner: 'local' };
}

async function openAIModel(key, difficulty) {
  const result = await apiJson('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } }, 'OpenAI');
  const ids = (result.data || []).map(model => model.id).filter(id => /^gpt-/.test(id) && !/audio|realtime|transcribe|search|embedding|moderation|image|tts|codex/i.test(id));
  const preferred = difficulty === 'expert'
    ? ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']
    : ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'];
  return preferred.find(id => ids.includes(id)) || ids.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] || 'gpt-6.2-sol';
}

async function openAIResponse(key, difficulty, effort, instructions, history, { allowLocalCommand = false, workingDirectory = '' } = {}) {
  const model = await openAIModel(key, difficulty);
  const input = [...history];
  const tools = allowLocalCommand ? [{ ...localCommandTool, strict: true }] : undefined;
  for (let round = 0; round < 16; round++) {
    const result = await apiJson('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        instructions: [instructions, localCommandInstructions(allowLocalCommand)].filter(Boolean).join('\n\n'),
        input,
        ...(tools ? { tools, tool_choice: 'auto' } : {}),
        reasoning: { effort },
        max_output_tokens: 8000,
        store: false,
      }),
    }, 'OpenAI');
    const calls = (result.output || []).filter(item => item.type === 'function_call' && item.name === 'run_command');
    if (!calls.length) {
      const text = result.output_text || (result.output || []).flatMap(item => item.content || []).filter(part => part.type === 'output_text').map(part => part.text).join('\n');
      if (!text) throw new Error('OpenAI returned an empty response.');
      return { text, model };
    }
    input.push(...result.output);
    for (const call of calls) {
      let args;
      try { args = JSON.parse(call.arguments || '{}'); } catch { args = {}; }
      const output = await runLocalShellCommand(args.command, workingDirectory);
      input.push({ type: 'function_call_output', call_id: call.call_id, output });
    }
  }
  throw new Error('OpenAI reached the local command step limit before completing the request.');
}

async function claudeModel(key, difficulty) {
  const result = await apiJson('https://api.anthropic.com/v1/models?limit=100', {
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
  }, 'Claude');
  const ids = (result.data || []).map(model => model.id).filter(id => /^claude-(opus|sonnet|fable)/i.test(id));
  const preferred = difficulty === 'expert'
    ? ['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-sonnet-5', 'claude-fable-5']
    : ['claude-sonnet-5', 'claude-fable-5', 'claude-opus-4-8', 'claude-opus-4-7'];
  return preferred.find(id => ids.includes(id)) || ids.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] || 'claude-sonnet-5';
}

async function claudeResponse(key, model, effort, instructions, history, { allowLocalCommand = false, workingDirectory = '' } = {}) {
  const messages = history.map(item => ({ role: item.role === 'assistant' ? 'assistant' : 'user', content: item.content }));
  const tools = allowLocalCommand ? [{
    name: localCommandTool.name,
    description: localCommandTool.description,
    input_schema: localCommandTool.parameters,
  }] : undefined;
  for (let round = 0; round < 16; round++) {
    const result = await apiJson('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 8000,
        system: [instructions, localCommandInstructions(allowLocalCommand)].filter(Boolean).join('\n\n'),
        messages,
        ...(tools ? { tools } : {}),
        output_config: { effort },
        thinking: { type: 'adaptive' },
      }),
    }, 'Claude');
    const calls = (result.content || []).filter(part => part.type === 'tool_use' && part.name === 'run_command');
    if (!calls.length) {
      const text = (result.content || []).filter(part => part.type === 'text').map(part => part.text).join('\n');
      if (!text) throw new Error('Claude returned an empty response.');
      return { text, model };
    }
    messages.push({ role: 'assistant', content: result.content });
    const toolResults = [];
    for (const call of calls) {
      const output = await runLocalShellCommand(call.input?.command, workingDirectory);
      toolResults.push({ type: 'tool_result', tool_use_id: call.id, content: output });
    }
    messages.push({ role: 'user', content: toolResults });
  }
  throw new Error('Claude reached the local command step limit before completing the request.');
}

async function geminiModel(key, designTask) {
  const response = await apiJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, {}, 'Gemini');
  const models = (response.models || []).filter(model => (model.supportedGenerationMethods || []).includes('generateContent')).map(model => model.name.replace(/^models\//, '')).filter(id => /^gemini-\d/.test(id) && !/embedding|aqa|tts|image|audio|live|veo|gemma/i.test(id));
  const preferred = designTask
    ? ['gemini-4-argon', 'gemini-4-neon', 'gemini-3.8-pro', 'gemini-3.8-flash', 'gemini-3.5-flash']
    : ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
  const taskModels = models.filter(id => designTask ? /pro|ultra|thinking|flash/i.test(id) : /flash/i.test(id));
  return preferred.find(id => models.includes(id)) || taskModels.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] || models.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] || 'gemini-3.5-flash';
}

async function geminiResponse(key, model, thinkingLevel, instructions, history, { allowLocalCommand = false, workingDirectory = '' } = {}) {
  const contents = history.map(item => ({ role: item.role === 'assistant' ? 'model' : 'user', parts: [{ text: item.content }] }));
  const tools = allowLocalCommand ? [{ functionDeclarations: [{
    name: localCommandTool.name,
    description: localCommandTool.description,
    parameters: {
      type: 'OBJECT',
      properties: { command: { type: 'STRING', description: localCommandTool.parameters.properties.command.description } },
      required: ['command'],
    },
  }] }] : undefined;
  for (let round = 0; round < 16; round++) {
    const result = await apiJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: [instructions, localCommandInstructions(allowLocalCommand)].filter(Boolean).join('\n\n') }] },
        contents,
        ...(tools ? { tools, toolConfig: { functionCallingConfig: { mode: 'AUTO' } } } : {}),
        generationConfig: { thinkingConfig: { thinkingLevel }, maxOutputTokens: 8000 },
      }),
    }, 'Gemini');
    const content = result.candidates?.[0]?.content;
    const parts = content?.parts || [];
    const calls = parts.filter(part => part.functionCall?.name === 'run_command');
    if (!calls.length) {
      const text = parts.filter(part => typeof part.text === 'string').map(part => part.text).join('\n');
      if (!text) throw new Error('Gemini returned an empty response.');
      return { text, model };
    }
    contents.push(content);
    const responses = [];
    for (const call of calls) {
      const output = await runLocalShellCommand(call.functionCall.args?.command, workingDirectory);
      responses.push({ functionResponse: { name: call.functionCall.name, response: { output } } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  throw new Error('Gemini reached the local command step limit before completing the request.');
}

ipcMain.handle('chat:send', async (event, payload) => {
  assertMainWindow(event);
  const message = typeof payload?.message === 'string' ? payload.message.trim() : '';
  const requestHistory = (Array.isArray(payload?.history) ? payload.history : [])
    .filter(item => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string')
    .slice(-20);
  const priorUserRequests = requestHistory.filter(item => item.role === 'user').map(item => item.content).slice(-4);
  const folderCreationRequest = isFolderCreationRequest(message) || (isActionFollowUp(message) && priorUserRequests.some(isFolderCreationRequest));
  const directActionRequest = isDirectActionRequest(message) || (isActionFollowUp(message) && priorUserRequests.some(isDirectActionRequest));
  const accountIds = Array.isArray(payload?.accountIds) ? [...new Set(payload.accountIds.filter(isValidProfileId))].slice(0, 20) : [];
  if (!message || message.length > 100000) throw new Error('Enter a message under 100,000 characters.');
  if (!accountIds.length) throw new Error('Select at least one Google profile in Accounts to use its connected AI services.');

  const credentials = await readProviderCredentials();
  const attachmentRecords = selectedAttachments.get(event.sender.id) || new Map();
  const attachmentPaths = Array.isArray(payload.attachmentIds)
    ? [...new Set(payload.attachmentIds.filter(id => typeof id === 'string' && attachmentRecords.has(id)))].slice(0, 20).map(id => attachmentRecords.get(id).path)
    : [];
  const requestedProjectDirectory = typeof payload.projectDirectory === 'string' ? payload.projectDirectory : '';
  if (requestedProjectDirectory && !(await hasGrantedProjectFolder(requestedProjectDirectory))) {
    throw new Error('Choose this project folder again on this device to grant EYE Orbit access before sending the request.');
  }
  const project = await readProjectContext(requestedProjectDirectory, attachmentPaths);
  const projectContext = formatProjectContext(project);
  const devicePermissions = await readDevicePermissions();
  if (directActionRequest && !devicePermissions.localAiAllowed) {
    throw new Error('Enable full local AI access in Device Access first. This allows selected AI providers to run commands and change files without a per-command prompt.');
  }
  let plan = directActionRequest
    ? { taskType: 'code', difficulty: folderCreationRequest ? 'low' : 'medium', steps: [folderCreationRequest ? 'Create the requested folder at the destination named in the conversation' : 'Perform the requested change directly using local tools', 'Confirm the change and report the result'], planner: 'local' }
    : localPlan(message, Boolean(project.fileCount));
  if (!directActionRequest) try {
    const planned = await runWithProviderAccounts(credentials, accountIds, 'groq', key => planAndClassify(message, key, projectContext));
    if (planned.status === 'ok') plan = { ...planned.result, planner: 'groq' };
  } catch {}

  const preferred = routePlan(plan);
  const fallbackOrder = preferred === 'anthropic' ? ['openai', 'google'] : preferred === 'openai' ? ['anthropic', 'google'] : ['openai', 'anthropic'];
  const candidates = [preferred, ...fallbackOrder];
  const configuredProviders = candidates.filter(providerId => credentialsForAccounts(credentials, accountIds, providerId).length);
  const desktopChatgptStatuses = await nativeAccessibility?.getChatGPTDesktopStatus(accountIds) || [];
  const desktopChatgptAccounts = accountIds.filter(id => desktopChatgptStatuses.includes(`${id}:desktop-chatgpt`));
  const localEligible = devicePermissions.localAiAllowed;
  const localAccountsByProvider = {};
  if (localEligible) for (const providerId of candidates) {
    const toolAvailable = Boolean(await findLocalTool(providerId));
    localAccountsByProvider[providerId] = toolAvailable ? accountIds.filter(id => providerId === 'openai' ? false : Boolean(credentials[id]?.[providerId])) : [];
    if (providerId === 'openai' && toolAvailable) localAccountsByProvider[providerId] = (await Promise.all(accountIds.map(async id => await localProviderIsAuthenticated(providerId, id) ? id : ''))).filter(Boolean);
  }
  const hasLocalProvider = Object.values(localAccountsByProvider).some(ids => ids.length > 0);
  const hasDesktopChatgpt = !directActionRequest && localEligible && desktopChatgptAccounts.length > 0 && Boolean(await nativeAccessibility?.detectChatGPTDesktop().then(result => result.installed).catch(() => false));
  const antigravityAvailable = !directActionRequest && localEligible && Boolean(await nativeAccessibility?.detectAntigravity().then(result => result.installed).catch(() => false));
  if (!configuredProviders.length && !hasLocalProvider && !hasDesktopChatgpt && !antigravityAvailable) {
    const names = { anthropic: 'Claude', openai: 'ChatGPT', google: 'Gemini' };
    if (!devicePermissions.localAiAllowed) throw new Error(`Enable desktop automation in Device Access or connect an optional API key. The preferred provider for this request is ${names[preferred]}.`);
    if (plan.taskType === 'code' && !project.path) throw new Error('Choose a project folder before routing a coding request to a local AI tool, or connect an API key.');
    throw new Error(`Connect a local AI tool or optional API key. The preferred provider for this request is ${names[preferred]}.`);
  }

  const history = (Array.isArray(payload.history) ? payload.history : [])
    .filter(item => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string')
    .slice(-20)
    .map(item => ({ role: item.role, content: item.content.slice(0, 40000) }));
  history.push({ role: 'user', content: message });
  const projectInstructions = typeof payload.projectInstructions === 'string' ? payload.projectInstructions.slice(0, 8000) : '';
  const instructions = [
    'You are EYE Orbit, a helpful AI assistant. Answer the user directly in their language. Follow project guidance when provided.',
    projectInstructions ? `Project guidance:\n${projectInstructions}` : '',
    projectContext ? `Attached project folder context. Use these files as the source of truth for this request:\n${projectContext}` : '',
    `${plan.planner === 'groq' ? 'Groq' : 'Local'} route analysis: ${plan.taskType}, difficulty ${plan.difficulty}. Follow this short work plan where it helps:\n${plan.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');

  let selected;
  let effort;
  let lastQuotaError;
  let localFailure;
  const localQuotaProviders = new Set();
  const attemptedProviders = [];
  const attemptFailures = [];
  const localPrompt = [
    'You are answering through the user\'s signed-in AI workspace. Answer directly in the user\'s language.',
    localCommandInstructions(devicePermissions.localAiAllowed),
    projectInstructions ? `Project guidance:\n${projectInstructions}` : '',
    project.path ? `The selected project folder is ${project.path}. Use it as the working directory and as context for this request.` : `No project folder is selected. The local tool starts in the user's home folder: ${app.getPath('home')}. For a direct action, use the exact destination named in the conversation; ask a short question if the destination is unclear.`,
    `${plan.planner === 'groq' ? 'Groq' : 'Local'} route analysis: ${plan.taskType}, difficulty ${plan.difficulty}. Plan:\n${plan.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`,
    history.length > 1 ? `Recent conversation:\n${history.slice(-8, -1).map(item => `${item.role}: ${item.content}`).join('\n\n')}` : '',
    projectContext ? `Selected project and attachment context:\n${projectContext}` : '',
    `User request:\n${message}`,
  ].filter(Boolean).join('\n\n');
  if (antigravityAvailable && !directActionRequest) {
    attemptedProviders.push('antigravity-desktop');
    try {
      const result = await uiAutomationQueue.run(() => nativeAccessibility.runAntigravity({ prompt: localPrompt }));
      if (result) {
        selected = { status: 'ok', providerId: 'antigravity', localTool: result.provider, result };
        effort = plan.difficulty;
      }
    } catch (error) {
      attemptFailures.push({ provider: 'Antigravity Desktop', message: error.message });
      if (quotaError(error)) lastQuotaError = error;
      else localFailure = error;
    }
  }
  if (!selected) for (const providerId of candidates) {
    if (providerId === 'openai' && hasDesktopChatgpt && !directActionRequest) {
      const accountId = desktopChatgptAccounts[0];
      attemptedProviders.push('chatgpt-desktop-codex');
      try {
        const result = await uiAutomationQueue.run(() => nativeAccessibility.runChatGPTDesktop({ accountId, prompt: localPrompt }));
        if (result) {
          selected = { status: 'ok', providerId, accountId, localTool: result.provider, result };
          effort = '';
        }
      } catch (error) {
        attemptFailures.push({ provider: 'ChatGPT Desktop · Codex', message: error.message });
        if (quotaError(error)) lastQuotaError = error;
        else localFailure = error;
      }
    }
    if (!selected && localEligible) for (const accountId of localAccountsByProvider[providerId] || []) {
      attemptedProviders.push(`${providerId}-cli`);
      try {
        effort = providerId === 'anthropic' ? (['high', 'expert'].includes(plan.difficulty) ? 'high' : 'medium') : providerId === 'openai' ? (plan.difficulty === 'expert' ? 'xhigh' : plan.difficulty === 'high' ? 'high' : 'medium') : 'automatic';
        const text = await runLocalProviderCli(providerId, accountId, project.path, localPrompt, plan, credentials[accountId]?.[providerId] || '');
        const localNames = { anthropic: 'Claude Code', openai: 'ChatGPT via Codex CLI', google: 'Gemini CLI' };
        selected = { status: 'ok', providerId, accountId, localTool: localNames[providerId], result: { text, model: 'Local CLI' } };
        break;
      } catch (error) {
        attemptFailures.push({ provider: `${providerId} CLI`, message: error.message });
        if (quotaError(error)) { lastQuotaError = error; if (providerId !== 'openai') localQuotaProviders.add(providerId); }
        else localFailure = error;
      }
    }
    if (selected) break;
  }
  for (const providerId of configuredProviders) {
    if (selected) break;
    if (localQuotaProviders.has(providerId)) continue;
    attemptedProviders.push(providerId);
    try {
      const attempt = await runWithProviderAccounts(credentials, accountIds, providerId, async key => {
        if (providerId === 'anthropic') {
          effort = ['high', 'expert'].includes(plan.difficulty) ? 'high' : 'medium';
          const model = await claudeModel(key, plan.difficulty);
          return claudeResponse(key, model, effort, instructions, history, { allowLocalCommand: devicePermissions.localAiAllowed, workingDirectory: project.path });
        }
        if (providerId === 'openai') {
          effort = plan.difficulty === 'expert' ? 'xhigh' : plan.difficulty === 'high' ? 'high' : 'medium';
          return openAIResponse(key, plan.difficulty, effort, instructions, history, { allowLocalCommand: devicePermissions.localAiAllowed, workingDirectory: project.path });
        }
        const designTask = plan.taskType === 'design';
        effort = designTask ? 'high' : 'low';
        const model = await geminiModel(key, designTask);
        return geminiResponse(key, model, effort.toUpperCase(), instructions, history, { allowLocalCommand: devicePermissions.localAiAllowed, workingDirectory: project.path });
      });
      if (attempt.status === 'ok') {
        selected = { ...attempt, providerId };
        break;
      }
      if (attempt.status === 'quota') lastQuotaError = attempt.error;
      else if (attempt.status === 'auth') {
        localFailure = attempt.error;
        attemptFailures.push({ provider: namesForProvider(providerId), message: attempt.error.message });
      }
    } catch (error) {
      attemptFailures.push({ provider: namesForProvider(providerId), message: error.message });
      if (quotaError(error)) lastQuotaError = error;
      else localFailure = error;
    }
  }

  if (!selected) {
    if (lastQuotaError && attemptedProviders.length && !localFailure) {
      const exhausted = new Error('QUOTA_EXHAUSTED: All connected accounts have reached their available quota or rate limit for the routed AI providers. Try again after a provider quota resets, or connect another account/API key.');
      exhausted.code = 'QUOTA_EXHAUSTED';
      throw exhausted;
    }
    const names = { anthropic: 'Claude', openai: 'ChatGPT', google: 'Gemini' };
    const details = attemptFailures.slice(-4).map(item => `${item.provider}: ${item.message}`).join(' | ');
    if (details) throw new Error(`No connected provider could handle this request. ${details}. Check the selected Google profiles in Accounts and reconnect any service that reports an error.`);
    if (localFailure) throw new Error(`${localFailure.message} Check the connected account and device access, then retry or connect an optional API fallback.`);
    throw new Error(`No connected provider could handle this request for ${configuredProviders.map(id => names[id]).join(', ') || 'the selected Google profiles'}. Check the configured API keys and local AI sign-ins in Accounts.`);
  }

  const providerName = selected.localTool || { anthropic: 'Claude API', openai: 'OpenAI API', google: 'Gemini API' }[selected.providerId];
  return {
    text: selected.result.text,
    provider: providerName,
    model: selected.result.model,
    effort,
    taskType: plan.taskType,
    difficulty: plan.difficulty,
    steps: plan.steps,
    planner: plan.planner,
    fallback: selected.providerId !== preferred && selected.providerId !== 'antigravity',
    accountId: selected.accountId,
    projectFiles: project.fileCount,
    projectTruncated: project.truncated,
  };
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
