import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

function resolveChromiumFallback(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  }
  const cacheDir = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  if (!fs.existsSync(cacheDir)) return undefined;
  const dirs = fs
    .readdirSync(cacheDir)
    .filter((d) => d.startsWith('chromium_headless_shell-'))
    .sort()
    .reverse();
  for (const d of dirs) {
    const exe = path.join(cacheDir, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

const fallbackExecutable = resolveChromiumFallback();

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3000',
    headless: true,
    launchOptions: fallbackExecutable ? { executablePath: fallbackExecutable } : undefined,
  },
  webServer: [
    {
      command: 'npm --workspace=@twiggy/api run start',
      port: 4000,
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: 'npm --workspace=@twiggy/web run start',
      port: 3000,
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
