import { Command, Flags, Args } from "@oclif/core";
import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  readBrunoEnvVar,
  deriveOutputFilePath,
  deriveLogFilePath,
  findRequestFiles,
  runRequest,
} from "./libs/bruno.js";
import { loadConfigFile, resolveConfig } from "./libs/config-file.js";
import { isInteractive, promptForConfig } from "./libs/prompt.js";
import {
  convertFlowsToHar,
  detectFailures,
  generateSpec,
} from "./libs/har.js";
import { checkDocker, ensureImage, buildDockerRunArgs, runInDocker } from "./libs/docker.js";
import { startMitmdump } from "./libs/proxy.js";
import { extractBaseUrl } from "./libs/utils.js";

const execFileAsync = promisify(execFile);

const PROXY_PORT = 8080;
const PROXY_URL = `http://127.0.0.1:${PROXY_PORT}`;

export default class Bru2OpenAPI extends Command {
  static description = "Generate OpenAPI specs from Bruno API collections";

  static args = {
    collection: Args.directory({
      description: "Path to Bruno collection directory",
      required: true,
    }),
  };

  static flags = {
    env: Flags.string({
      char: "e",
      description: "Bruno environment name",
    }),
    "base-url-var": Flags.string({
      char: "b",
      description: "Name of the env variable holding the base URL",
    }),
    format: Flags.string({
      description: "Expected API response format",
      options: ["json", "xml"],
    }),
    "get-only": Flags.boolean({
      description: "Only run GET requests",
      allowNo: true,
    }),
    include: Flags.string({
      description: "Comma-separated folders to include, or ALL",
    }),
    exclude: Flags.string({
      description: "Comma-separated folders to exclude",
    }),
    out: Flags.directory({
      description: "Output directory",
    }),
    local: Flags.boolean({
      description: "Run locally instead of Docker",
      default: false,
    }),
    yes: Flags.boolean({
      char: "y",
      description: "Skip confirmation prompts",
      default: false,
    }),
  };

  async run() {
    const { args, flags } = await this.parse(Bru2OpenAPI);
    const collectionDir = args.collection;

    // Load config file from collection directory
    const configFileResult = await loadConfigFile(collectionDir);
    if (configFileResult?.warnings.length) {
      for (const w of configFileResult.warnings) {
        this.warn(w);
      }
    }

    // Resolve config: CLI flags > config file > defaults
    let resolved = resolveConfig(flags, configFileResult);

    // Determine which flags were explicitly provided on the CLI
    const flagsProvided = new Set();
    for (const [key, value] of Object.entries(flags)) {
      if (value !== undefined) flagsProvided.add(key);
    }

    // Prompt for missing values if interactive and not --yes
    if (!resolved.yes && isInteractive()) {
      resolved = await promptForConfig(resolved, flagsProvided);
    }

    // Validate required fields
    if (!resolved.env) {
      this.error("Missing required flag: --env (or set 'env' in .bru2openapi.yml)");
    }
    if (!resolved.baseUrlVar) {
      this.error("Missing required flag: --base-url-var (or set 'baseUrlVar' in .bru2openapi.yml)");
    }

    const {
      includeFolders,
      excludeFolders,
    } = resolved;

    if (includeFolders.length && excludeFolders.length) {
      this.error("--include and --exclude are mutually exclusive. Set only one.");
    }

    if (resolved.local) {
      await this.runLocal(collectionDir, resolved);
    } else {
      await this.runDocker(collectionDir, resolved);
    }
  }

  async runDocker(collectionDir, resolved) {
    await checkDocker();
    const tag = await ensureImage();
    await mkdir(resolved.out, { recursive: true });

    this.log("");
    this.log("=============================================");
    this.log(" bru2openapi (Docker)");
    this.log("=============================================");
    this.log(`Image              : ${tag}`);
    this.log(`Bruno environment  : ${resolved.env}`);
    this.log(`Response format    : ${resolved.format}`);
    this.log(`Get requests only  : ${resolved.getOnly}`);
    this.log(`Include folders    : ${resolved.includeFolders.length ? resolved.includeFolders.join(", ") : "<all>"}`);
    this.log(`Exclude folders    : ${resolved.excludeFolders.length ? resolved.excludeFolders.join(", ") : "<none>"}`);
    this.log(`Output             : ${resolved.out}`);
    this.log("=============================================");
    this.log("");

    const dockerArgs = buildDockerRunArgs(tag, { collectionDir, resolved });
    const exitCode = await runInDocker(tag, dockerArgs);
    if (exitCode !== 0) {
      this.error(`Docker container exited with code ${exitCode}`);
    }
  }

  async runLocal(collectionDir, resolved) {
    await this.checkLocalDeps();

    const {
      env,
      baseUrlVar,
      format: responseFormat,
      getOnly,
      includeFolders,
      excludeFolders,
      out: outputDir,
      forceArrayJPaths,
    } = resolved;

    const flowsFile = join(outputDir, "flows.mitm");
    const harFile = join(outputDir, "flows.har");

    const fullUrl = await readBrunoEnvVar(collectionDir, env, baseUrlVar);
    const baseUrl = extractBaseUrl(fullUrl);

    const outputPath = await deriveOutputFilePath(collectionDir, outputDir, includeFolders);
    const logFile = deriveLogFilePath(outputDir, includeFolders);

    this.log("");
    this.log("=============================================");
    this.log(" bru2openapi");
    this.log("=============================================");
    this.log(`Bruno environment  : ${env}`);
    this.log(`API prefix         : ${baseUrl}`);
    this.log(`Response format    : ${responseFormat}`);
    this.log(`Get requests only  : ${getOnly}`);
    this.log(`Include folders    : ${includeFolders.length ? includeFolders.join(", ") : "<all>"}`);
    this.log(`Exclude folders    : ${excludeFolders.length ? excludeFolders.join(", ") : "<none>"}`);
    this.log(`Output             : ${outputPath}`);
    this.log("=============================================");
    this.log("");

    await mkdir(outputDir, { recursive: true });

    this.log(`[1/5] Starting mitmdump on port ${PROXY_PORT}...`);
    const mitmProcess = await startMitmdump({ flowsFile, proxyPort: PROXY_PORT, proxyUrl: PROXY_URL });
    this.log(`      mitmdump ready (PID ${mitmProcess.pid})`);
    this.log("");

    this.log("[2/5] Running Bruno collection through proxy...");
    this.log("");

    const childEnv = {
      ...process.env,
      HTTP_PROXY: PROXY_URL,
      HTTPS_PROXY: PROXY_URL,
      http_proxy: PROXY_URL,
      https_proxy: PROXY_URL,
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
    };

    const files = await findRequestFiles(collectionDir);
    this.log(`Found ${files.length} request(s)\n`);

    const results = [];
    for (const f of files) {
      const result = await runRequest(f, {
        collectionDir,
        env,
        getOnly,
        includeFolders,
        excludeFolders,
        childEnv,
      });
      if (result) results.push(result);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    this.log("\n--- Summary ---");
    const success = results.filter((r) => r.status >= 200 && r.status < 300);
    const errors = results.filter(
      (r) => r.error || (r.status && r.status >= 400)
    );
    this.log(`Executed: ${results.length}`);
    this.log(`Success:  ${success.length}`);
    this.log(`Errors:   ${errors.length}`);

    if (errors.length) {
      this.log("\nFailed requests:");
      for (const e of errors) {
        this.log(`  - ${e.name}: ${e.error || `HTTP ${e.status}`}`);
      }
    }
    this.log("");

    this.log("[3/5] Stopping mitmdump...");
    mitmProcess.kill();
    await new Promise((resolve) => mitmProcess.on("close", resolve));

    let flowSize;
    try {
      const flowStat = await stat(flowsFile);
      if (flowStat.size === 0) throw new Error("empty");
      flowSize =
        flowStat.size > 1_048_576
          ? `${(flowStat.size / 1_048_576).toFixed(1)}M`
          : `${(flowStat.size / 1024).toFixed(1)}K`;
    } catch {
      this.error("No traffic was captured. Check your environment config.");
    }
    this.log(`      Captured ${flowSize} of traffic`);
    this.log("");

    this.log("[4/5] Converting traffic and checking for failures...");
    this.log("");
    const { discoveredJPaths } = await convertFlowsToHar({
      flowsFile,
      harFile,
      responseFormat,
      forceArrayJPaths,
    });

    const failures = await detectFailures(harFile, {
      baseUrl,
      environment: env,
      responseFormat,
      forceArrayJPaths,
      logFile,
      discoveredJPaths,
    });

    if (failures.length) {
      this.log(`      Found ${failures.length} failed/empty response(s):`);
      for (const f of failures) {
        this.log(`        - [${f.method}] ${f.status} ${f.reason}: ${f.url}`);
      }
      this.log(`      Details written to: ${logFile}`);
    } else {
      this.log("      No failures detected.");
    }

    if (discoveredJPaths.length) {
      this.log(`      Discovered ${discoveredJPaths.length} array jPath(s) from XML responses:`);
      this.log(`        ${discoveredJPaths.join(", ")}`);
    }

    this.log("");

    this.log("[5/5] Generating OpenAPI spec...");
    this.log("");
    await generateSpec(harFile, baseUrl, outputPath);

    this.log("");
    this.log("=============================================");
    this.log(" Done!");
    this.log("=============================================");
    this.log("");
    this.log(`OpenAPI spec written to: ${outputPath}`);
    this.log(`Captured flows saved to: ${flowsFile}`);
    this.log(`Failure log written to: ${logFile}`);
    this.log("");
    this.log("Next steps:");
    this.log("  1. Review the generated spec.");
    this.log("  2. Add descriptions, tags, and security schemes");
    this.log(`  3. Validate: npx @redocly/cli lint ${outputPath}`);
    this.log("");
  }

  async checkLocalDeps() {
    const deps = [
      { cmd: "mitmdump", args: ["--version"], install: "pip install mitmproxy" },
      { cmd: "mitmproxy2swagger", args: ["--help"], install: "pip install mitmproxy2swagger" },
      { cmd: "bru", args: ["--version"], install: "npm i -g @usebruno/cli" },
    ];

    for (const { cmd, args, install } of deps) {
      try {
        await execFileAsync(cmd, args);
      } catch {
        this.error(
          `'${cmd}' not found. Install with: ${install}`
        );
      }
    }
  }
}
