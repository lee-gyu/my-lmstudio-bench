import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { LMStudioClient, type LLM } from "@lmstudio/sdk";

// check with `lms link status`
const targetDevice = process.env["LMLINK_DEVICE"];
const modelKey = process.env["LMSTUDIO_MODEL"];
const prompt = process.env["BENCH_PROMPT"] ?? "Explain what a benchmark is in one sentence.";

async function resolveBaseUrl(): Promise<string | undefined> {
  const fromEnv = process.env["LMSTUDIO_BASE_URL"];
  if (fromEnv) return fromEnv;
  try {
    const file = join(homedir(), ".lmstudio/apps/bionic/.internal/http-server.json");
    const { host, port } = JSON.parse(await readFile(file, "utf8")) as {
      host: string;
      port: number;
    };
    return `ws://${host}:${port}`;
  } catch {
    return undefined; // SDK 기본 탐색으로 폴백
  }
}

const baseUrl = await resolveBaseUrl();
await using client = new LMStudioClient(baseUrl ? { baseUrl } : {});

const isTarget = (id: string | null): id is string =>
  id !== null && (!targetDevice || id === targetDevice);

const remoteLoaded: Array<{ model: LLM; deviceIdentifier: string }> = [];

for (const model of await client.llm.listLoaded()) {
  const { deviceIdentifier } = await model.getModelInfo();
  if (isTarget(deviceIdentifier)) remoteLoaded.push({ model, deviceIdentifier });
}
const remoteDownloaded = (await client.system.listDownloadedModels("llm")).flatMap((m) =>
  isTarget(m.deviceIdentifier)
    ? [{ modelKey: m.modelKey, deviceIdentifier: m.deviceIdentifier }]
    : [],
);
console.log(
  "Loaded on remote:",
  remoteLoaded.map((x) => x.model.identifier),
);
console.log(
  "Downloaded on remote:",
  remoteDownloaded.map((x) => x.modelKey),
);

let model: LLM;
let deviceIdentifier: string;
const loadedHit = remoteLoaded.find((x) => !modelKey || x.model.modelKey === modelKey);
if (loadedHit) {
  ({ model, deviceIdentifier } = loadedHit);
} else {
  const entry = remoteDownloaded.find((x) => !modelKey || x.modelKey === modelKey);
  if (!entry) {
    throw new Error(
      `No remote model${modelKey ? ` "${modelKey}"` : ""} found via LM Link` +
        (targetDevice ? ` on device ${targetDevice}` : "") +
        ". Check `lms link status`.",
    );
  }
  deviceIdentifier = entry.deviceIdentifier;
  console.log(`Loading ${entry.modelKey} on ${deviceIdentifier}...`);
  // deviceIdentifier를 지정하면 로컬로 폴백하지 않고 해당 원격 기기에서만 로드합니다.
  model = await client.llm.model(entry.modelKey, { deviceIdentifier });
}

const result = await model.respond([{ role: "user", content: prompt }]);
console.log(result.nonReasoningContent.trim());
const { stats } = result;
console.log({
  model: model.identifier,
  device: deviceIdentifier,
  timeToFirstTokenSec: stats.timeToFirstTokenSec,
  tokensPerSecond: stats.tokensPerSecond,
  promptTokens: stats.promptTokensCount,
  predictedTokens: stats.predictedTokensCount,
  totalTimeSec: stats.totalTimeSec,
});
