import { auth } from '../lib/firebase';
import { calculateSummary, formatINR, parseCsvStatement, parseVoiceText } from '../lib/finance';

const apiBase = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/$/, '');

function apiUrl(path) {
  return apiBase ? `${apiBase}${path}` : path;
}

async function getAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (auth?.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchBackendHealth() {
  try {
    const response = await fetch(apiUrl('/api/health'));
    if (!response.ok) return { ok: false, status: response.status };
    return await response.json();
  } catch {
    return { ok: false };
  }
}

export async function testBackendAI() {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const response = await fetch(apiUrl('/api/ai/test'), { method: 'POST', headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `AI test returned ${response.status}`);
  return data;
}

export async function askCopilot(question, transactions) {
  try {
    const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const response = await fetch(apiUrl('/api/copilot'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ question, transactions }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Copilot service returned ${response.status}`);
    return data;
  } catch (error) {
    const local = buildLocalCopilotAnswer(question, transactions);
    return {
      ...local,
      trace: [
        { agent: 'Backend API', detail: `Live AI server unavailable (${error.message}). Used deterministic local ledger lookup.`, status: 'error' },
        ...local.trace,
      ],
    };
  }
}

function buildLocalCopilotAnswer(question, transactions) {
  const lower = question.toLowerCase();
  if (!transactions.length) {
    return {
      answer: 'Your ledger currently has no recorded entries. Add a transaction manually, speak/paste a UPI SMS, or upload a bank/UPI statement to begin.',
      source: 'deterministic-local',
      trace: [
        { agent: 'Ledger Query Tool', detail: 'Checked current workspace: 0 transactions found.', status: 'complete' },
      ],
    };
  }
  const summary = calculateSummary(transactions);
  const payableRows = transactions.filter((item) => ['payable', 'pending_payment'].includes(String(item.status || '').toLowerCase()));
  const receivableRows = transactions.filter((item) => ['due', 'unpaid', 'receivable'].includes(String(item.status || '').toLowerCase()));
  let answer;
  if (/who.*owe|owe.*me|owes|receivable|customer.*due|payment.*pending.*from/.test(lower)) {
    const names = receivableRows.map((item) => `${item.party || 'Customer'} (${formatINR(item.amount)})`).join(', ');
    answer = receivableRows.length
      ? `Your ledger marks ${formatINR(summary.receivables)} as customer receivables: ${names}. These are amounts marked due, not confirmed bank receipts.`
      : 'There are no customer receivables marked as due in the current ledger.';
  } else if (/supplier|payable|dena|how much.*pay|payment.*due/.test(lower)) {
    const names = payableRows.map((item) => `${item.party || 'Supplier'} (${formatINR(item.amount)})`).join(', ');
    answer = `Your recorded supplier payables are ${formatINR(summary.payables)}${names ? `: ${names}` : ''}. Customer receivables are ${formatINR(summary.receivables)}.`;
  } else if (/sale|sales|income|kamai|revenue/.test(lower)) {
    answer = `Recorded income in this ledger is ${formatINR(summary.income)}. This is a ledger total, not a bank balance.`;
  } else if (/cash flow|cashflow|net|outflow|buffer/.test(lower)) {
    answer = `Your ledger records ${formatINR(summary.income)} coming in and ${formatINR(summary.expenses)} paid out, giving a net recorded movement of ${formatINR(summary.net)}. Receivables (${formatINR(summary.receivables)}) and payables (${formatINR(summary.payables)}) are separate.`;
  } else if (/gst|tax/.test(lower)) {
    answer = 'I can organise your recorded transactions for a GST review, though final tax liability must be computed by a verified tax engine.';
  } else {
    answer = `I reviewed ${transactions.length} ledger records. Recorded income is ${formatINR(summary.income)}, paid outflow is ${formatINR(summary.expenses)}, customer receivables are ${formatINR(summary.receivables)} and supplier payables are ${formatINR(summary.payables)}.`;
  }
  return {
    answer,
    source: 'deterministic-local',
    trace: [
      { agent: 'Ledger Query Tool', detail: `Read ${transactions.length} transaction records from your workspace.`, status: 'complete' },
      { agent: 'Deterministic Response', detail: 'Computed exact totals locally without calling a language model.', status: 'complete' },
    ],
  };
}

export async function parseTextWithAI(text) {
  try {
    const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
    const response = await fetch(apiUrl('/api/ingest/text'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ text }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Text extraction returned ${response.status}`);
    return data;
  } catch {
    return {
      source: 'deterministic-parser',
      entries: parseVoiceText(text),
    };
  }
}

export async function parseDocument(file) {
  const body = new FormData();
  body.append('file', file);
  const headers = await getAuthHeaders();

  try {
    const response = await fetch(apiUrl('/api/ingest/document'), { method: 'POST', headers, body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Document service returned ${response.status}`);
    return data;
  } catch (error) {
    const lowerName = file.name.toLowerCase();
    if (file.mimetype === 'text/csv' || file.type === 'text/csv' || lowerName.endsWith('.csv')) {
      const text = await file.text();
      const entries = parseCsvStatement(text, file.name);
      if (entries.length) {
        return { source: 'csv-parser', entries };
      }
    }
    if (file.type === 'text/plain' || lowerName.endsWith('.txt')) {
      const text = await file.text();
      const entries = parseVoiceText(text);
      if (entries.length) {
        return { source: 'text-parser', entries };
      }
    }
    throw new Error(error.message || 'Start the local backend (`npm run dev:api`) with GEMINI_API_KEY or Antigravity CLI to extract images and PDFs.');
  }
}
