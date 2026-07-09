import { readFile, writeFile } from 'node:fs/promises';

import { spawnAsync } from './utils.js';
import { convertHarXmlToJson, discoverArrayJPaths } from './xml.js';

export function isEmptyXml(text: string): boolean {
    const stripped = text.replace(/<\?xml[^?]*\?>\s*/i, '').trim();
    return /^<(\w+)\s*\/>$/.test(stripped) || /^<(\w+)[^>]*>\s*<\/\1>$/.test(stripped);
}

export function isEmptyJson(text: string): boolean {
    try {
        const parsed = JSON.parse(text);
        if (parsed === null) return true;
        if (Array.isArray(parsed) && parsed.length === 0) return true;
        if (typeof parsed === 'object' && Object.keys(parsed).length === 0) return true;
        return false;
    } catch {
        return false;
    }
}

export function determineErrorReason(
    status: number,
    body: string,
    responseFormat: string,
): string | null {
    if (status < 200 || status >= 300) {
        return 'http_error';
    }

    if (!body || !body.trim()) {
        return null;
    }

    if (responseFormat === 'json' && isEmptyJson(body)) {
        return 'empty_json';
    }

    if (responseFormat === 'xml' && isEmptyXml(body)) {
        return 'empty_xml';
    }

    return null;
}

export interface Failure {
    body: string;
    method: string;
    path: string;
    query: string;
    reason: string;
    status: number;
    url: string;
}

interface DetectFailuresOptions {
    baseUrl: string;
    discoveredJPaths: string[];
    environment: string;
    forceArrayJPaths: string[];
    logFile: string;
    responseFormat: string;
}

export async function detectFailures(
    harPath: string,
    {
        baseUrl,
        discoveredJPaths,
        environment,
        forceArrayJPaths,
        logFile,
        responseFormat,
    }: DetectFailuresOptions,
): Promise<Failure[]> {
    const har = JSON.parse(await readFile(harPath, 'utf-8'));
    const failures: Failure[] = [];

    har.log.entries.forEach(
        ({ request, response }: { request: { method: string; url: string }; response: { content?: { text?: string }; status: number } }) => {
            const body = response.content?.text || '';
            const status = response.status;
            const reason = determineErrorReason(status, body, responseFormat);

            if (reason) {
                const parsedUrl = new URL(request.url);
                failures.push({
                    body: body.slice(0, 2000),
                    method: request.method,
                    path: parsedUrl.pathname,
                    query: parsedUrl.search,
                    reason,
                    status,
                    url: request.url,
                });
            }
        },
    );

    const log = {
        baseUrl,
        environment,
        failures,
        responseFormat,
        runAt: new Date().toISOString(),
        ...(responseFormat === 'xml' && {
            arrayJPaths: {
                discovered: discoveredJPaths,
                hardcoded: [...forceArrayJPaths],
            },
        }),
    };

    await writeFile(logFile, JSON.stringify(log, null, 2));

    return failures;
}

interface ConvertFlowsToHarOptions {
    flowsFile: string;
    forceArrayJPaths: string[];
    harFile: string;
    responseFormat: string;
}

export async function convertFlowsToHar({
    flowsFile,
    forceArrayJPaths,
    harFile,
    responseFormat,
}: ConvertFlowsToHarOptions): Promise<{ discoveredJPaths: string[] }> {
    console.log('      Converting flows to HAR format...');
    await spawnAsync('mitmdump', ['-nr', flowsFile, '--set', `hardump=${harFile}`]);

    if (responseFormat === 'xml') {
        console.log('      Discovering array jPaths from XML responses...');
        const discoveredJPaths = discoverArrayJPaths(harFile);

        console.log('      Converting XML responses to JSON...');
        await convertHarXmlToJson(harFile, { discoveredJPaths, forceArrayJPaths });
        return { discoveredJPaths };
    }

    console.log('      Responses are JSON -- skipping XML conversion.');
    return { discoveredJPaths: [] };
}

export async function generateSpec(
    harFile: string,
    baseUrl: string,
    outputPath: string,
): Promise<void> {
    console.log('      Pass 1: Discovering endpoints...');
    await spawnAsync('mitmproxy2swagger', ['-i', harFile, '-o', outputPath, '-p', baseUrl]);

    let spec: string;
    try {
        spec = await readFile(outputPath, 'utf-8');
    } catch {
        throw new Error(`Spec file not generated at ${outputPath}`);
    }

    spec = spec.replaceAll('- ignore:', '- ');
    await writeFile(outputPath, spec);

    console.log('      Pass 2: Generating schemas with examples...');
    await spawnAsync('mitmproxy2swagger', [
        '-i',
        harFile,
        '-o',
        outputPath,
        '-p',
        baseUrl,
        '--examples',
    ]);
}
