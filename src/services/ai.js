import { auth } from '../lib/firebase';
import { calculateSummary, formatINR } from '../lib/finance';

const apiBase = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/$/, '');

export async function askCopilot(question, transactions) {
  if (apiBase && auth?.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(`${apiBase}/api/copilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question }),
      });
      if (!response.ok) throw new Error(`Copilot service returned ${response.status}`);
      return await response.json();
    } catch (error) {
      const local = buildLocalCopilotAnswer(question, transactions);
      return {
        ...local,
        trace: [
          { agent: 'Cloud Run Gateway', detail: `Cloud response unavailable (${error.message}). Switched to the local ledger fallback.`, status: 'error' },
          ...local.trace,
        ],
      };
    }
  }

  return buildLocalCopilotAnswer(question, transactions);
}

function buildLocalCopilotAnswer(question, transactions) {
  const lower = question.toLowerCase();
  const summary = calculateSummary(transactions);
  const payableRows = transactions.filter((item) => ['payable', 'pending_payment'].includes(String(item.status || '').toLowerCase()));
  const receivableRows = transactions.filter((item) => ['due', 'unpaid', 'receivable'].includes(String(item.status || '').toLowerCase()));
  const payables = summary.payables;
  const dues = summary.receivables;
  let answer;
  if (/who.*owe|owe.*me|owes|receivable|customer.*due|payment.*pending.*from/.test(lower)) {
    const names = receivableRows.map((item) => `${item.party || 'Customer'} (${formatINR(item.amount)})`).join(', ');
    answer = receivableRows.length
      ? `Your ledger marks ${formatINR(dues)} as customer receivables: ${names}. These are amounts marked due, not confirmed bank receipts. You can draft a reminder from Khata.`
      : 'There are no customer receivables marked as due in the current ledger.';
  } else if (/supplier|payable|dena|how much.*pay|payment.*due/.test(lower)) {
    const names = payableRows.map((item) => `${item.party || 'Supplier'} (${formatINR(item.amount)})`).join(', ');
    answer = `Your recorded supplier payables are ${formatINR(payables)}${names ? `: ${names}` : ''}. Your customer receivables are ${formatINR(dues)}. Review the due dates before committing to a payment.`;
  } else if (/sale|sales|income|kamai|revenue/.test(lower)) {
    answer = `Recorded income in this ledger is ${formatINR(summary.income)}. This is a ledger total, not a bank balance or profit figure.`;
  } else if (/cash flow|cashflow|net|outflow|buffer/.test(lower)) {
    answer = `Your ledger records ${formatINR(summary.income)} coming in and ${formatINR(summary.expenses)} paid out, giving a net recorded movement of ${formatINR(summary.net)}. Customer receivables (${formatINR(summary.receivables)}) and supplier payables (${formatINR(summary.payables)}) are shown separately.`;
  } else if (/gst|tax/.test(lower)) {
    answer = 'I can prepare a GST-ready transaction summary from the records available here. Tax liability itself should be calculated by the verified tax rules engine after checking registration, place of supply, rate and input-credit details.';
  } else {
    answer = `I reviewed ${transactions.length} ledger records. Recorded income is ${formatINR(summary.income)}, paid outflow is ${formatINR(summary.expenses)}, customer receivables are ${formatINR(summary.receivables)} and supplier payables are ${formatINR(summary.payables)}. Ask about a specific customer, supplier or cash-flow figure for more detail.`;
  }
  return {
    answer,
    source: 'local-demo',
    trace: [
      { agent: 'Financial Copilot', detail: 'Interpreted the merchant question and selected a ledger query.', status: 'complete' },
      { agent: 'Ledger Query Tool', detail: `Read ${transactions.length} available transaction records from the current workspace.`, status: 'complete' },
      { agent: 'Response Composer', detail: 'Prepared an answer using the retrieved ledger totals. No financial arithmetic was delegated to a language model.', status: 'complete' },
    ],
  };
}

export async function parseDocument(file) {
  if (apiBase && auth?.currentUser) {
    const body = new FormData();
    body.append('file', file);
    const token = await auth.currentUser.getIdToken();
    const response = await fetch(`${apiBase}/api/ingest/document`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
    if (!response.ok) throw new Error(`Document service returned ${response.status}`);
    return response.json();
  }
  // Clearly labelled demo extraction used only when the authenticated Cloud Run endpoint is not configured.
  return {
    source: 'demo-extraction',
    entries: [
      { title: 'Notebook sales entry', party: 'Walk-in customers', type: 'sale', category: 'Sales', amount: 12400, mode: 'Cash', status: 'received' },
      { title: 'Stock purchased', party: 'Sharma Traders', type: 'purchase', category: 'Inventory', amount: 5000, mode: 'Credit', status: 'payable' },
      { title: 'Customer payment due', party: 'Ramesh Kumar', type: 'sale', category: 'Sales', amount: 2400, mode: 'UPI', status: 'due' },
    ].map((item, index) => ({ ...item, id: `DOC-${Date.now()}-${index}`, date: new Date().toISOString().slice(0, 10), source: file.name, needsReview: true })),
  };
}
