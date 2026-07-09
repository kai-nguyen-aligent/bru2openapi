import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

import { XMLParser } from 'fast-xml-parser';
import { Expression, ExpressionSet } from 'path-expression-matcher';

interface XmlParseOptions {
    discoveredJPaths?: string[];
    forceArrayJPaths?: string[];
}

export function parseXml(
    text: string,
    { discoveredJPaths = [], forceArrayJPaths = [] }: XmlParseOptions = {},
): unknown {
    const arrayExpressions = new ExpressionSet();
    for (const p of forceArrayJPaths) arrayExpressions.add(new Expression(p));
    for (const p of discoveredJPaths) arrayExpressions.add(new Expression(p));
    arrayExpressions.seal();

    const parser = new XMLParser({
        attributeNamePrefix: '@',
        ignoreAttributes: [/^xmlns/, /^xsi:/],
        ignoreDeclaration: true,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        isArray: (_tagName: string, matcher: any, _isLeafNode: boolean, isAttribute: boolean) => {
            if (isAttribute) return false;
            return arrayExpressions.matchesAny(matcher);
        },
        jPath: false,
        parseTagValue: false,
        trimValues: true,
    });
    return parser.parse(text);
}

export function discoverArrayJPaths(harPath: string): string[] {
    const har = JSON.parse(readFileSync(harPath, 'utf-8'));
    const arrayJPaths = new Set<string>();

    const rawParser = new XMLParser({
        attributeNamePrefix: '@',
        ignoreAttributes: false,
        ignoreDeclaration: true,
        trimValues: true,
    });

    function walk(obj: unknown, currentPath: string | null): void {
        if (Array.isArray(obj)) {
            obj.forEach((item) => walk(item, currentPath));
        } else if (obj && typeof obj === 'object') {
            const record = obj as Record<string, unknown>;
            const typeValue = record['@Type'];
            const isArrayContainer =
                typeof typeValue === 'string' && typeValue.toUpperCase() === 'ARRAY';
            for (const key of Object.keys(record)) {
                if (key.startsWith('@')) continue;
                const childPath = currentPath ? `${currentPath}.${key}` : key;
                if (isArrayContainer && currentPath) {
                    arrayJPaths.add(childPath);
                }

                if (Array.isArray(record[key])) {
                    arrayJPaths.add(childPath);
                }

                walk(record[key], childPath);
            }
        }
    }

    for (const entry of har.log.entries) {
        for (const container of [entry.request?.postData, entry.response?.content]) {
            const text = container?.text;
            const mime = (container?.mimeType || '') as string;
            if (!text || !mime.includes('xml')) continue;
            try {
                const parsed = rawParser.parse(text);
                walk(parsed, null);
            } catch {
                /* skip unparseable XML */
            }
        }
    }

    return [...arrayJPaths].sort();
}

interface HarHeader {
    name: string;
    value: string;
}

interface HarContainer {
    mimeType?: string;
    text?: string;
}

export async function convertXmlPayload(
    container: HarContainer | undefined,
    headers: HarHeader[],
    { discoveredJPaths = [], forceArrayJPaths = [] }: XmlParseOptions = {},
): Promise<unknown> {
    const mime = container?.mimeType || '';
    const text = container?.text;
    if (!text || !mime.includes('xml') || !container) return null;

    const json = parseXml(text, { discoveredJPaths, forceArrayJPaths });
    container.text = JSON.stringify(json);
    container.mimeType = 'application/json';
    for (const h of headers) {
        if (h.name.toLowerCase() === 'content-type') {
            h.value = 'application/json';
        }
    }

    return json;
}

export async function convertHarXmlToJson(
    harPath: string,
    { discoveredJPaths = [], forceArrayJPaths = [] }: XmlParseOptions = {},
): Promise<void> {
    const har = JSON.parse(await readFile(harPath, 'utf-8'));

    for (const entry of har.log.entries) {
        try {
            await convertXmlPayload(entry.request?.postData, entry.request?.headers, {
                discoveredJPaths,
                forceArrayJPaths,
            });
        } catch {
            /* Leave non-parseable XML as-is */
        }

        try {
            await convertXmlPayload(entry.response?.content, entry.response?.headers, {
                discoveredJPaths,
                forceArrayJPaths,
            });
        } catch {
            /* Leave non-parseable XML as-is */
        }
    }

    await writeFile(harPath, JSON.stringify(har, null, 4));
}
