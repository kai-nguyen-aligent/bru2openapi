import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

interface StartMitmdumpOptions {
    flowsFile: string;
    proxyPort: number;
    proxyUrl: string;
}

export async function startMitmdump({
    flowsFile,
    proxyUrl,
}: StartMitmdumpOptions): Promise<ChildProcess> {
    const child = spawn('mitmdump', ['--quiet', '--save-stream-file', flowsFile], {
        stdio: 'ignore',
    });

    for (let i = 0; i < 20; i++) {
        try {
            await execFileAsync('curl', ['-s', '--proxy', proxyUrl, 'http://mitm.it/']);
            break;
        } catch {
            await new Promise((r) => setTimeout(r, 500));
        }
    }

    return child;
}
