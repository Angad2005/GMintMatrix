import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import helmet from 'helmet';
import multer from 'multer';
import { buildDeterministicAnswer, calculateLedgerSummary } from './finance.js';

const app = express();
const PORT = Number(process.env.PORT || 8080);
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID;
const LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'global';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

let adminApp = null;
let adminAuth = null;
let firestore = null;
if (PROJECT_ID) {
  adminApp = getApps().length ? getApps()[0] : initializeApp({ projectId: PROJECT_ID });
  adminAuth = getAuth(adminApp);
  firestore = getFirestore(adminApp);
}

let genAI = null;
function getGenAI() {
  if (!PROJECT_ID) return null;
  if (!genAI) {
    genAI = new GoogleGenAI({ enterprise: true, project: PROJECT_ID, location: LOCATION });
  }
  return genAI;
}

const allowedOrigins = (process.env.GMM_WEB_ORIGINS || 'http://localhost:5173,http://localhost:4173')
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
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 45, standardHeaders: 'draft-8', legacyHeaders: false }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter(_req, file, callback) {
    const acceptedImage = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.mimetype);
    const accepted = acceptedImage
      || file.mimetype === 'application/pdf'
      || file.mimetype === 'text/csv'
      || (file.originalname.toLowerCase().endsWith('.csv') && ['text/csv', 'application/vnd.ms-excel', 'application/octet-stream'].includes(file.mimetype));
    callback(accepted ? null : new Error('Only image, PDF or CSV files are supported.'), accepted);
  },
});

async function requireFirebaseUser(req, res, next) {
  if (!adminAuth || !firestore) {
    return res.status(503).json({ error: 'Firebase Admin is not configured on this service.' });
  }
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'A Firebase ID token is required.' });
  try {
    req.user = await adminAuth.verifyIdToken(token);
    return next();
  } catch {
    return res.status(401).json({ error: 'The Firebase ID token is invalid or expired.' });
  }
}

async function loadUserTransactions(uid) {
  // Keep request context bounded while using the newest 500 records for the demo.
  const transactionsRef = firestore.collection('users').doc(uid).collection('transactions');
  const snapshot = await transactionsRef.orderBy('createdAt', 'desc').limit(500).get();
  return snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
}

function tidyString(value, maxLength = 120) {
  return String(value ?? '').trim().slice(0, maxLength);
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
  return entries.slice(0, 40).flatMap((entry) => {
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

async function askGemini(question, summary, transactions) {
  const client = getGenAI();
  if (!client) return null;
  const context = {
    summary,
    records: transactions.slice(0, 80).map(({ title, party, type, amount, mode, date, status }) => ({ title, party, type, amount, mode, date, status })),
  };
  const response = await client.models.generateContent({
    model: MODEL,
    contents: [
      {
        role: 'user',
        parts: [{ text: [
          'You are GMM, the General Money Manager copilot for a small Indian merchant.',
          'Answer the merchant question in clear, concise English or natural Hinglish matching the question.',
          'Use only the provided ledger context. Mention when a figure is missing or only marked due.',
          'Do not calculate, add, subtract, estimate, forecast, or infer any financial number. Copy computed totals exactly from the supplied summary.',
          'Do not give tax, investment, lending, or legal advice. Never claim a loan or credit score.',
          `Merchant question: ${question}`,
          `Authoritative ledger context (JSON): ${JSON.stringify(context)}`,
        ].join('\n') }],
      },
    ],
    config: {
      temperature: 0.2,
      maxOutputTokens: 500,
      systemInstruction: 'You are a grounded financial-record assistant. Never perform arithmetic. Your answer must distinguish recorded/paid amounts from receivables and payables.',
    },
  });
  return tidyString(response.text || '', 1800) || null;
}

async function extractWithGemini(file) {
  const client = getGenAI();
  if (!client) throw new Error('Gemini Enterprise Agent Platform is not configured. Set GOOGLE_CLOUD_PROJECT and enable Vertex AI access for the Cloud Run service account.');
  const prompt = [
    'Extract ledger transaction candidates from this merchant bahi-khata, invoice or statement.',
    'Return only transactions that are legible and supported by the source. Do not invent missing fields or amounts.',
    'Use English field values. Use ISO dates YYYY-MM-DD when visible; otherwise omit date.',
    'Classify type as sale, purchase, or expense. Classify mode as Cash, UPI, Bank or Credit.',
    'For unpaid customer money use status due. For unpaid supplier purchases use status payable.',
    'Use status received for money received and paid for settled expenses or purchases.',
    'Amounts must be numeric INR values without currency symbols or commas.',
    'Do not infer a tax rate or calculate tax.',
  ].join(' ');
  const parts = [{ text: prompt }];
  if (file.mimetype === 'text/csv' || file.originalname.toLowerCase().endsWith('.csv')) {
    parts.push({ text: `CSV CONTENT:\n${file.buffer.toString('utf8').slice(0, 100_000)}` });
  } else {
    parts.push({ inlineData: { mimeType: file.mimetype, data: file.buffer.toString('base64') } });
  }
  const response = await client.models.generateContent({
    model: MODEL,
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json', responseSchema: entrySchema, temperature: 0.1, maxOutputTokens: 2400 },
  });
  let parsed;
  try {
    parsed = JSON.parse(response.text || '[]');
  } catch {
    throw new Error('Gemini returned an unreadable document response. Try a clearer photo or PDF.');
  }
  return validateExtractedEntries(parsed);
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'gmm-cloud-run-api' }));
app.get('/api/health', (_req, res) => {
  const geminiConfigured = Boolean(PROJECT_ID && process.env.GOOGLE_CLOUD_LOCATION !== 'disabled');
  res.json({
    ok: true,
    service: 'gmm-cloud-run-api',
    apiReachable: true,
    firebaseAdminConfigured: Boolean(adminAuth && firestore),
    authenticatedWorkflowsReady: Boolean(adminAuth && firestore),
    geminiEnterpriseConfigured: geminiConfigured,
    model: geminiConfigured ? MODEL : null,
    location: geminiConfigured ? LOCATION : null,
  });
});

app.post('/api/copilot', requireFirebaseUser, async (req, res, next) => {
  try {
    const question = tidyString(req.body?.question, 700);
    if (!question) return res.status(400).json({ error: 'Enter a question for the GMM copilot.' });
    const transactions = await loadUserTransactions(req.user.uid);
    const summary = calculateLedgerSummary(transactions);
    summary.net = summary.income - summary.expenses;
    let answer = null;
    let geminiError = null;
    try {
      answer = await askGemini(question, summary, transactions);
    } catch (error) {
      geminiError = error;
      console.error('GMM Gemini request failed; using deterministic response:', error);
    }
    const resolvedAnswer = answer || buildDeterministicAnswer(question, transactions);
    return res.json({
      answer: resolvedAnswer,
      source: answer ? 'gemini-enterprise-agent-platform' : geminiError ? 'deterministic-fallback' : 'deterministic-server',
      trace: [
        { agent: 'Firebase Auth', detail: 'Verified the signed-in merchant identity using a Firebase ID token.', status: 'complete' },
        { agent: 'Firestore Ledger Tool', detail: `Read ${transactions.length} records from this merchant’s private workspace (up to 500 newest entries).`, status: 'complete' },
        { agent: answer ? 'Gemini Enterprise Agent Platform' : 'Deterministic Finance Service', detail: answer ? 'Generated a grounded natural-language explanation. Arithmetic remained in server-side functions.' : geminiError ? 'Gemini was unavailable for this request; deterministic ledger rules produced the fallback answer.' : 'Used deterministic ledger rules because Gemini is not configured.', status: 'complete' },
      ],
    });
  } catch (error) {
    return next(error);
  }
});

app.post('/api/ingest/document', requireFirebaseUser, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Attach an image, PDF or CSV file.' });
    const entries = await extractWithGemini(req.file);
    return res.json({ source: 'gemini-enterprise-agent-platform', entries });
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, _next) => {
  const status = error instanceof multer.MulterError
    ? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
    : /CORS policy/.test(error.message || '') ? 403
      : /Only image|unsupported file|Attach an image/i.test(error.message || '') ? 400
        : /not configured/.test(error.message || '') ? 503
          : 500;
  const message = status >= 500 && status !== 503
    ? 'The GMM service could not complete this request. Check Cloud Run logs for details.'
    : error.message || 'Request failed.';
  if (status >= 500) console.error('GMM API error:', error);
  return res.status(status).json({ error: message });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`GMatrixMint API listening on ${PORT}`);
});
