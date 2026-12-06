// Model layer. Three adapters cover every provider we support:
//   - Anthropic, through the official SDK
//   - Ollama, through its native API (context size and thinking control)
//   - anything OpenAI-compatible (OpenAI, Gemini, OpenRouter, LM Studio, vLLM)
// Keys come from environment variables and never leave this machine except to the chosen provider.

import Anthropic from "@anthropic-ai/sdk";
import { Agent, fetch as undiciFetch } from "undici";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { ModelConfig } from "./project.ts";

// Local models can take many minutes before the first token (long prompts, a queued request, CPU offload).
// Node's built-in fetch gives up after 5 minutes without response headers, so model calls use an agent
// whose wait-for-first-byte limit follows model.timeoutSeconds. Once a streamed reply has started,
// 5 minutes of silence means the server is stuck, so that fails fast instead of waiting the full timeout.
const STALL_MS = 5 * 60_000;
const agents = new Map<number, Agent>();
const agentFor = (timeoutMs: number) => {
  let a = agents.get(timeoutMs);
  if (!a) agents.set(timeoutMs, (a = new Agent({ headersTimeout: timeoutMs, bodyTimeout: Math.min(timeoutMs, STALL_MS), connectTimeout: 30_000 })));
  return a;
};

export interface ChatRequest {
  system: string;
  user: string;
  /** JSON schema the reply must follow (already normalised by `jsonSchemaFor`). */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
}

export interface ChatModel {
  provider: string;
  model: string;
  remote: boolean;
  /** Whether the writer should send whole sections or one paragraph at a time. */
  draftUnit?: "section" | "paragraph";
  complete(req: ChatRequest): Promise<string>;
}

export type CallHook = (info: { provider: string; model: string; remote: boolean; inputChars: number; outputChars: number }) => void;

/** Every provider the tool knows. Anything else that speaks the OpenAI API works as "openai-compatible". */
export type ProviderGroup = "subscription" | "local" | "cloud" | "gateway" | "custom";

export interface ProviderInfo {
  label: string;
  group: ProviderGroup;
  baseUrl?: string;
  keyEnv?: string;
  keyHeader?: string;
  local?: boolean;
  example: string;
  /** Subscription providers run the vendor's own command-line tool, signed in with the user's account. */
  command?: string;
  modelFlag?: string;
  parse?: "text" | "json-result";
  install?: string;
  /** Where to get a key or set it up. */
  help?: string;
}

export const PROVIDER_GROUPS: Record<ProviderGroup, string> = {
  subscription: "Use a subscription you already have",
  local: "Run on this computer (free, private)",
  cloud: "Cloud AI with an API key",
  gateway: "One key, many models",
  custom: "Anything else",
};

export const PROVIDERS: Record<string, ProviderInfo> = {
  // Subscriptions, through the vendors' official command-line tools on this computer.
  "claude-code": {
    label: "Claude Pro/Max (via Claude Code)",
    group: "subscription",
    command: "claude -p --output-format json",
    modelFlag: "--model",
    parse: "json-result",
    example: "default",
    install: "npm install -g @anthropic-ai/claude-code, then run: claude (and sign in)",
  },
  codex: {
    label: "ChatGPT Plus/Pro (via Codex CLI)",
    group: "subscription",
    command: "codex exec --skip-git-repo-check -",
    modelFlag: "-m",
    example: "default",
    install: "npm install -g @openai/codex, then run: codex (and sign in with ChatGPT)",
  },
  "gemini-cli": {
    label: "Google account (via Gemini CLI)",
    group: "subscription",
    command: 'gemini -p "Follow the instructions you receive on standard input."',
    modelFlag: "-m",
    example: "default",
    install: "npm install -g @google/gemini-cli, then run: gemini (and sign in with Google)",
  },
  "github-models": {
    label: "GitHub account (GitHub Models)",
    group: "subscription",
    baseUrl: "https://models.github.ai/inference",
    keyEnv: "GITHUB_TOKEN",
    example: "openai/gpt-4.1",
    help: "Free with rate limits; higher limits with Copilot. Use a GitHub token with the models:read permission.",
  },

  // On this computer.
  ollama: { label: "Ollama", group: "local", baseUrl: "http://localhost:11434", local: true, example: "gemma4:12b" },
  lmstudio: { label: "LM Studio", group: "local", baseUrl: "http://localhost:1234/v1", local: true, example: "local-model" },
  jan: { label: "Jan", group: "local", baseUrl: "http://localhost:1337/v1", local: true, example: "local-model" },
  llamacpp: { label: "llama.cpp server", group: "local", baseUrl: "http://localhost:8080/v1", local: true, example: "local-model" },
  vllm: { label: "vLLM", group: "local", baseUrl: "http://localhost:8000/v1", local: true, example: "your-model" },

  // Cloud AI with an API key.
  anthropic: { label: "Anthropic (Claude)", group: "cloud", keyEnv: "ANTHROPIC_API_KEY", example: "claude-opus-5-5", help: "console.anthropic.com" },
  openai: { label: "OpenAI", group: "cloud", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY", example: "gpt-5", help: "platform.openai.com" },
  gemini: { label: "Google Gemini", group: "cloud", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY", example: "gemini-2.5-pro", help: "aistudio.google.com (has a free tier)" },
  mistral: { label: "Mistral", group: "cloud", baseUrl: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY", example: "mistral-large-latest" },
  deepseek: { label: "DeepSeek", group: "cloud", baseUrl: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY", example: "deepseek-chat" },
  xai: { label: "xAI (Grok)", group: "cloud", baseUrl: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY", example: "grok-4" },
  cohere: { label: "Cohere", group: "cloud", baseUrl: "https://api.cohere.ai/compatibility/v1", keyEnv: "COHERE_API_KEY", example: "command-a-03-2025" },
  perplexity: { label: "Perplexity", group: "cloud", baseUrl: "https://api.perplexity.ai", keyEnv: "PERPLEXITY_API_KEY", example: "sonar-pro" },
  qwen: { label: "Qwen (Alibaba Cloud)", group: "cloud", baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", keyEnv: "DASHSCOPE_API_KEY", example: "qwen-plus" },
  moonshot: { label: "Moonshot (Kimi)", group: "cloud", baseUrl: "https://api.moonshot.ai/v1", keyEnv: "MOONSHOT_API_KEY", example: "kimi-k2-0711-preview" },
  zhipu: { label: "Zhipu (GLM)", group: "cloud", baseUrl: "https://open.bigmodel.cn/api/paas/v4", keyEnv: "ZHIPU_API_KEY", example: "glm-4.5" },
  azure: { label: "Azure OpenAI", group: "cloud", keyEnv: "AZURE_OPENAI_API_KEY", keyHeader: "api-key", example: "your-deployment-name", help: "Server URL: https://<resource>.openai.azure.com/openai/v1" },
  bedrock: { label: "Amazon Bedrock", group: "cloud", keyEnv: "AWS_BEARER_TOKEN_BEDROCK", example: "your-model-id", help: "Server URL: https://bedrock-runtime.<region>.amazonaws.com/openai/v1 (Bedrock API key)" },

  // One key, many models.
  openrouter: { label: "OpenRouter", group: "gateway", baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", example: "anthropic/claude-opus-5-5", help: "Hundreds of models from every major company with one key." },
  groq: { label: "Groq (very fast)", group: "gateway", baseUrl: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY", example: "llama-3.3-70b-versatile" },
  together: { label: "Together AI", group: "gateway", baseUrl: "https://api.together.xyz/v1", keyEnv: "TOGETHER_API_KEY", example: "meta-llama/Llama-3.3-70B-Instruct-Turbo" },
  fireworks: { label: "Fireworks AI", group: "gateway", baseUrl: "https://api.fireworks.ai/inference/v1", keyEnv: "FIREWORKS_API_KEY", example: "accounts/fireworks/models/llama-v3p3-70b-instruct" },
  cerebras: { label: "Cerebras (very fast)", group: "gateway", baseUrl: "https://api.cerebras.ai/v1", keyEnv: "CEREBRAS_API_KEY", example: "llama-3.3-70b" },
  huggingface: { label: "Hugging Face Inference", group: "gateway", baseUrl: "https://router.huggingface.co/v1", keyEnv: "HF_TOKEN", example: "meta-llama/Llama-3.3-70B-Instruct" },
  nvidia: { label: "NVIDIA NIM", group: "gateway", baseUrl: "https://integrate.api.nvidia.com/v1", keyEnv: "NVIDIA_API_KEY", example: "meta/llama-3.3-70b-instruct" },

  // Anything else.
  "openai-compatible": { label: "Any OpenAI-compatible server (set the URL)", group: "custom", example: "model-name" },
  command: { label: "Any command-line AI tool (set the command)", group: "custom", example: "default", command: "" },
};

// API keys: environment variables first, then the user's key file (~/.urt/keys.json), never the project folder.
export const KEYS_FILE = join(homedir(), ".urt", "keys.json");

export function readKeys(): Record<string, string> {
  try {
    return existsSync(KEYS_FILE) ? (JSON.parse(readFileSync(KEYS_FILE, "utf8")) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveKey(envName: string, value: string | null) {
  const keys = readKeys();
  if (value) keys[envName] = value;
  else delete keys[envName];
  mkdirSync(dirname(KEYS_FILE), { recursive: true });
  writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2), { encoding: "utf8", mode: 0o600 });
}

export const resolveKey = (envName: string | undefined) => (envName ? (process.env[envName] ?? readKeys()[envName]) : undefined);

const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);

// Models that accept server-side refusal fallbacks with `fallbacks: "default"`.
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

export function createModel(cfg: ModelConfig, onCall?: CallHook): ChatModel {
  const preset = PROVIDERS[cfg.provider];
  const base =
    cfg.command || preset?.command !== undefined
      ? commandModel(cfg)
      : cfg.provider === "anthropic"
        ? anthropicModel(cfg)
        : cfg.provider === "ollama"
          ? ollamaModel(cfg)
          : openAiCompatibleModel(cfg);
  const model: ChatModel = { ...base, draftUnit: cfg.draftUnit === "auto" ? (base.remote ? "section" : "paragraph") : cfg.draftUnit };
  if (!onCall) return model;
  return {
    ...model,
    async complete(req) {
      const out = await model.complete(req);
      onCall({ provider: model.provider, model: model.model, remote: model.remote, inputChars: req.system.length + req.user.length, outputChars: out.length });
      return out;
    },
  };
}

function anthropicModel(cfg: ModelConfig): ChatModel {
  const name = cfg.name.startsWith("claude-") ? cfg.name : "claude-opus-5-5";
  const apiKey = resolveKey(cfg.apiKeyEnv ?? "ANTHROPIC_API_KEY");
  if (cfg.apiKeyEnv && !apiKey) throw new Error(`No key found for ${cfg.apiKeyEnv}: set the environment variable or save a key in the web page's Models tab.`);
  // With no key the SDK still resolves ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
  const client = new Anthropic(apiKey ? { apiKey, baseURL: cfg.baseUrl } : { baseURL: cfg.baseUrl });
  const useFallbacks = FALLBACK_MODELS.has(name);
  return {
    provider: "anthropic",
    model: name,
    remote: true,
    async complete(req) {
      const stream = client.beta.messages.stream({
        model: name,
        // Thinking counts toward max_tokens on current Claude models, so per-step caps only raise the floor.
        max_tokens: Math.max(req.maxTokens ?? 0, cfg.maxTokens, 16000),
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        output_config: {
          effort: cfg.effort ?? "high",
          ...(req.jsonSchema ? { format: { type: "json_schema" as const, schema: req.jsonSchema } } : {}),
        },
        ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
      const msg = await stream.finalMessage();
      if (msg.stop_reason === "refusal") {
        const cat = msg.stop_details?.category ?? "unspecified";
        throw new Error(`The model declined this request (category: ${cat}).`);
      }
      const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      if (msg.stop_reason === "max_tokens") throw new Error("The model hit its output limit; raise model.maxTokens in urt.yaml.");
      return text;
    },
  };
}

// Ollama's native API lets us set the context window (its default can be huge and spill onto the CPU)
// and switch thinking off for speed.
function ollamaModel(cfg: ModelConfig): ChatModel {
  const baseUrl = (cfg.baseUrl ?? "http://localhost:11434").replace(/\/+$/, "").replace(/\/v1$/, "");
  return {
    provider: "ollama",
    model: cfg.name,
    remote: !isLocal(baseUrl),
    async complete(req) {
      // Streamed, so slow local generations never hit fetch's 5-minute wait-for-headers limit.
      const res = await post(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: cfg.name,
          stream: true,
          think: cfg.think,
          ...(req.jsonSchema ? { format: req.jsonSchema } : {}),
          messages: [
            { role: "system", content: req.system },
            // Qwen3 models keep reasoning even with think:false; their own soft switch cuts it to a short preamble.
            { role: "user", content: !cfg.think && /^qwen3/i.test(cfg.name) ? `${req.user}\n\n/no_think` : req.user },
          ],
          options: { temperature: cfg.temperature, num_ctx: cfg.contextTokens, num_predict: Math.min(req.maxTokens ?? cfg.maxTokens, cfg.maxTokens), repeat_penalty: 1.15 },
        }),
        timeoutSeconds: cfg.timeoutSeconds,
      });
      if (!res.ok) {
        const text = await res.text();
        const hint = /out of memory/i.test(text) ? " (not enough GPU/RAM: try a smaller model or lower model.contextTokens)" : "";
        throw new Error(`ollama returned HTTP ${res.status}${hint}: ${text.slice(0, 300)}`);
      }
      let content = "";
      let thinking = "";
      let doneReason = "";
      for await (const line of lines(res)) {
        const chunk = JSON.parse(line) as { message?: { content?: string; thinking?: string }; done?: boolean; done_reason?: string; error?: string };
        if (chunk.error) throw new Error(`ollama: ${chunk.error}`);
        content += chunk.message?.content ?? "";
        thinking += chunk.message?.thinking ?? "";
        if (chunk.done) doneReason = chunk.done_reason ?? "";
      }
      if (doneReason === "length") {
        const stuckThinking = !stripThinking(content);
        throw new Error(
          stuckThinking
            ? `The model spent its whole output budget (${req.maxTokens ?? cfg.maxTokens} tokens) reasoning before answering. Try a model without a thinking mode, or a larger one.`
            : `The model hit its output limit (${req.maxTokens ?? cfg.maxTokens} tokens). Its output ended with: "…${content.slice(-300).replace(/\s+/g, " ")}"`,
        );
      }
      const answer = stripThinking(content);
      // With a JSON format and thinking off, some model/server combinations put the answer in `thinking`.
      // For prose that field holds reasoning, never the answer.
      return answer || (req.jsonSchema && !cfg.think ? stripThinking(thinking) : "");
    },
  };
}

/** fetch with the underlying network error spelled out instead of a bare "fetch failed". */
type PostInit = { method: string; headers: Record<string, string>; body: string; timeoutSeconds: number };
type StreamResponse = { ok: boolean; status: number; text(): Promise<string>; body: unknown };

async function post(url: string, init: PostInit): Promise<StreamResponse> {
  const ms = init.timeoutSeconds * 1000;
  try {
    return await undiciFetch(url, { method: init.method, headers: init.headers, body: init.body, dispatcher: agentFor(ms), signal: AbortSignal.timeout(ms) });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    if (err.name === "TimeoutError" || err.name === "AbortError") throw new Error(`The model did not finish within model.timeoutSeconds (${url}).`);
    const why = err.cause?.code ?? err.cause?.message ?? err.message;
    const hint = why === "ECONNREFUSED" ? " Is the model server running?" : "";
    throw new Error(`Could not reach ${new URL(url).host}: ${why}.${hint}`);
  }
}

/** Splits a streamed response body into lines. */
async function* lines(res: StreamResponse): AsyncGenerator<string> {
  if (!res.body) return;
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield line;
      }
    }
  } catch (e) {
    const err = e as Error & { code?: string; cause?: { code?: string } };
    const code = err.code ?? err.cause?.code ?? "";
    if (/BODY_TIMEOUT/.test(code) || /terminated|aborted/i.test(err.message))
      throw new Error("The model stopped responding in the middle of a reply (no output for 5 minutes). If you use a local model, check that your GPU or memory is not full, then try again.");
    throw e;
  }
  if (buf.trim()) yield buf.trim();
}

function openAiCompatibleModel(cfg: ModelConfig): ChatModel {
  const preset = PROVIDERS[cfg.provider];
  const baseUrl = (cfg.baseUrl ?? preset?.baseUrl ?? "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error(`model.baseUrl is required for provider "${cfg.provider}".`);
  const keyEnv = cfg.apiKeyEnv ?? preset?.keyEnv;
  const apiKey = resolveKey(keyEnv);
  if (keyEnv && !apiKey && !isLocal(baseUrl)) throw new Error(`No API key for ${cfg.provider}: set ${keyEnv} or save a key in the web page's Models tab.`);
  const authHeader: Record<string, string> = apiKey ? (preset?.keyHeader ? { [preset.keyHeader]: apiKey } : { authorization: `Bearer ${apiKey}` }) : {};
  let jsonMode: "schema" | "object" | "none" = "schema";

  const call = async (req: ChatRequest): Promise<string> => {
    const body: Record<string, unknown> = {
      model: cfg.name,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      temperature: cfg.temperature,
      max_tokens: req.maxTokens ?? cfg.maxTokens,
      stream: true,
    };
    if (req.jsonSchema && jsonMode === "schema") body.response_format = { type: "json_schema", json_schema: { name: "output", schema: req.jsonSchema, strict: true } };
    if (req.jsonSchema && jsonMode === "object") body.response_format = { type: "json_object" };
    const res = await post(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeader },
      body: JSON.stringify(body),
      timeoutSeconds: cfg.timeoutSeconds,
    });
    if (!res.ok) {
      const text = await res.text();
      // Some servers reject json_schema; step down once to json_object, then to plain text.
      if (res.status === 400 && req.jsonSchema && jsonMode !== "none" && /response_format|json_schema|schema/i.test(text)) {
        jsonMode = jsonMode === "schema" ? "object" : "none";
        return call(req);
      }
      throw new Error(`${cfg.provider} returned HTTP ${res.status}: ${text.slice(0, 400)}`);
    }
    // Server-sent events: "data: {...}" lines, ending with "data: [DONE]".
    let content = "";
    let finish = "";
    for await (const line of lines(res)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") break;
      const chunk = JSON.parse(payload) as { choices?: { delta?: { content?: string }; finish_reason?: string | null }[]; error?: { message?: string } };
      if (chunk.error) throw new Error(`${cfg.provider}: ${chunk.error.message ?? "stream error"}`);
      const choice = chunk.choices?.[0];
      content += choice?.delta?.content ?? "";
      if (choice?.finish_reason) finish = choice.finish_reason;
    }
    if (finish === "length") throw new Error("The model hit its output limit; raise model.maxTokens in urt.yaml.");
    return stripThinking(content);
  };

  return { provider: cfg.provider, model: cfg.name, remote: !isLocal(baseUrl), complete: call };
}

/**
 * Runs a command-line AI tool (Claude Code, Codex CLI, Gemini CLI, or any custom command), signed in with
 * the user's own account. The prompt goes in on standard input; the reply comes back on standard output.
 * It runs in an empty temporary folder so the tool cannot read or change the user's files.
 */
/** Folders where npm and friends install command-line tools, in case they are missing from PATH. */
function cliDirs(): string[] {
  const home = homedir();
  return process.platform === "win32"
    ? [process.env.APPDATA ? join(process.env.APPDATA, "npm") : "", join(home, "AppData", "Roaming", "npm"), join(home, ".local", "bin")].filter(Boolean)
    : [join(home, ".local", "bin"), join(home, ".npm-global", "bin"), "/usr/local/bin", "/opt/homebrew/bin"];
}

/** PATH with the usual CLI install folders appended. */
export function cliPath(): string {
  const sep = process.platform === "win32" ? ";" : ":";
  return [process.env.PATH ?? process.env.Path ?? "", ...cliDirs()].join(sep);
}

/** Whether a command-line tool can be found on PATH or in the usual install folders. */
export function cliInstalled(command: string): boolean {
  const exe = command.trim().split(/\s+/)[0] ?? "";
  if (!exe) return false;
  const names = process.platform === "win32" ? [`${exe}.cmd`, `${exe}.exe`, `${exe}.bat`, exe] : [exe];
  const sep = process.platform === "win32" ? ";" : ":";
  return cliPath()
    .split(sep)
    .filter(Boolean)
    .some((d) => names.some((n) => existsSync(join(d, n))));
}

const runningCommands = new Set<ChildProcess>();
let closing = false;

/**
 * Ends the command-line AI tools still working, with the programs they started, and starts no more: for an
 * app that is closing. Without the second part, a step that retries a failed call would start a new one.
 */
export function stopCommands() {
  closing = true;
  for (const child of runningCommands) {
    // On Windows the child is the shell, and killing only the shell leaves the tool running.
    if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
    else child.kill();
  }
  runningCommands.clear();
}

/**
 * Removes a temporary folder; a folder that cannot be removed is left behind. On Windows the tool a command
 * started can still hold its folder open when the command ends (EPERM), and throwing from the "close" handler
 * ended the whole run before the reply was read.
 */
export function removeQuietly(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* the folder is empty or holds only the tool's own scratch files */
  }
}

function commandModel(cfg: ModelConfig): ChatModel {
  const preset = PROVIDERS[cfg.provider];
  const base = (cfg.command ?? preset?.command ?? "").trim();
  if (!base) throw new Error(`Set model.command for provider "${cfg.provider}" (the command that reads a prompt on stdin and prints the reply).`);
  const useModel = cfg.name && cfg.name !== "default" && preset?.modelFlag;
  const command = useModel ? `${base} ${preset!.modelFlag} ${JSON.stringify(cfg.name)}` : base;
  return {
    provider: cfg.provider,
    model: cfg.name || "default",
    remote: true,
    complete: (req) =>
      new Promise<string>((resolveReply, reject) => {
        if (closing) return reject(new Error("The app is closing."));
        const prompt = `${req.system}\n\n---\n\n${req.user}${req.jsonSchema ? "\n\nReply with the JSON only, no other text." : ""}`;
        const cwd = mkdtempSync(join(tmpdir(), "urt-cli-"));
        const child = spawn(command, { shell: true, cwd, windowsHide: true, env: { ...process.env, PATH: cliPath(), NO_COLOR: "1" } });
        runningCommands.add(child);
        child.on("close", () => runningCommands.delete(child));
        let out = "";
        let err = "";
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error(`${cfg.provider} did not answer within model.timeoutSeconds.`));
        }, cfg.timeoutSeconds * 1000);
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (err += d));
        child.on("error", (e) => {
          clearTimeout(timer);
          reject(new Error(`Could not start "${command.split(" ")[0]}": ${e.message}.${preset?.install ? ` Install: ${preset.install}` : ""}`));
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          removeQuietly(cwd);
          const text = out.replace(/\x1b\[[0-9;]*m/g, "").trim();
          if (code !== 0 && !text) {
            const notFound = /not recognized|not found|ENOENT/i.test(err);
            return reject(new Error(notFound && preset?.install ? `"${command.split(" ")[0]}" is not installed. ${preset.install}` : `${cfg.provider} exited with code ${code}: ${err.trim().slice(0, 400)}`));
          }
          if (preset?.parse === "json-result") {
            try {
              const j = JSON.parse(text) as { result?: string; is_error?: boolean };
              if (j.is_error) return reject(new Error(`${cfg.provider}: ${j.result ?? "error"}`));
              return resolveReply(stripThinking(j.result ?? ""));
            } catch {
              /* fall through to plain text */
            }
          }
          resolveReply(stripThinking(text));
        });
        child.stdin.end(prompt);
      }),
  };
}

export function stripThinking(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^[\s\S]*?<\/think>/, "").trim();
}

/** JSON schema from a zod schema, normalised for strict structured-output modes. */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: "draft-2020-12" }) as Record<string, unknown>;
  delete js.$schema;
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (n.type === "object" && n.properties && typeof n.properties === "object") {
      n.additionalProperties = false;
      n.required = Object.keys(n.properties as object);
    }
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach(walk);
      else walk(v);
    }
  };
  walk(js);
  return js;
}

export function extractJson(text: string): unknown {
  const t = stripThinking(text).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(t);
  } catch {
    const start = t.search(/[[{]/);
    const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    if (start === -1 || end <= start) throw new Error("no JSON found in the model's reply");
    return JSON.parse(t.slice(start, end + 1));
  }
}

/** Ask for JSON, validate it, and on failure ask again with the validation error (up to `retries` times). */
export async function structured<T>(model: ChatModel, schema: z.ZodType<T>, req: Omit<ChatRequest, "jsonSchema">, retries = 2): Promise<T> {
  const jsonSchema = jsonSchemaFor(schema);
  const schemaHint = `\n\nReply with JSON only, matching this JSON schema:\n${JSON.stringify(jsonSchema)}`;
  let user = req.user + schemaHint;
  let lastError = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    const reply = await model.complete({ ...req, user, jsonSchema });
    try {
      const parsed = schema.safeParse(extractJson(reply));
      if (parsed.success) return parsed.data;
      lastError = z.prettifyError(parsed.error);
    } catch (e) {
      lastError = (e as Error).message;
    }
    user = `${req.user}${schemaHint}\n\nYour previous reply was not valid: ${lastError}\nReturn corrected JSON only.`;
  }
  throw new Error(`The model did not return valid JSON after ${retries + 1} attempts: ${lastError}`);
}
