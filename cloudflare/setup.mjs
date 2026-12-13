import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cloudflareDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(cloudflareDirectory, '..');
const wranglerPath = path.join(cloudflareDirectory, 'wrangler.jsonc');
const localEnvPath = path.join(projectDirectory, '.env.local');
const encryptionKeyPath = path.join(cloudflareDirectory, '.data-encryption-key');
const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function run(args, { input, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['wrangler@latest', ...args], {
      cwd: cloudflareDirectory,
      stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'],
      windowsHide: true,
      shell: process.platform === 'win32',
    });
    let stdout = '';
    if (capture) child.stdout.on('data', chunk => { stdout += chunk.toString(); process.stdout.write(chunk); });
    child.once('error', () => reject(new Error('Could not start Wrangler. Install Node.js and retry.')));
    child.once('close', code => code === 0 ? resolve(stdout) : reject(new Error(`Wrangler command failed with exit code ${code ?? 'unknown'}.`)));
    if (input !== undefined) child.stdin.end(`${input}\n`);
  });
}

const localEnv = await readFile(localEnvPath, 'utf8').catch(() => '');
const googleSecretLine = localEnv.split(/\r?\n/).find(line => line.trim().startsWith('GOOGLE_CLIENT_SECRET='));
if (!googleSecretLine?.slice(googleSecretLine.indexOf('=') + 1).trim()) {
  throw new Error('Add GOOGLE_CLIENT_SECRET to the ignored .env.local file before setup.');
}

await run(['whoami']);
const wranglerConfig = JSON.parse(await readFile(wranglerPath, 'utf8'));
const databaseExistsInConfig = Array.isArray(wranglerConfig.d1_databases) && wranglerConfig.d1_databases.length > 0;
let encryptionKey;
try {
  encryptionKey = (await readFile(encryptionKeyPath, 'utf8')).trim();
  if (Buffer.from(encryptionKey, 'base64').length !== 32) throw new Error('Invalid key file.');
} catch (error) {
  if (error.code !== 'ENOENT') throw new Error('The saved Cloudflare encryption key is invalid; refusing to replace it.');
  if (databaseExistsInConfig) throw new Error('The D1 binding already exists but .data-encryption-key is missing. Refusing to rotate the key and risk losing stored data.');
  encryptionKey = randomBytes(32).toString('base64');
  await writeFile(encryptionKeyPath, `${encryptionKey}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
}

if (!databaseExistsInConfig) {
  await run(['d1', 'create', 'eye-orbit-sync', '--binding', 'DB', '--update-config']);
  const updatedConfig = JSON.parse(await readFile(wranglerPath, 'utf8'));
  if (!updatedConfig.d1_databases?.some(binding => binding.binding === 'DB' && binding.database_id)) {
    throw new Error('Wrangler did not add the D1 binding to wrangler.jsonc.');
  }
}

await run(['d1', 'migrations', 'apply', 'eye-orbit-sync', '--remote', '--force']);
await run(['deploy'], { capture: true });
await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(cloudflareDirectory, 'upload-google-client-secret.mjs')], {
    cwd: cloudflareDirectory,
    stdio: 'inherit',
    windowsHide: true,
  });
  child.once('error', () => reject(new Error('Could not upload the Google OAuth secret to Cloudflare.')));
  child.once('close', code => code === 0 ? resolve() : reject(new Error(`Google OAuth secret upload failed (${code ?? 'unknown'}).`)));
});
await run(['secret', 'put', 'DATA_ENCRYPTION_KEY'], { input: encryptionKey });
const deployOutput = await run(['deploy'], { capture: true });
const workerUrl = deployOutput.replace(/\u001b\[[0-9;]*m/g, '').match(/https:\/\/[A-Za-z0-9.-]+\.workers\.dev/)?.[0];
if (!workerUrl) throw new Error('Worker deployed, but Wrangler did not print its URL. Add its workers.dev URL to VITE_CLOUDFLARE_API_URL in .env.local.');

const envLines = localEnv.split(/\r?\n/).filter(Boolean);
const urlLine = `VITE_CLOUDFLARE_API_URL=${workerUrl}`;
const existingIndex = envLines.findIndex(line => line.trim().startsWith('VITE_CLOUDFLARE_API_URL='));
if (existingIndex >= 0) envLines[existingIndex] = urlLine;
else envLines.push(urlLine);
await writeFile(localEnvPath, `${envLines.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 });
process.stdout.write(`\nCloud sync is deployed at ${workerUrl}\nRestart EYE Orbit or rebuild its installer to use this URL.\n`);
