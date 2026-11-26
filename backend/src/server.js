import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import helmet from 'helmet';
import multer from 'multer';
import { generateAIStructuredJSON, generateAIText, resolveAIConfig } from './aiProvider.js';
import { buildDeterministicAnswer, calculateLedgerSummary, parseCsvTransactions } from './finance.js';

const app = express();
const PORT = Number(process.env.PORT || 8080);
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function hasGcpAdminCredentials() {
  if (process.env.K_SERVICE || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIRESTORE_EMULATOR_HOST) {
    return true;
  }
  const adcPath = path.join(os.homedir(), '.config', 'gcloud', 'application_default_credentials.json');
  return fs.existsSync(adcPath);
}

let adminApp = null;
let adminAuth = null;
let firestore = null;
if (PROJECT_ID) {
  adminApp = getApps().length ? getApps()[0] : initializeApp({ projectId: PROJECT_ID });
  adminAuth = getAuth(adminApp);
  if (IS_PRODUCTION || hasGcpAdminCredentials()) {
    firestore = getFirestore(adminApp);
  }
}

const allowedOrigins = (process.env.GMM_WEB_ORIGINS || 'http://localhost:5173,http://localhost:4173,http://127.0.0.1:5173')
  .split(',').map((origin) => origin.trim()).filter(Boolean);
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by GMM API CORS policy.'));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(express.json({ limit: '2mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter(_req, file, callback) {
    const acceptedImage = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.mimetype);
    const accepted = acceptedImage
      || file.mimetype === 'application/pdf'
      || file.mimetype === 'text/csv'
      || file.mimetype === 'text/plain'
      || (file.originalname.toLowerCase().endsWith('.csv') && ['text/csv', 'application/vnd.ms-excel', 'application/octet-stream'].includes(file.mimetype));
    callback(accepted ? null : new Error('Only image, PDF, CSV or TXT files are supported.'), accepted);
  },
});

async function resolveOptionalOrRequiredUser(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';

  if (token && adminAuth) {
    try {
      req.user = await adminAuth.verifyIdToken(token);
      return next();
    } catch {
      return res.status(401).json({ error: 'The Firebase ID token is invalid or expired.' });
    }
  }

  if (!IS_PRODUCTION && process.env.ALLOW_LOCAL_WORKSPACE !== 'false') {
    req.user = null;
    req.isLocalSession = true;
    return next();
  }

  if (!adminAuth || !firestore) {
    return res.status(503).json({ error: 'Firebase Admin is not configured on this service.' });
  }
  return res.status(401).json({ error: 'A Firebase ID token is required.' });
}

function tidyString(value, maxLength = 120) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function sanitizeClientTransactions(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList.slice(0, 500).flatMap((item) => {
    const amount = Number(item?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return [];
    return [{
      id: tidyString(item?.id || `LOCAL-${crypto.randomUUID()}`, 64),
      title: tidyString(item?.title || item?.category || 'Ledger entry', 120),
      party: tidyString(item?.party || 'Unspecified party', 80),
      type: tidyString(item?.type || 'sale', 30),
      category: tidyString(item?.category || 'General', 60),
      amount,
      mode: tidyString(item?.mode || 'Cash', 20),
      date: tidyString(item?.date || '', 20),
      status: tidyString(item?.status || 'received', 24),
    }];
  });
}

async function loadTransactionsForRequest(req) {
  if (req.user && firestore) {
    try {
      const transactionsRef = firestore.collection('users').doc(req.user.uid).collection('transactions');
      const snapshot = await transactionsRef.orderBy('createdAt', 'desc').limit(500).get();
      return {
        transactions: snapshot.docs.map((document) => ({ id: document.id, ...document.data() })),
        ledgerSource: 'firestore-admin',
      };
    } catch (error) {
      const canFallbackLocally = !IS_PRODUCTION && Array.isArray(req.body?.transactions);
      if (!canFallbackLocally) throw error;
      console.warn('Firestore Admin read unavailable locally; using authenticated client ledger snapshot:', error.message);
      return {
        transactions: sanitizeClientTransactions(req.body.transactions),
        ledgerSource: 'client-workspace-snapshot',
      };
    }
  }
  return {
    transactions: sanitizeClientTransactions(req.body?.transactions),
    ledgerSource: 'local-workspace',
  };
}

const entrySchema = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' },
      party: { type: 'STRING' },
      type: { type: 'STRING', enum: ['sale', 'purchase', 'expense'] },
      category: { type: 'STRING' },
      amount: { type: 'NUMBER' },
      mode: { type: 'STRING', enum: ['Cash', 'UPI', 'Bank', 'Credit'] },
      date: { type: 'STRING' },
      status: { type: 'STRING', enum: ['received', 'due', 'payable', 'paid'] },
    },
    required: ['title', 'party', 'type', 'amount', 'mode', 'status'],
  },
};

function validateExtractedEntries(entries) {
  if (!Array.isArray(entries)) throw new Error('The document model did not return an entry list.');
  return entries.slice(0, 60).flatMap((entry) => {
    const amount = Number(entry.amount);
    const type = ['sale', 'purchase', 'expense'].includes(entry.type) ? entry.type : '';
    const mode = ['Cash', 'UPI', 'Bank', 'Credit'].includes(entry.mode) ? entry.mode : 'Cash';
    const status = ['received', 'due', 'payable', 'paid'].includes(entry.status) ? entry.status : (type === 'sale' ? 'received' : 'paid');
    const title = tidyString(entry.title);
    const party = tidyString(entry.party);
    if (!title || !party || !type || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return [];
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || '')) ? entry.date : new Date().toISOString().slice(0, 10);
    const defaultCategory = type === 'sale' ? 'Sales' : type === 'purchase' ? 'Inventory' : 'Operating expense';
    return [{
      id: `GMM-${crypto.randomUUID()}`,
      title,
      party,
      type,
      category: tidyString(entry.category || defaultCategory, 60),
      amount,
      mode,
      date,
      status,
    }];
  });
}

async function askAI(question, summary, transactions) {
  const context = {
    summary,
    recordCount: transactions.length,
    records: transactions.slice(0, 80).map(({ title, party, type, amount, mode, date, status }) => ({ title, party, type, amount, mode, date, status })),
  };
  const prompt = [
    'You are GMM, the General Money Manager copilot for a small Indian merchant.',
    'Answer the merchant question in clear, concise English or natural Hinglish matching the question.',
    'Use only the provided ledger context. Mention when a figure is missing, empty, or only marked due/payable.',
    'Do not calculate, add, subtract, estimate, forecast, or infer any financial number. Copy computed totals exactly from the supplied summary.',
    'Do not give tax, investment, lending, or legal advice. Never claim a loan or credit score.',
    `Merchant question: ${question}`,
    `Authoritative ledger context (JSON): ${JSON.stringify(context)}`,
  ].join('\n');

  const result = await generateAIText({
    prompt,
    systemInstruction: 'You are a grounded financial-record assistant. Never perform arithmetic. Distinguish recorded/paid amounts from receivables and payables.',
    temperature: 0.2,
    maxOutputTokens: 550,
  });

  return {
    text: tidyString(result.text || '', 2200) || null,
    provider: result.provider,
    model: result.model,
  };
}

const EXTRACTION_RULES = [
  'Extract ledger transaction candidates from this merchant bahi-khata, UPI/bank statement, SMS alert, or voice note.',
  'Return only transactions that are legible and supported by the source. Do not invent missing fields or amounts.',
  'Use English field values. Use ISO dates YYYY-MM-DD when visible; otherwise use today or omit date.',
  'Classify type as sale, purchase, or expense. Classify mode as Cash, UPI, Bank or Credit.',
  'For unpaid customer money use status due. For unpaid supplier purchases use status payable.',
  'Use status received for money received/credited and paid for settled expenses or purchases/debited.',
  'Amounts must be numeric INR values without currency symbols or commas.',
  'Do not infer a tax rate or calculate tax.',
].join(' ');

async function extractDocumentEntries(file) {
  const isCsv = file.mimetype === 'text/csv' || file.originalname.toLowerCase().endsWith('.csv');
  const isText = file.mimetype === 'text/plain' || file.originalname.toLowerCase().endsWith('.txt');
  const cfg = resolveAIConfig();

  if (cfg.activeProvider === 'none') {
    if (isCsv) {
      const entries = validateExtractedEntries(parseCsvTransactions(file.buffer.toString('utf8')));
      return { entries, provider: 'csv-parser', model: null };
    }
    throw new Error('No LLM backend is configured for image/PDF extraction. Set GEMINI_API_KEY in backend/.env or enable LOCAL_CLI_LLM=true.');
  }

  const parts = isCsv || isText
    ? [{ text: `DOCUMENT CONTENT (${file.originalname}):\n${file.buffer.toString('utf8').slice(0, 100_000)}` }]
    : [{ inlineData: { mimeType: file.mimetype, data: file.buffer.toString('base64') } }];

  try {
    const { jsonText, provider, model } = await generateAIStructuredJSON({
      prompt: EXTRACTION_RULES,
      parts,
      schema: entrySchema,
    });
    const parsed = JSON.parse(jsonText || '[]');
    return { entries: validateExtractedEntries(parsed), provider, model };
  } catch (error) {
    if (isCsv) {
      const fallbackEntries = validateExtractedEntries(parseCsvTransactions(file.buffer.toString('utf8')));
      if (fallbackEntries.length) return { entries: fallbackEntries, provider: 'csv-parser-fallback', model: null };
    }
    throw error;
  }
}

async function extractTextEntries(rawText) {
  const { jsonText, provider, model } = await generateAIStructuredJSON({
    prompt: EXTRACTION_RULES,
    parts: [{ text: `MERCHANT NOTE / UPI SMS / STATEMENT TEXT:\n${rawText.slice(0, 40_000)}` }],
    schema: entrySchema,
  });
  const parsed = JSON.parse(jsonText || '[]');
  return { entries: validateExtractedEntries(parsed), provider, model };
}

function providerLabel(provider) {
  if (provider === 'gemini-api') return 'Gemini API (API Key)';
  if (provider === 'vertex') return 'Gemini Enterprise Agent Platform';
  if (provider === 'agy-cli') return 'Antigravity CLI (Local)';
  if (provider === 'gemini-cli') return 'Gemini CLI (Local)';
  return 'Deterministic Finance Service';
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'gmm-api' }));

app.get('/api/health', (_req, res) => {
  const ai = resolveAIConfig();
  res.json({
    ok: true,
    service: 'gmm-api',
    apiReachable: true,
    firebaseAdminConfigured: Boolean(adminAuth && firestore),
    authenticatedWorkflowsReady: Boolean(adminAuth && firestore) || !IS_PRODUCTION,
    localModeEnabled: !IS_PRODUCTION,
    geminiEnterpriseConfigured: ai.activeProvider !== 'none',
    aiProvider: ai.activeProvider,
    aiProviderLabel: providerLabel(ai.activeProvider),
    apiKeyConfigured: ai.apiKeyConfigured,
    agyCliAvailable: ai.agyInstalled,
    geminiCliAvailable: ai.geminiCliInstalled,
    model: ai.model || null,
    location: ai.activeProvider === 'vertex' ? ai.location : 'local',
  });
});

app.post('/api/ai/test', resolveOptionalOrRequiredUser, async (_req, res) => {
  const startedAt = Date.now();
  try {
    const ai = resolveAIConfig();
    if (ai.activeProvider === 'none') {
      return res.status(503).json({
        ok: false,
        provider: 'none',
        error: 'No AI provider is configured. Set GEMINI_API_KEY in backend/.env or set ENABLE_LOCAL_CLI_LLM=true with agy/gemini CLI.',
      });
    }
    const result = await generateAIText({
      prompt: 'Reply with exactly: GMM AI connection verified.',
      maxOutputTokens: 40,
      temperature: 0,
    });
    return res.json({
      ok: Boolean(result.text),
      provider: result.provider,
      providerLabel: providerLabel(result.provider),
      model: result.model,
      latencyMs: Date.now() - startedAt,
      reply: result.text,
    });
  } catch (error) {
    return res.status(502).json({
      ok: false,
      error: error.message || 'AI connection test failed.',
      latencyMs: Date.now() - startedAt,
    });
  }
});

app.post('/api/copilot', resolveOptionalOrRequiredUser, async (req, res, next) => {
  try {
    const question = tidyString(req.body?.question, 700);
    if (!question) return res.status(400).json({ error: 'Enter a question for the GMM copilot.' });
    const { transactions, ledgerSource } = await loadTransactionsForRequest(req);
    const summary = calculateLedgerSummary(transactions);
    summary.net = summary.income - summary.expenses;

    let aiResult = { text: null, provider: 'none', model: null };
    let aiError = null;
    try {
      aiResult = await askAI(question, summary, transactions);
    } catch (error) {
      aiError = error;
      console.error('GMM LLM request failed; using deterministic response:', error.message);
    }

    const resolvedAnswer = aiResult.text || buildDeterministicAnswer(question, transactions);
    const source = aiResult.text
      ? aiResult.provider
      : aiError
        ? 'deterministic-fallback'
        : 'deterministic-server';

    return res.json({
      answer: resolvedAnswer,
      source,
      model: aiResult.model,
      trace: [
        {
          agent: req.user ? 'Firebase Auth' : 'Local Workspace',
          detail: req.user
            ? 'Verified the signed-in merchant identity using a Firebase ID token.'
            : 'Processed request in local workspace mode.',
          status: 'complete',
        },
        {
          agent: 'Ledger Query Tool',
          detail: `Read ${transactions.length} records (${ledgerSource}) and computed totals deterministically.`,
          status: 'complete',
        },
        {
          agent: aiResult.text ? providerLabel(aiResult.provider) : 'Deterministic Finance Service',
          detail: aiResult.text
            ? `Generated grounded explanation via ${aiResult.model || aiResult.provider}. Arithmetic stayed in server functions.`
            : aiError
              ? `LLM unavailable (${aiError.message}); deterministic server rules produced the answer.`
              : 'Used deterministic ledger rules because no LLM provider is configured.',
          status: 'complete',
        },
      ],
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/ingest/text', resolveOptionalOrRequiredUser, async (req, res, next) => {
  try {
    const text = tidyString(req.body?.text, 40_000);
    if (!text) return res.status(400).json({ error: 'Provide text, voice transcript, or UPI SMS content to extract.' });
    const result = await extractTextEntries(text);
    return res.json({
      source: result.provider,
      model: result.model,
      entries: result.entries,
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/ingest/document', resolveOptionalOrRequiredUser, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Attach an image, PDF, CSV or TXT file.' });
    const result = await extractDocumentEntries(req.file);
    return res.json({
      source: result.provider,
      model: result.model,
      entries: result.entries,
    });
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  const status = error instanceof multer.MulterError
    ? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
    : /CORS policy/.test(error.message || '') ? 403
      : /Only image|unsupported file|Attach an image/i.test(error.message || '') ? 400
        : /not configured|No LLM|No AI/i.test(error.message || '') ? 503
          : 500;
  const message = status >= 500 && status !== 503
    ? (!IS_PRODUCTION && error?.message ? error.message : 'The GMM service could not complete this request.')
    : error.message || 'Request failed.';
  if (status >= 500) console.error('GMM API error:', error);
  return res.status(status).json({ error: message });
});

app.listen(PORT, '0.0.0.0', () => {
  const ai = resolveAIConfig();
  console.log(`GMatrixMint API listening on http://localhost:${PORT} · AI provider: ${ai.activeProvider}${ai.model ? ` (${ai.model})` : ''}`);
});
