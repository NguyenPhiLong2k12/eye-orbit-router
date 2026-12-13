import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cloudflareDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(cloudflareDirectory, '..');
const localEnvPath = path.join(projectDirectory, '.env.local');
const localEnv = await readFile(localEnvPath, 'utf8').catch(() => '');
const secretLine = localEnv.split(/\r?\n/).find(line => line.trim().startsWith('GOOGLE_CLIENT_SECRET='));
const secret = secretLine?.slice(secretLine.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');

if (!secret) {
  process.stderr.write('GOOGLE_CLIENT_SECRET is missing from the ignored .env.local file.\n');
  process.exit(1);
}

const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(executable, ['wrangler@latest', 'secret', 'put', 'GOOGLE_CLIENT_SECRET'], {
  cwd: cloudflareDirectory,
  stdio: ['pipe', 'inherit', 'inherit'],
  windowsHide: true,
  shell: process.platform === 'win32',
});
child.once('error', () => {
  process.stderr.write('Could not start Wrangler. Install Node.js and retry.\n');
  process.exitCode = 1;
});
child.once('close', code => { process.exitCode = typeof code === 'number' ? code : 1; });
child.stdin.end(`${secret}\n`);
