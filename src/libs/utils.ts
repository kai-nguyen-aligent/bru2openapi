import { type SpawnOptions, spawn } from 'node:child_process';

export function extractBaseUrl(fullUrl: string): string {
    const url = new URL(fullUrl);
    const base = url.origin + url.pathname;
    return base.endsWith('/') ? base.slice(0, -1) : base;
}

export function spawnAsync(
    cmd: string,
    args: string[],
    opts: SpawnOptions = {},
): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) {
                reject(new Error(`${cmd} exited with code ${code}`));
            } else {
                resolve();
            }
        });
    });
}
