#!/usr/bin/env node

import { execFile } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import {
    deriveLogFilePath,
    deriveOutputFilePath,
    findRequestFiles,
    readBrunoEnvVar,
    runRequest,
} from '../libs/bruno.js';
import { convertFlowsToHar, detectFailures, generateSpec } from '../libs/har.js';
import { startMitmdump } from '../libs/proxy.js';
import { extractBaseUrl } from '../libs/utils.js';

const execFileAsync = promisify(execFile);

const PROXY_PORT = 8080;
const PROXY_URL = `http://127.0.0.1:${PROXY_PORT}`;

async function main(): Promise<void> {
    const collectionDir = process.env.BRUNO_COLLECTION_DIR || '/collection';
    const env = process.env.BRUNO_ENV;
    const baseUrlVar = process.env.BRUNO_BASE_URL_VAR;
    const responseFormat = (process.env.RESPONSE_FORMAT || 'json').toLowerCase();
    const getOnly = process.env.GET_REQUESTS_ONLY !== 'false';
    const outputDir = process.env.OUTPUT_DIR || '/.out-data';

    const includeFolders = process.env.INCLUDE_FOLDERS
        ? process.env.INCLUDE_FOLDERS.split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : [];
    const excludeFolders = process.env.EXCLUDE_FOLDERS
        ? process.env.EXCLUDE_FOLDERS.split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : [];
    const forceArrayJPaths = process.env.FORCE_ARRAY_JPATHS
        ? process.env.FORCE_ARRAY_JPATHS.split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : [];

    if (!env) throw new Error('BRUNO_ENV is required');
    if (!baseUrlVar) throw new Error('BRUNO_BASE_URL_VAR is required');

    const flowsFile = join(outputDir, 'flows.mitm');
    const harFile = join(outputDir, 'flows.har');

    const fullUrl = await readBrunoEnvVar(collectionDir, env, baseUrlVar);
    const baseUrl = extractBaseUrl(fullUrl);

    const outputPath = await deriveOutputFilePath(collectionDir, outputDir, includeFolders);
    const logFile = deriveLogFilePath(outputDir, includeFolders);

    console.log('');
    console.log('=============================================');
    console.log(' bru2openapi (Docker)');
    console.log('=============================================');
    console.log(`Bruno environment  : ${env}`);
    console.log(`API prefix         : ${baseUrl}`);
    console.log(`Response format    : ${responseFormat}`);
    console.log(`Get requests only  : ${getOnly}`);
    console.log(
        `Include folders    : ${includeFolders.length ? includeFolders.join(', ') : '<all>'}`,
    );
    console.log(
        `Exclude folders    : ${excludeFolders.length ? excludeFolders.join(', ') : '<none>'}`,
    );
    console.log(`Output             : ${outputPath}`);
    console.log('=============================================');
    console.log('');

    await mkdir(outputDir, { recursive: true });

    console.log(`[1/5] Starting mitmdump on port ${PROXY_PORT}...`);
    const mitmProcess = await startMitmdump({
        flowsFile,
        proxyPort: PROXY_PORT,
        proxyUrl: PROXY_URL,
    });
    console.log(`      mitmdump ready (PID ${mitmProcess.pid})`);
    console.log('');

    console.log('[2/5] Running Bruno collection through proxy...');
    console.log('');

    const childEnv = {
        ...process.env,
        HTTP_PROXY: PROXY_URL,
        HTTPS_PROXY: PROXY_URL,
        NODE_TLS_REJECT_UNAUTHORIZED: '0',
        http_proxy: PROXY_URL,
        https_proxy: PROXY_URL,
    };

    try {
        const { stdout } = await execFileAsync('bru', ['--version']);
        console.log(`bru CLI version: ${stdout.trim()}`);
    } catch {
        throw new Error('`bru` CLI not found.');
    }

    const files = await findRequestFiles(collectionDir);
    console.log(`Found ${files.length} request(s)\n`);

    const results = [];
    for (const f of files) {
        const result = await runRequest(f, {
            childEnv,
            collectionDir,
            env,
            excludeFolders,
            getOnly,
            includeFolders,
        });
        if (result) results.push(result);
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    console.log('\n--- Summary ---');
    const success = results.filter((r) => r.status && r.status >= 200 && r.status < 300);
    const errors = results.filter((r) => r.error || (r.status && r.status >= 400));
    console.log(`Executed: ${results.length}`);
    console.log(`Success:  ${success.length}`);
    console.log(`Errors:   ${errors.length}`);

    if (errors.length) {
        console.log('\nFailed requests:');
        for (const e of errors) {
            console.log(`  - ${e.name}: ${e.error || `HTTP ${e.status}`}`);
        }
    }

    console.log('');

    console.log('[3/5] Stopping mitmdump...');
    mitmProcess.kill();
    await new Promise<void>((resolve) => mitmProcess.on('close', resolve));

    let flowSize: string;
    try {
        const flowStat = await stat(flowsFile);
        if (flowStat.size === 0) throw new Error('empty');
        flowSize =
            flowStat.size > 1_048_576
                ? `${(flowStat.size / 1_048_576).toFixed(1)}M`
                : `${(flowStat.size / 1024).toFixed(1)}K`;
    } catch {
        throw new Error('No traffic was captured. Check your environment config.');
    }

    console.log(`      Captured ${flowSize} of traffic`);
    console.log('');

    console.log('[4/5] Converting traffic and checking for failures...');
    console.log('');
    const { discoveredJPaths } = await convertFlowsToHar({
        flowsFile,
        forceArrayJPaths,
        harFile,
        responseFormat,
    });

    const failures = await detectFailures(harFile, {
        baseUrl,
        discoveredJPaths,
        environment: env,
        forceArrayJPaths,
        logFile,
        responseFormat,
    });

    if (failures.length) {
        console.log(`      Found ${failures.length} failed/empty response(s):`);
        for (const f of failures) {
            console.log(`        - [${f.method}] ${f.status} ${f.reason}: ${f.url}`);
        }

        console.log(`      Details written to: ${logFile}`);
    } else {
        console.log('      No failures detected.');
    }

    if (discoveredJPaths.length) {
        console.log(
            `      Discovered ${discoveredJPaths.length} array jPath(s) from XML responses:`,
        );
        console.log(`        ${discoveredJPaths.join(', ')}`);
    }

    console.log('');

    console.log('[5/5] Generating OpenAPI spec...');
    console.log('');
    await generateSpec(harFile, baseUrl, outputPath);

    console.log('');
    console.log('=============================================');
    console.log(' Done!');
    console.log('=============================================');
    console.log('');
    console.log(`OpenAPI spec written to: ${outputPath}`);
    console.log(`Captured flows saved to: ${flowsFile}`);
    console.log(`Failure log written to: ${logFile}`);
    console.log('');
}

main().catch((err: Error) => {
    console.error(err.message || err);
    process.exit(1);
});
