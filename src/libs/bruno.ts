import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function readBrunoEnvVar(
    collectionDir: string,
    envName: string,
    varName: string,
): Promise<string> {
    const envFile = join(collectionDir, 'environments', `${envName}.yml`);
    let content: string;
    try {
        content = await readFile(envFile, 'utf-8');
    } catch {
        throw new Error(
            `Environment file not found: ${envFile}\n` +
                `Set --env to a valid environment name.`,
        );
    }

    const vars = new Map<string, string>();
    for (const [, name, value] of content.matchAll(
        /- name:\s*(.+?)\s*\n\s*value:\s*(.+)/gm,
    )) {
        vars.set(name!.trim(), value!.trim());
    }

    const raw = vars.get(varName);
    if (!raw) {
        throw new Error(`Could not find '${varName}' in ${envFile}`);
    }

    return raw.replace(/\{\{(\w+)\}\}/g, (_match, ref: string) => {
        const resolved = vars.get(ref);
        if (resolved === undefined) {
            throw new Error(
                `Could not resolve '{{${ref}}}' referenced in '${varName}' from ${envFile}`,
            );
        }

        return resolved;
    });
}

export async function deriveOutputFilePath(
    collectionDir: string,
    outputDir: string,
    includeFolders: string[],
): Promise<string> {
    const content = await readFile(join(collectionDir, 'opencollection.yml'), 'utf-8');
    const match = content.match(/^\s*name:\s*(.+)/m);
    if (!match) {
        throw new Error('Could not find collection name in opencollection.yml');
    }

    const slug = match[1]!
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
    const folderSuffix = includeFolders.length
        ? `-${includeFolders
              .map((f) =>
                  f
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/(^-|-$)/g, ''),
              )
              .join('-')}`
        : '';

    return join(outputDir, `${slug}${folderSuffix}-openapi.yml`);
}

export function deriveLogFilePath(outputDir: string, includeFolders: string[]): string {
    const folderSuffix = includeFolders.length
        ? `-${includeFolders
              .map((f) =>
                  f
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/(^-|-$)/g, ''),
              )
              .join('-')}`
        : '';
    return join(outputDir, `requests-report${folderSuffix}.json`);
}

export function extractMethod(text: string): string {
    const match = text.match(/^\s+method:\s*(\w+)/m);
    const method = match ? match[1]!.trim() : undefined;

    if (!method) {
        throw new Error('Unable to extract method');
    }

    return method.toUpperCase();
}

export function extractName(text: string): string | null {
    const match = text.match(/^info:\s*\n\s+name:\s*(.+)/m);
    return match ? match[1]!.trim() : null;
}

export async function findRequestFiles(dir: string): Promise<string[]> {
    const files: string[] = [];

    async function walk(d: string): Promise<void> {
        const entries = await readdir(d, { withFileTypes: true });
        for (const entry of entries) {
            const full = join(d, entry.name);
            if (
                entry.isDirectory() &&
                !['environments', 'node_modules', '.git'].includes(entry.name)
            ) {
                await walk(full);
            } else if (
                entry.isFile() &&
                entry.name.endsWith('.yml') &&
                entry.name !== 'folder.yml' &&
                entry.name !== 'opencollection.yml'
            ) {
                files.push(full);
            }
        }
    }

    await walk(dir);
    return files.sort();
}

export interface RequestResult {
    error?: string;
    method: string;
    name: string;
    status?: number | null;
}

interface RunRequestOptions {
    childEnv: NodeJS.ProcessEnv;
    collectionDir: string;
    env: string;
    excludeFolders: string[];
    getOnly: boolean;
    includeFolders: string[];
}

export async function runRequest(
    filePath: string,
    { childEnv, collectionDir, env, excludeFolders, getOnly, includeFolders }: RunRequestOptions,
): Promise<RequestResult | null> {
    const raw = await readFile(filePath, 'utf-8');
    const method = extractMethod(raw);
    const name = extractName(raw) || basename(filePath, '.yml');
    const relPath = relative(collectionDir, filePath);
    const folder = dirname(relPath);

    if (includeFolders.length && !includeFolders.some((f) => folder.startsWith(f))) {
        return null;
    }

    if (excludeFolders.length && excludeFolders.some((f) => folder.startsWith(f))) {
        return null;
    }

    if (getOnly && method !== 'GET') {
        console.log(`  SKIP  [${method}] ${name} (use --no-get-only to run)`);
        return null;
    }

    console.log(`  RUN   [${method}] ${name}`);
    console.log(`        ${relPath}`);

    try {
        const { stderr, stdout } = await execFileAsync('bru', ['run', relPath, '--env', env], {
            cwd: collectionDir,
            env: childEnv,
            timeout: 180_000,
        });

        const statusMatch = stdout.match(/(\d{3})\s+\w+/);
        const status = statusMatch ? parseInt(statusMatch[1]!, 10) : null;
        const icon = status && status >= 200 && status < 300 ? 'OK' : status ? 'ERR' : '???';
        console.log(`        ${icon} ${status || 'unknown'}`);

        if (stderr) {
            console.log(`        stderr: ${stderr.trim()}`);
        }

        return { method, name, status };
    } catch (err: unknown) {
        const error = err as { message: string; stderr?: string };
        const msg = error.stderr?.trim() || error.message;
        console.log(`        FAIL ${msg}`);
        return { error: msg, method, name };
    }
}
