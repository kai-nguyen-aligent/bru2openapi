import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import yaml from 'js-yaml';

const KNOWN_KEYS = new Set([
    'env',
    'baseUrlVar',
    'format',
    'getOnly',
    'include',
    'exclude',
    'out',
    'forceArrayJPaths',
]);

const VALID_FORMATS = new Set(['json', 'xml']);

interface ConfigFile {
    baseUrlVar?: string;
    env?: string;
    exclude?: string[];
    forceArrayJPaths?: string[];
    format?: string;
    getOnly?: boolean;
    include?: string | string[];
    out?: string;
}

export interface ConfigFileResult {
    config: ConfigFile;
    warnings: string[];
}

export interface ResolvedConfig {
    baseUrlVar: string | undefined;
    env: string | undefined;
    excludeFolders: string[];
    forceArrayJPaths: string[];
    format: string;
    getOnly: boolean;
    includeFolders: string[];
    local: boolean;
    out: string;
    yes: boolean;
}

interface CliFlags {
    'base-url-var'?: string | undefined;
    env?: string | undefined;
    exclude?: string | undefined;
    format?: string | undefined;
    'get-only'?: boolean | undefined;
    include?: string | undefined;
    local?: boolean | undefined;
    out?: string | undefined;
    yes?: boolean | undefined;
}

export async function loadConfigFile(collectionDir: string): Promise<ConfigFileResult | null> {
    const configPath = join(collectionDir, '.bru2openapi.yml');
    let content: string;
    try {
        content = await readFile(configPath, 'utf-8');
    } catch {
        return null;
    }

    const config = yaml.load(content) as ConfigFile | null;
    if (!config || typeof config !== 'object') {
        return null;
    }

    const warnings: string[] = [];
    for (const key of Object.keys(config)) {
        if (!KNOWN_KEYS.has(key)) {
            warnings.push(`Unknown key '${key}' in .bru2openapi.yml`);
        }
    }

    validate(config);

    return { config, warnings };
}

function validate(config: ConfigFile): void {
    if (config.format !== undefined && !VALID_FORMATS.has(config.format)) {
        throw new Error(
            `.bru2openapi.yml: 'format' must be "json" or "xml", got "${config.format}"`,
        );
    }

    if (config.getOnly !== undefined && typeof config.getOnly !== 'boolean') {
        throw new Error(
            `.bru2openapi.yml: 'getOnly' must be a boolean, got "${config.getOnly}"`,
        );
    }

    if (config.forceArrayJPaths !== undefined) {
        if (!Array.isArray(config.forceArrayJPaths)) {
            throw new Error(`.bru2openapi.yml: 'forceArrayJPaths' must be an array`);
        }

        for (const p of config.forceArrayJPaths) {
            if (typeof p !== 'string') {
                throw new Error(
                    `.bru2openapi.yml: each entry in 'forceArrayJPaths' must be a string`,
                );
            }
        }
    }

    if (config.include !== undefined) {
        if (typeof config.include === 'string') {
            if (config.include.toUpperCase() !== 'ALL') {
                throw new Error(
                    `.bru2openapi.yml: 'include' as a string must be "ALL", got "${config.include}"`,
                );
            }
        } else if (!Array.isArray(config.include)) {
            throw new Error(
                `.bru2openapi.yml: 'include' must be "ALL" or an array of folder names`,
            );
        }
    }

    if (config.exclude !== undefined && !Array.isArray(config.exclude)) {
        throw new Error(`.bru2openapi.yml: 'exclude' must be an array of folder names`);
    }
}

export function resolveConfig(
    flags: CliFlags,
    configFileResult: ConfigFileResult | null,
): ResolvedConfig {
    const config = configFileResult?.config || {};

    const env = flags.env ?? config.env ?? undefined;
    const baseUrlVar = flags['base-url-var'] ?? config.baseUrlVar ?? undefined;
    const format = flags.format ?? config.format ?? 'json';
    const out = flags.out ?? config.out ?? '.';

    let getOnly: boolean;
    if (flags['get-only'] !== undefined) {
        getOnly = flags['get-only'];
    } else if (config.getOnly !== undefined) {
        getOnly = config.getOnly;
    } else {
        getOnly = true;
    }

    const includeRaw = flags.include ?? undefined;
    let includeFolders: string[];
    if (includeRaw !== undefined) {
        includeFolders = parseIncludeValue(includeRaw);
    } else if (config.include !== undefined) {
        includeFolders = parseIncludeValue(config.include);
    } else {
        includeFolders = [];
    }

    let excludeFolders: string[];
    if (flags.exclude !== undefined) {
        excludeFolders = flags.exclude
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    } else if (config.exclude !== undefined) {
        excludeFolders = config.exclude;
    } else {
        excludeFolders = [];
    }

    const forceArrayJPaths = config.forceArrayJPaths || [];

    const local = flags.local ?? false;
    const yes = flags.yes ?? false;

    return {
        baseUrlVar,
        env,
        excludeFolders,
        forceArrayJPaths,
        format,
        getOnly,
        includeFolders,
        local,
        out,
        yes,
    };
}

function parseIncludeValue(value: string | string[]): string[] {
    if (typeof value === 'string') {
        const parts = value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const hasAll = parts.some((p) => p.toUpperCase() === 'ALL');
        if (hasAll && parts.length > 1) {
            throw new Error(
                "'ALL' cannot be combined with specific folder names in --include",
            );
        }

        if (hasAll) return [];
        return parts;
    }

    if (Array.isArray(value)) {
        return value;
    }

    return [];
}
