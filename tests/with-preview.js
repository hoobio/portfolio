import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const PREVIEW_URL = 'http://localhost:4173/';
const STARTUP_TIMEOUT_MS = 5 * 60 * 1000;
const isWindows = process.platform === 'win32';

const command = process.argv.slice(2).join(' ');
if (!command) {
  console.error('Usage: node tests/with-preview.js <command> [args...]');
  process.exit(2);
}

const server = spawn('pnpm run build:preview', {
  shell: true,
  stdio: 'inherit',
  detached: !isWindows,
});

const serverRunning = () => server.exitCode === null && server.signalCode === null;

const stopServer = () => {
  if (!serverRunning()) return;
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
};

process.on('SIGINT', () => {
  stopServer();
  process.exit(130);
});

const waitForServer = async () => {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let lastFailure = 'no response';
  while (Date.now() < deadline) {
    if (!serverRunning()) {
      throw new Error(
        `build:preview exited with code ${server.exitCode} before ${PREVIEW_URL} responded`,
      );
    }
    try {
      const response = await fetch(PREVIEW_URL, { signal: AbortSignal.timeout(5000) });
      if (response.status === 200) return;
      lastFailure = `HTTP ${response.status}`;
    } catch (error) {
      lastFailure = error.cause?.code ?? error.message;
    }
    await sleep(1000);
  }
  throw new Error(
    `${PREVIEW_URL} did not respond with HTTP 200 within ${STARTUP_TIMEOUT_MS / 1000}s (last: ${lastFailure})`,
  );
};

const run = (cmd) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, { shell: true, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });

try {
  await waitForServer();
  process.exitCode = await run(command);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  stopServer();
}
