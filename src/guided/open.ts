import { spawn } from 'node:child_process';

/** The command that opens a file with the default app: `open` on macOS, Explorer on Windows, `xdg-open` elsewhere. */
export function openCommand(path: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [path]];
  if (platform === 'win32') return ['explorer.exe', [path]];
  return ['xdg-open', [path]];
}

/** Open a file with the default app, without waiting for it. Rejects when the opener can't be started. */
export function openFile(path: string): Promise<void> {
  const [command, args] = openCommand(path);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
