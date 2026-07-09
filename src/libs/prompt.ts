import { createInterface, type Interface } from 'node:readline/promises';

import type { ResolvedConfig } from './config-file.js';

export function isInteractive(): boolean {
    return process.stdin.isTTY === true;
}

export async function promptForConfig(
    resolved: ResolvedConfig,
    flagsProvided: Set<string>,
): Promise<ResolvedConfig> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });

    try {
        const result = { ...resolved };

        if (!flagsProvided.has('env')) {
            result.env = await askString(rl, 'Bruno environment', resolved.env);
        }

        if (!flagsProvided.has('base-url-var')) {
            result.baseUrlVar = await askString(rl, 'Base URL variable', resolved.baseUrlVar);
        }

        if (!flagsProvided.has('format')) {
            result.format = await askChoice(
                rl,
                'Response format',
                ['json', 'xml'],
                resolved.format,
            );
        }

        if (!flagsProvided.has('get-only')) {
            result.getOnly = await askBoolean(rl, 'GET requests only', resolved.getOnly);
        }

        if (!flagsProvided.has('include')) {
            const includeDisplay = resolved.includeFolders.length
                ? resolved.includeFolders.join(',')
                : 'ALL';
            const answer = await askString(
                rl,
                'Include folders (comma-separated or ALL)',
                includeDisplay,
            );
            if (answer.toUpperCase() === 'ALL') {
                result.includeFolders = [];
            } else {
                result.includeFolders = answer
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
            }
        }

        if (!flagsProvided.has('exclude')) {
            const excludeDisplay = resolved.excludeFolders.length
                ? resolved.excludeFolders.join(',')
                : '';
            const answer = await askString(
                rl,
                'Exclude folders (comma-separated, empty for none)',
                excludeDisplay,
            );
            result.excludeFolders = answer
                ? answer
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                : [];
        }

        if (!flagsProvided.has('out')) {
            result.out = await askString(rl, 'Output directory', resolved.out);
        }

        if (!flagsProvided.has('local')) {
            result.local = await askBoolean(rl, 'Run locally (no Docker)', resolved.local);
        }

        return result;
    } finally {
        rl.close();
    }
}

async function askString(
    rl: Interface,
    label: string,
    defaultValue: string | undefined,
): Promise<string> {
    const suffix = defaultValue ? ` (${defaultValue})` : '';
    const answer = await rl.question(`? ${label}${suffix}: `);
    return answer.trim() || defaultValue || '';
}

async function askBoolean(rl: Interface, label: string, defaultValue: boolean): Promise<boolean> {
    const suffix = defaultValue ? ' (Y/n)' : ' (y/N)';
    const answer = await rl.question(`? ${label}${suffix}: `);
    if (!answer.trim()) return defaultValue;
    return answer.trim().toLowerCase().startsWith('y');
}

async function askChoice(
    rl: Interface,
    label: string,
    options: string[],
    defaultValue: string,
): Promise<string> {
    const suffix = defaultValue ? ` (${defaultValue})` : ` [${options.join('/')}]`;
    const answer = await rl.question(`? ${label}${suffix}: `);
    const value = answer.trim() || defaultValue;
    if (!options.includes(value)) {
        throw new Error(`Invalid choice: "${value}". Must be one of: ${options.join(', ')}`);
    }

    return value;
}
