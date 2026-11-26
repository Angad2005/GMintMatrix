import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);

function commandExists(cmd) {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(':').filter(Boolean)) {
    const candidate = `${dir}/${cmd}`;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      // continue checking PATH
    }
  }
  return false;
}

export function resolveAIConfig() {
  const requestedProvider = (process.env.AI_PROVIDER || 'auto').trim().toLowerCase();
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  const projectId = (process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '').trim();
  const location = (process.env.GOOGLE_CLOUD_LOCATION || 'global').trim();
  const vertexEnabled = Boolean(projectId && location !== 'disabled' && process.env.ENABLE_VERTEX_AI === 'true');
  const legacyVertex = Boolean(projectId && location !== 'disabled' && !apiKey && requestedProvider === 'auto' && process.env.NODE_ENV === 'production');
  const agyInstalled = commandExists('agy');
  const geminiCliInstalled = commandExists('gemini');

  const cliOptOut = process.env.ENABLE_LOCAL_CLI_LLM === 'false';
  const cliAllowed = process.env.NODE_ENV !== 'production' && !cliOptOut;

  let activeProvider = 'none';
  if (requestedProvider === 'gemini-api' && apiKey) activeProvider = 'gemini-api';
  else if (requestedProvider === 'vertex' && projectId && location !== 'disabled') activeProvider = 'vertex';
  else if (requestedProvider === 'agy-cli' && agyInstalled) activeProvider = 'agy-cli';
  else if (requestedProvider === 'gemini-cli' && geminiCliInstalled) activeProvider = 'gemini-cli';
  else if (requestedProvider === 'auto') {
    if (apiKey) activeProvider = 'gemini-api';
    else if (vertexEnabled || legacyVertex) activeProvider = 'vertex';
    else if (cliAllowed && agyInstalled) activeProvider = 'agy-cli';
    else if (cliAllowed && geminiCliInstalled) activeProvider = 'gemini-cli';
  }

  const defaultModel = activeProvider === 'gemini-api'
    ? 'gemini-2.5-flash'
    : activeProvider === 'vertex'
      ? 'gemini-3.8-flash'
      : '';
  const model = (process.env.GEMINI_MODEL || defaultModel).trim();

  return {
    requestedProvider,
    activeProvider,
    apiKeyConfigured: Boolean(apiKey),
    vertexConfigured: Boolean(projectId && location !== 'disabled'),
    agyInstalled,
    geminiCliInstalled,
    model,
    projectId,
    location,
    apiKey,
  };
}

let cachedApiClient = null;
let cachedApiKey = '';
let cachedVertexClient = null;

function getGeminiApiClient(apiKey) {
  if (!apiKey) return null;
  if (!cachedApiClient || cachedApiKey !== apiKey) {
    cachedApiClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedApiClient;
}

function getVertexClient(projectId, location) {
  if (!projectId || location === 'disabled') return null;
  if (!cachedVertexClient) {
    cachedVertexClient = new GoogleGenAI({ enterprise: true, project: projectId, location });
  }
  return cachedVertexClient;
}

function stripJsonFences(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

function extractCliOutput(stdout) {
  const raw = String(stdout || '').trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed.trim();
    const candidate = parsed.response ?? parsed.result ?? parsed.text ?? parsed.content ?? parsed.message;
    if (typeof candidate === 'string') return candidate.trim();
    if (Array.isArray(parsed)) return JSON.stringify(parsed);
  } catch {
    // Plain text stdout from CLI
  }
  return raw;
}

async function runCliPrompt(provider, prompt, model, jsonMode = false) {
  const binary = provider === 'gemini-cli' ? 'gemini' : 'agy';
  const wrappedPrompt = [
    'Respond directly using ONLY the provided context. Do not read workspace files, inspect directories, or run any tools.',
    prompt,
  ].join('\n\n');
  const args = ['-p', wrappedPrompt];
  if (provider === 'agy-cli') {
    args.push('--output-format', 'json', '--disable-slash-commands', '--effort', 'low');
    if (model) args.push('--model', model);
  } else if (model) {
    args.push('-m', model);
  }

  try {
    const { stdout } = await execFileAsync(binary, args, {
      timeout: 45_000,
      maxBuffer: 2 * 1024 * 1024,
      env: process.env,
    });
    const text = extractCliOutput(stdout);
    return jsonMode ? stripJsonFences(text) : text;
  } catch (error) {
    const detail = String(error.stderr || error.stdout || error.message || '').trim().split('\n').slice(-3).join(' ');
    throw new Error(`${binary} CLI error: ${detail || 'execution failed'}`);
  }
}

export async function generateAIText({ prompt, systemInstruction, maxOutputTokens = 600, temperature = 0.2 }) {
  const cfg = resolveAIConfig();
  if (cfg.activeProvider === 'none') return { text: null, provider: 'none', model: null };

  if (cfg.activeProvider === 'gemini-api') {
    const client = getGeminiApiClient(cfg.apiKey);
    const response = await client.models.generateContent({
      model: cfg.model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { temperature, maxOutputTokens, systemInstruction },
    });
    return { text: String(response.text || '').trim() || null, provider: 'gemini-api', model: cfg.model };
  }

  if (cfg.activeProvider === 'vertex') {
    const client = getVertexClient(cfg.projectId, cfg.location);
    const response = await client.models.generateContent({
      model: cfg.model,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { temperature, maxOutputTokens, systemInstruction },
    });
    return { text: String(response.text || '').trim() || null, provider: 'vertex', model: cfg.model };
  }

  const combinedPrompt = systemInstruction ? `${systemInstruction}\n\n${prompt}` : prompt;
  const text = await runCliPrompt(cfg.activeProvider, combinedPrompt, cfg.model, false);
  return { text: text || null, provider: cfg.activeProvider, model: cfg.model || cfg.activeProvider };
}

export async function generateAIStructuredJSON({ prompt, parts = [], schema, maxOutputTokens = 2400 }) {
  const cfg = resolveAIConfig();
  if (cfg.activeProvider === 'none') {
    throw new Error('No AI provider is configured. Add GEMINI_API_KEY to backend/.env or enable LOCAL_CLI_LLM=true.');
  }

  if (cfg.activeProvider === 'gemini-api' || cfg.activeProvider === 'vertex') {
    const client = cfg.activeProvider === 'gemini-api'
      ? getGeminiApiClient(cfg.apiKey)
      : getVertexClient(cfg.projectId, cfg.location);
    const response = await client.models.generateContent({
      model: cfg.model,
      contents: [{ role: 'user', parts: [{ text: prompt }, ...parts] }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0.1,
        maxOutputTokens,
      },
    });
    return {
      jsonText: stripJsonFences(response.text || '[]'),
      provider: cfg.activeProvider,
      model: cfg.model,
    };
  }

  const hasBinaryPart = parts.some((part) => Boolean(part.inlineData));
  if (hasBinaryPart) {
    throw new Error(`The local ${cfg.activeProvider} bridge supports text & CSV extraction. Set GEMINI_API_KEY in backend/.env to extract images and PDFs with multimodal Gemini.`);
  }
  const textParts = parts.map((part) => part.text || '').filter(Boolean).join('\n');
  const fullPrompt = `${prompt}\n\nReturn ONLY a valid JSON array matching the requested fields, with no markdown or extra commentary.\n${textParts}`;
  const jsonText = await runCliPrompt(cfg.activeProvider, fullPrompt, cfg.model, true);
  return {
    jsonText,
    provider: cfg.activeProvider,
    model: cfg.model || cfg.activeProvider,
  };
}
