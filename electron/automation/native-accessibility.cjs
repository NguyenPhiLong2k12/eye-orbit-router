const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');

const execFileAsync = promisify(execFile);

class NativeAccessibilityController {
  constructor({ userDataPath, scriptDirectory }) {
    this.userDataPath = userDataPath;
    this.scriptDirectory = scriptDirectory || __dirname;
    this.taskDirectory = path.join(userDataPath, 'automation-tasks');
    this.desktopStatusPath = path.join(userDataPath, 'chatgpt-desktop-status.json');
  }

  async detectChatGPTDesktop() {
    if (process.platform === 'darwin') {
      let running = false;
      try { running = Boolean((await execFileAsync('pgrep', ['-ix', 'ChatGPT'], { timeout: 2000 })).stdout.trim()); } catch {}
      const candidates = [
        '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT',
        path.join(process.env.HOME || '', 'Applications/ChatGPT.app/Contents/MacOS/ChatGPT'),
      ];
      for (const executable of candidates) {
        try { await fs.access(executable); return { installed: true, executable, running }; } catch {}
      }
      if (running) return { installed: true, running: true };
      return { installed: false, running: false };
    }
    if (process.platform === 'win32') {
      let running = false;
      let executable = '';
      try {
        const result = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "$p=Get-Process -Name ChatGPT -ErrorAction SilentlyContinue | Select-Object -First 1; if($p){Write-Output $p.Path}"], { timeout: 3000, windowsHide: true });
        executable = result.stdout.trim();
        running = Boolean(executable);
      } catch {}
      try {
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "Get-StartApps | Where-Object { $_.Name -match '^ChatGPT' } | Select-Object -First 1 -ExpandProperty AppID"], { timeout: 4000, windowsHide: true });
        const appUserModelId = stdout.trim();
        if (appUserModelId) return { installed: true, appUserModelId, running, executable };
      } catch {}
      if (running) return { installed: true, running: true, executable };
    }
    return { installed: false, running: false };
  }

  async openChatGPTDesktop(accountId = '') {
    const appInfo = await this.detectChatGPTDesktop();
    if (!appInfo.installed) throw new Error('Install the official ChatGPT desktop app first: https://chatgpt.com/download/');
    if (process.platform === 'darwin') {
      const child = spawn('open', ['-a', 'ChatGPT'], { detached: true, stdio: 'ignore' });
      child.unref();
    } else if (appInfo.appUserModelId) {
      const child = spawn('explorer.exe', [`shell:AppsFolder\\${appInfo.appUserModelId}`], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    } else if (appInfo.executable) {
      const child = spawn('powershell.exe', ['-NoProfile', '-Command', 'Start-Process', '-FilePath', appInfo.executable], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    }
    if (/^[0-9]{8,32}$/.test(accountId)) {
      let state = {};
      try { state = JSON.parse(await fs.readFile(this.desktopStatusPath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      state[accountId] = { ready: false, pending: true, updatedAt: new Date().toISOString() };
      await fs.mkdir(this.userDataPath, { recursive: true, mode: 0o700 });
      const temporaryPath = `${this.desktopStatusPath}.tmp`;
      await fs.writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
      await fs.rename(temporaryPath, this.desktopStatusPath);
    }
    return { opened: true };
  }

  async getChatGPTDesktopStatus(accountIds = []) {
    let state = {};
    try {
      state = JSON.parse(await fs.readFile(this.desktopStatusPath, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Could not read ChatGPT desktop sign-in status.');
    }
    return [...new Set([...accountIds, ...Object.keys(state)])]
      .filter(id => /^[0-9]{8,32}$/.test(id))
      .flatMap(id => [
        ...(state[id]?.ready === true ? [`${id}:desktop-chatgpt`] : []),
        ...(state[id]?.pending === true ? [`${id}:desktop-chatgpt-pending`] : []),
      ]);
  }

  async finishChatGPTDesktopSignIn(accountId) {
    if (!/^[0-9]{8,32}$/.test(accountId)) throw new Error('Choose a valid Google profile first.');
    const appInfo = await this.detectChatGPTDesktop();
    if (!appInfo.installed) throw new Error('Install the official ChatGPT desktop app first: https://chatgpt.com/download/');
    let state = {};
    try { state = JSON.parse(await fs.readFile(this.desktopStatusPath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error('Could not read ChatGPT desktop sign-in status.'); }
    state[accountId] = { ready: true, pending: false, updatedAt: new Date().toISOString() };
    await fs.mkdir(this.userDataPath, { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.desktopStatusPath}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
    await fs.rename(temporaryPath, this.desktopStatusPath);
    return { ready: true, accountId };
  }

  async markChatGPTDesktopDisconnected(accountId) {
    let state = {};
    try { state = JSON.parse(await fs.readFile(this.desktopStatusPath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (state[accountId]) {
      delete state[accountId];
      const temporaryPath = `${this.desktopStatusPath}.tmp`;
      await fs.writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
      await fs.rename(temporaryPath, this.desktopStatusPath);
    }
  }

  async runChatGPTDesktop({ accountId, prompt, timeoutMs = 180000 }) {
    const appInfo = await this.detectChatGPTDesktop();
    if (!appInfo.installed) return null;
    if (!appInfo.running) await this.openChatGPTDesktop();
    await fs.mkdir(this.taskDirectory, { recursive: true, mode: 0o700 });
    const taskFile = path.join(this.taskDirectory, `chatgpt-desktop-${Date.now()}.json`);
    await fs.writeFile(taskFile, JSON.stringify({ prompt, timeoutMs, provider: 'chatgpt' }), { mode: 0o600 });
    try {
      const scriptPath = path.join(this.scriptDirectory, process.platform === 'win32' ? 'windows-uia.ps1' : 'macos-accessibility.applescript');
      const output = process.platform === 'win32'
        ? await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-TaskFile', taskFile], { timeout: timeoutMs + 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true })
        : await execFileAsync('osascript', [scriptPath, taskFile], { timeout: timeoutMs + 15000, maxBuffer: 4 * 1024 * 1024 });
      const raw = output.stdout.trim().split(/\r?\n/).at(-1) || '';
      const result = JSON.parse(raw);
      if (result.error) {
        const error = new Error(result.error);
        error.code = result.code || 'ACCESSIBILITY_UNAVAILABLE';
        if (result.code === 'QUOTA_EXHAUSTED') error.quotaExhausted = true;
        if (result.code === 'AUTH_REQUIRED') await this.markChatGPTDesktopDisconnected(accountId);
        throw error;
      }
      if (!result.text?.trim()) throw new Error('ChatGPT desktop did not expose its Codex response through Accessibility.');
      return { text: result.text.trim(), model: 'Codex desktop session', provider: 'ChatGPT Desktop · Codex' };
    } catch (error) {
      if (/not authorized|not permitted|assistive access|accessibility permission|not allowed to send/i.test(error.message || '')) {
        throw new Error(process.platform === 'darwin'
          ? 'Grant EYE Orbit Accessibility permission in System Settings > Privacy & Security > Accessibility, then retry.'
          : 'Windows blocked UI Automation access to ChatGPT Desktop. Enable access for EYE Orbit in Windows Settings, then retry.');
      }
      throw error;
    } finally {
      await fs.unlink(taskFile).catch(() => {});
    }
  }

  async detectAntigravity() {
    if (process.platform === 'darwin') {
      let running = false;
      try { running = Boolean((await execFileAsync('pgrep', ['-ix', 'Antigravity'], { timeout: 2000 })).stdout.trim()); } catch {}
      const candidates = [
        '/Applications/Antigravity.app/Contents/MacOS/Antigravity',
        path.join(process.env.HOME || '', 'Applications/Antigravity.app/Contents/MacOS/Antigravity'),
      ];
      for (const executable of candidates) {
        try { await fs.access(executable); return { installed: true, executable, running }; } catch {}
      }
      if (running) return { installed: true, running: true };
      return { installed: false, running: false };
    }

    if (process.platform === 'win32') {
      let running = false;
      let runningPath = '';
      try {
        const result = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "$p=Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Select-Object -First 1; if($p){Write-Output $p.Path}"], { timeout: 3000, windowsHide: true });
        runningPath = result.stdout.trim();
        running = Boolean(runningPath);
      } catch {}
      const roots = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
      for (const root of roots) {
        const executable = path.join(root, 'Programs', 'Antigravity', 'Antigravity.exe');
        try { await fs.access(executable); return { installed: true, executable, running, ...(runningPath ? { runningPath } : {}) }; } catch {}
      }
      try {
        const { stdout } = await execFileAsync('where.exe', ['Antigravity.exe'], { timeout: 2000 });
        const executable = stdout.split(/\r?\n/).map(value => value.trim()).find(Boolean);
        if (executable) return { installed: true, executable, running, ...(runningPath ? { runningPath } : {}) };
      } catch {}
      if (running) return { installed: true, running: true, executable: runningPath };
      return { installed: false, running: false };
    }
    return { installed: false, running: false };
  }

  async ensureRunning(appInfo) {
    if (appInfo.running) return true;
    if (!appInfo.installed) return false;
    if (process.platform === 'darwin') {
      const child = spawn('open', ['-a', 'Antigravity'], { detached: true, stdio: 'ignore' });
      child.unref();
    } else if (process.platform === 'win32' && appInfo.executable) {
      const child = spawn('powershell.exe', ['-NoProfile', '-Command', 'Start-Process', '-FilePath', appInfo.executable], { detached: true, stdio: 'ignore' });
      child.unref();
    } else return false;
    await new Promise(resolve => setTimeout(resolve, 1200));
    return true;
  }

  async runAntigravity({ prompt, timeoutMs = 180000 }) {
    const appInfo = await this.detectAntigravity();
    if (!appInfo.installed) return null;
    await this.ensureRunning(appInfo);
    await fs.mkdir(this.taskDirectory, { recursive: true, mode: 0o700 });
    const taskFile = path.join(this.taskDirectory, `antigravity-${Date.now()}.json`);
    await fs.writeFile(taskFile, JSON.stringify({ prompt, timeoutMs }), { mode: 0o600 });
    try {
      let output;
      if (process.platform === 'win32') {
        output = await execFileAsync('powershell.exe', [
          '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(this.scriptDirectory, 'windows-uia.ps1'), '-TaskFile', taskFile,
        ], { timeout: timeoutMs + 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
      } else if (process.platform === 'darwin') {
        output = await execFileAsync('osascript', [path.join(this.scriptDirectory, 'macos-accessibility.applescript'), taskFile], {
          timeout: timeoutMs + 15000, maxBuffer: 4 * 1024 * 1024,
        });
      } else {
        return null;
      }
      const raw = output.stdout.trim().split(/\r?\n/).at(-1) || '';
      const result = JSON.parse(raw);
      if (result.error) {
        const error = new Error(result.error);
        error.code = result.code || 'ACCESSIBILITY_UNAVAILABLE';
        if (result.code === 'QUOTA_EXHAUSTED') error.quotaExhausted = true;
        throw error;
      }
      if (!result.text?.trim()) throw new Error('Antigravity did not expose its response text through the accessibility tree.');
      return { text: result.text.trim(), model: 'Antigravity Desktop', provider: 'Antigravity Desktop' };
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new Error(process.platform === 'darwin'
          ? 'Antigravity desktop control needs macOS Accessibility permission for EYE Orbit in System Settings > Privacy & Security > Accessibility.'
          : 'Antigravity desktop control needs Windows UI Automation access.');
      }
      if (/not authorized|not permitted|assistive access|accessibility permission|not allowed to send/i.test(error.message || '')) {
        throw new Error(process.platform === 'darwin'
          ? 'Grant EYE Orbit Accessibility permission in System Settings > Privacy & Security > Accessibility, then retry.'
          : 'Windows blocked UI Automation access to Antigravity. Enable access for EYE Orbit in Windows Settings, then retry.');
      }
      if (/timed out|killed/i.test(error.message || '')) {
        const timeout = new Error('Antigravity did not finish the response before the timeout.');
        timeout.code = 'RESPONSE_TIMEOUT';
        throw timeout;
      }
      throw error;
    } finally {
      await fs.unlink(taskFile).catch(() => {});
    }
  }
}

module.exports = { NativeAccessibilityController };
