import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { ResolvedConfig } from './config-file.js';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, '..', '..');

async function getVersion(): Promise<string> {
    const pkg = JSON.parse(await readFile(join(PACKAGE_ROOT, 'package.json'), 'utf-8'));
    return pkg.version;
}

function imageTag(version: string): string {
    return `bru2openapi:${version}`;
}

export async function checkDocker(): Promise<void> {
    try {
        await execFileAsync('docker', ['info'], { stdio: 'ignore' } as Parameters<typeof execFileAsync>[2]);
    } catch {
        throw new Error(
            "'docker' not found or not running. Install Docker from https://docs.docker.com/get-docker/",
        );
    }
}

export async function ensureImage(): Promise<string> {
    const version = await getVersion();
    const tag = imageTag(version);

    try {
        const { stdout } = await execFileAsync('docker', ['images', '-q', tag]);
        if (stdout.trim()) {
            return tag;
        }
    } catch {
        // Fall through to build
    }

    console.log(`Building Docker image ${tag}...`);
    const dockerfilePath = join(PACKAGE_ROOT, 'dist', 'docker', 'Dockerfile');

    await new Promise<void>((promiseResolve, reject) => {
        const child = spawn('docker', ['build', '-t', tag, '-f', dockerfilePath, PACKAGE_ROOT], {
            stdio: 'inherit',
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) reject(new Error(`Docker build failed with code ${code}`));
            else promiseResolve();
        });
    });

    console.log(`Image ${tag} built successfully.`);
    return tag;
}

interface BuildDockerRunArgsOptions {
    collectionDir: string;
    resolved: ResolvedConfig;
}

export function buildDockerRunArgs(
    tag: string,
    { collectionDir, resolved }: BuildDockerRunArgsOptions,
): string[] {
    const absCollection = resolve(collectionDir);
    const absOutput = resolve(resolved.out);

    const envVars: [string, string][] = [
        ['BRUNO_COLLECTION_DIR', '/collection'],
        ['BRUNO_ENV', resolved.env!],
        ['BRUNO_BASE_URL_VAR', resolved.baseUrlVar!],
        ['RESPONSE_FORMAT', resolved.format],
        ['GET_REQUESTS_ONLY', String(resolved.getOnly)],
        ['OUTPUT_DIR', '/.out-data'],
    ];

    if (resolved.includeFolders.length) {
        envVars.push(['INCLUDE_FOLDERS', resolved.includeFolders.join(',')]);
    }

    if (resolved.excludeFolders.length) {
        envVars.push(['EXCLUDE_FOLDERS', resolved.excludeFolders.join(',')]);
    }

    if (resolved.forceArrayJPaths.length) {
        envVars.push(['FORCE_ARRAY_JPATHS', resolved.forceArrayJPaths.join(',')]);
    }

    const args = ['run', '--rm'];

    for (const [key, value] of envVars) {
        args.push('-e', `${key}=${value}`);
    }

    args.push('-v', `${absCollection}:/collection:ro`, '-v', `${absOutput}:/.out-data`, tag);

    return args;
}

export async function runInDocker(_tag: string, dockerArgs: string[]): Promise<number | null> {
    return new Promise((promiseResolve, reject) => {
        const child = spawn('docker', dockerArgs, { stdio: 'inherit' });
        child.on('error', reject);
        child.on('close', (code) => {
            promiseResolve(code);
        });
    });
}
