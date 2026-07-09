import { readFile, writeFile } from "node:fs/promises";
import { spawnAsync } from "./utils.js";
import { convertHarXmlToJson, discoverArrayJPaths } from "./xml.js";

export function isEmptyXml(text) {
  const stripped = text.replace(/<\?xml[^?]*\?>\s*/i, "").trim();
  return /^<(\w+)\s*\/>$/.test(stripped) ||
    /^<(\w+)[^>]*>\s*<\/\1>$/.test(stripped);
}

export function isEmptyJson(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed === null) return true;
    if (Array.isArray(parsed) && parsed.length === 0) return true;
    if (typeof parsed === "object" && Object.keys(parsed).length === 0) return true;
    return false;
  } catch {
    return false;
  }
}

export function determineErrorReason(status, body, responseFormat) {
  if (status < 200 || status >= 300) {
    return "http_error";
  }

  if (!body || !body.trim()) {
    return null;
  }

  if (responseFormat === "json" && isEmptyJson(body)) {
    return "empty_json";
  }

  if (responseFormat === "xml" && isEmptyXml(body)) {
    return "empty_xml";
  }

  return null;
}

export async function detectFailures(harPath, { baseUrl, environment, responseFormat, forceArrayJPaths, logFile, discoveredJPaths }) {
  const har = JSON.parse(await readFile(harPath, "utf-8"));
  const failures = [];

  har.log.entries.forEach(({ request, response }) => {
    const body = response.content?.text || "";
    const status = response.status;
    const reason = determineErrorReason(status, body, responseFormat);

    if (reason) {
      const parsedUrl = new URL(request.url);
      failures.push({
        method: request.method,
        url: request.url,
        path: parsedUrl.pathname,
        query: parsedUrl.search,
        status,
        reason,
        body: body.slice(0, 2000),
      });
    }
  });

  const log = {
    runAt: new Date().toISOString(),
    environment,
    baseUrl,
    responseFormat,
    failures,
    ...(responseFormat === "xml" && {
      arrayJPaths: {
        hardcoded: [...forceArrayJPaths],
        discovered: discoveredJPaths,
      },
    }),
  };

  await writeFile(logFile, JSON.stringify(log, null, 2));

  return failures;
}

export async function convertFlowsToHar({ flowsFile, harFile, responseFormat, forceArrayJPaths }) {
  console.log("      Converting flows to HAR format...");
  await spawnAsync("mitmdump", [
    "-nr", flowsFile,
    "--set", `hardump=${harFile}`,
  ]);

  if (responseFormat === "xml") {
    console.log("      Discovering array jPaths from XML responses...");
    const discoveredJPaths = discoverArrayJPaths(harFile);

    console.log("      Converting XML responses to JSON...");
    await convertHarXmlToJson(harFile, { forceArrayJPaths, discoveredJPaths });
    return { discoveredJPaths };
  }

  console.log("      Responses are JSON -- skipping XML conversion.");
  return { discoveredJPaths: [] };
}

export async function generateSpec(harFile, baseUrl, outputPath) {
  console.log("      Pass 1: Discovering endpoints...");
  await spawnAsync("mitmproxy2swagger", [
    "-i", harFile,
    "-o", outputPath,
    "-p", baseUrl,
  ]);

  let spec;
  try {
    spec = await readFile(outputPath, "utf-8");
  } catch {
    throw new Error(`Spec file not generated at ${outputPath}`);
  }

  spec = spec.replaceAll("- ignore:", "- ");
  await writeFile(outputPath, spec);

  console.log("      Pass 2: Generating schemas with examples...");
  await spawnAsync("mitmproxy2swagger", [
    "-i", harFile,
    "-o", outputPath,
    "-p", baseUrl,
    "--examples",
  ]);
}
