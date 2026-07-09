import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function readBrunoEnvVar(collectionDir, envName, varName) {
  const envFile = join(collectionDir, "environments", `${envName}.yml`);
  let content;
  try {
    content = await readFile(envFile, "utf-8");
  } catch {
    throw new Error(
      `Environment file not found: ${envFile}\n` +
        `Set --env to a valid environment name.`
    );
  }

  const vars = new Map();
  for (const [, name, value] of content.matchAll(
    /- name:\s*(.+?)\s*\n\s*value:\s*(.+)/gm
  )) {
    vars.set(name.trim(), value.trim());
  }

  const raw = vars.get(varName);
  if (!raw) {
    throw new Error(`Could not find '${varName}' in ${envFile}`);
  }

  return raw.replace(/\{\{(\w+)\}\}/g, (match, ref) => {
    const resolved = vars.get(ref);
    if (resolved === undefined) {
      throw new Error(`Could not resolve '{{${ref}}}' referenced in '${varName}' from ${envFile}`);
    }
    return resolved;
  });
}

export async function deriveOutputFilePath(collectionDir, outputDir, includeFolders) {
  const content = await readFile(join(collectionDir, "opencollection.yml"), "utf-8");
  const match = content.match(/^\s*name:\s*(.+)/m);
  if (!match) {
    throw new Error("Could not find collection name in opencollection.yml");
  }
  const slug = match[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const folderSuffix = includeFolders.length
    ? `-${includeFolders.map(f => f.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")).join("-")}`
    : "";

  return join(outputDir, `${slug}${folderSuffix}-openapi.yml`);
}

export function deriveLogFilePath(outputDir, includeFolders) {
  const folderSuffix = includeFolders.length
    ? `-${includeFolders.map(f => f.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")).join("-")}`
    : "";
  return join(outputDir, `requests-report${folderSuffix}.json`);
}

export function extractMethod(text) {
  const match = text.match(/^\s+method:\s*(\w+)/m);
  const method = match ? match[1].trim() : undefined;

  if (!method) {
    throw new Error("Unable to extract method");
  }

  return method.toUpperCase();
}

export function extractName(text) {
  const match = text.match(/^info:\s*\n\s+name:\s*(.+)/m);
  return match ? match[1].trim() : null;
}

export async function findRequestFiles(dir) {
  const files = [];

  async function walk(d) {
    const entries = await readdir(d, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(d, entry.name);
      if (
        entry.isDirectory() &&
        !["environments", "node_modules", ".git"].includes(entry.name)
      ) {
        await walk(full);
      } else if (
        entry.isFile() &&
        entry.name.endsWith(".yml") &&
        entry.name !== "folder.yml" &&
        entry.name !== "opencollection.yml"
      ) {
        files.push(full);
      }
    }
  }

  await walk(dir);
  return files.sort();
}

export async function runRequest(filePath, { collectionDir, env, getOnly, includeFolders, excludeFolders, childEnv }) {
  const raw = await readFile(filePath, "utf-8");
  const method = extractMethod(raw);
  const name = extractName(raw) || basename(filePath, ".yml");
  const relPath = relative(collectionDir, filePath);
  const folder = dirname(relPath);

  if (includeFolders.length && !includeFolders.some(f => folder.startsWith(f))) {
    return null;
  }
  if (excludeFolders.length && excludeFolders.some(f => folder.startsWith(f))) {
    return null;
  }

  if (getOnly && method !== "GET") {
    console.log(`  SKIP  [${method}] ${name} (use --no-get-only to run)`);
    return null;
  }

  console.log(`  RUN   [${method}] ${name}`);
  console.log(`        ${relPath}`);

  try {
    const { stdout, stderr } = await execFileAsync(
      "bru",
      ["run", relPath, "--env", env],
      { cwd: collectionDir, timeout: 180_000, env: childEnv }
    );

    const statusMatch = stdout.match(/(\d{3})\s+\w+/);
    const status = statusMatch ? parseInt(statusMatch[1], 10) : null;
    const icon =
      status && status >= 200 && status < 300 ? "OK" : status ? "ERR" : "???";
    console.log(`        ${icon} ${status || "unknown"}`);

    if (stderr) {
      console.log(`        stderr: ${stderr.trim()}`);
    }

    return { name, method, status };
  } catch (err) {
    const msg = err.stderr?.trim() || err.message;
    console.log(`        FAIL ${msg}`);
    return { name, method, error: msg };
  }
}
