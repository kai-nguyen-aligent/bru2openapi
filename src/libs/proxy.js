import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function startMitmdump({ flowsFile, proxyPort, proxyUrl }) {
  const child = spawn("mitmdump", ["--quiet", "--save-stream-file", flowsFile], {
    stdio: "ignore",
  });

  for (let i = 0; i < 20; i++) {
    try {
      await execFileAsync("curl", [
        "-s",
        "--proxy",
        proxyUrl,
        "http://mitm.it/",
      ]);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  return child;
}
