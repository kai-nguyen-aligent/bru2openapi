import { XMLParser } from "fast-xml-parser";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { Expression, ExpressionSet } from "path-expression-matcher";

export function parseXml(text, { forceArrayJPaths = [], discoveredJPaths = [] } = {}) {
  const arrayExpressions = new ExpressionSet();
  for (const p of forceArrayJPaths) arrayExpressions.add(new Expression(p));
  for (const p of discoveredJPaths) arrayExpressions.add(new Expression(p));
  arrayExpressions.seal();

  const parser = new XMLParser({
    attributeNamePrefix: "@",
    ignoreAttributes: [/^xmlns/, /^xsi:/],
    ignoreDeclaration: true,
    parseTagValue: false,
    trimValues: true,
    jPath: false,
    isArray: (tagName, matcher, isLeafNode, isAttribute) => {
      if (isAttribute) return false;
      return arrayExpressions.matchesAny(matcher);
    },
  });
  return parser.parse(text);
}

export function discoverArrayJPaths(harPath) {
  const har = JSON.parse(readFileSync(harPath, "utf-8"));
  const arrayJPaths = new Set();

  const rawParser = new XMLParser({
    attributeNamePrefix: "@",
    ignoreAttributes: false,
    ignoreDeclaration: true,
    trimValues: true,
  });

  function walk(obj, currentPath) {
    if (Array.isArray(obj)) {
      obj.forEach(item => walk(item, currentPath));
    } else if (obj && typeof obj === "object") {
      const isArrayContainer = obj["@Type"]?.toUpperCase() === "ARRAY";
      for (const key of Object.keys(obj)) {
        if (key.startsWith("@")) continue;
        const childPath = currentPath ? `${currentPath}.${key}` : key;
        if (isArrayContainer && currentPath) {
          arrayJPaths.add(childPath);
        }
        if (Array.isArray(obj[key])) {
          arrayJPaths.add(childPath);
        }
        walk(obj[key], childPath);
      }
    }
  }

  for (const entry of har.log.entries) {
    for (const container of [entry.request?.postData, entry.response?.content]) {
      const text = container?.text;
      const mime = container?.mimeType || "";
      if (!text || !mime.includes("xml")) continue;
      try {
        const parsed = rawParser.parse(text);
        walk(parsed, null);
      } catch { /* skip unparseable XML */ }
    }
  }

  return [...arrayJPaths].sort();
}

export async function convertXmlPayload(container, headers, { forceArrayJPaths = [], discoveredJPaths = [] } = {}) {
  const mime = container?.mimeType || "";
  const text = container?.text;
  if (!text || !mime.includes("xml")) return null;

  const json = parseXml(text, { forceArrayJPaths, discoveredJPaths });
  container.text = JSON.stringify(json);
  container.mimeType = "application/json";
  for (const h of headers) {
    if (h.name.toLowerCase() === "content-type") {
      h.value = "application/json";
    }
  }
  return json;
}

export async function convertHarXmlToJson(harPath, { forceArrayJPaths = [], discoveredJPaths = [] } = {}) {
  const har = JSON.parse(await readFile(harPath, "utf-8"));

  for (const entry of har.log.entries) {
    try {
      await convertXmlPayload(entry.request?.postData, entry.request?.headers, { forceArrayJPaths, discoveredJPaths });
    } catch { /* Leave non-parseable XML as-is */ }

    try {
      await convertXmlPayload(entry.response?.content, entry.response?.headers, { forceArrayJPaths, discoveredJPaths });
    } catch { /* Leave non-parseable XML as-is */ }
  }

  await writeFile(harPath, JSON.stringify(har, null, 4));
}
