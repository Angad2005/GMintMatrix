const INCOME_TYPES = new Set(['sale', 'income', 'payment_received', 'SALE']);
const OUTFLOW_TYPES = new Set(['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE']);
const RECEIVABLE_STATUSES = new Set(['due', 'unpaid', 'receivable']);
const PAYABLE_STATUSES = new Set(['payable', 'pending_payment']);
const PAID_STATUSES = new Set(['paid', 'received', 'completed']);

export function calculateLedgerSummary(transactions = []) {
  const summary = transactions.reduce((acc, item) => {
    const amount = Number(item.amount || 0);
    const type = String(item.type || '');
    const status = String(item.status || '').toLowerCase();

    if (INCOME_TYPES.has(type) && !RECEIVABLE_STATUSES.has(status)) acc.income += amount;
    if (OUTFLOW_TYPES.has(type) && PAID_STATUSES.has(status)) acc.expenses += amount;
    if (RECEIVABLE_STATUSES.has(status)) acc.receivables += amount;
    if (PAYABLE_STATUSES.has(status)) acc.payables += amount;
    return acc;
  }, { income: 0, expenses: 0, net: 0, receivables: 0, payables: 0 });
  summary.net = summary.income - summary.expenses;
  return summary;
}

export function buildDeterministicAnswer(question, transactions) {
  const summary = calculateLedgerSummary(transactions);
  summary.net = summary.income - summary.expenses;
  const lower = String(question || '').toLowerCase();
  const receivables = transactions.filter((item) => RECEIVABLE_STATUSES.has(String(item.status || '').toLowerCase()));
  const payables = transactions.filter((item) => PAYABLE_STATUSES.has(String(item.status || '').toLowerCase()));
  const money = (value) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 0,
  }).format(value);

  if (!transactions.length) {
    return 'Your ledger currently has no recorded transactions. Add a transaction manually, speak/paste an entry, or import a UPI/bank statement (CSV, PDF, or screenshot) to get started.';
  }

  if (/who.*owe|owe.*me|owes|receivable|customer.*due|pending.*from/.test(lower)) {
    const parties = receivables.map((item) => `${item.party || 'Customer'} (${money(Number(item.amount || 0))})`).join(', ');
    return receivables.length
      ? `Your ledger marks ${money(summary.receivables)} as customer receivables: ${parties}. These are marked as due in your records, not verified bank receipts.`
      : 'There are no customer receivables marked as due in the current ledger.';
  }
  if (/supplier|payable|dena|payment.*due|how much.*pay/.test(lower)) {
    const parties = payables.map((item) => `${item.party || 'Supplier'} (${money(Number(item.amount || 0))})`).join(', ');
    return `Your recorded supplier payables total ${money(summary.payables)}${parties ? `: ${parties}` : ''}. Check due dates and available cash before paying.`;
  }
  if (/sale|sales|income|kamai|revenue/.test(lower)) {
    return `Recorded income in this ledger is ${money(summary.income)}. This is a ledger total, not a bank balance or profit figure.`;
  }
  if (/cash flow|cashflow|net|buffer|outflow/.test(lower)) {
    return `Your ledger records ${money(summary.income)} coming in and ${money(summary.expenses)} paid out, giving a net recorded movement of ${money(summary.net)}. Customer receivables (${money(summary.receivables)}) and supplier payables (${money(summary.payables)}) are shown separately.`;
  }
  if (/gst|tax/.test(lower)) {
    return 'I can organise the transactions for a GST review, but this workspace does not calculate tax liability. A verified tax engine must check registration, supply type, place of supply, rates and input-credit eligibility.';
  }
  return `I reviewed ${transactions.length} ledger records. Recorded income is ${money(summary.income)}, paid outflow is ${money(summary.expenses)}, customer receivables are ${money(summary.receivables)} and supplier payables are ${money(summary.payables)}. Ask about a specific customer, supplier or cash-flow figure for more detail.`;
}

function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function normalizeDateString(raw) {
  const value = String(raw || '').trim();
  if (!value) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const dmy = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${year}-${month}-${day}`;
    }
  }
  return new Date().toISOString().slice(0, 10);
}

function parseAmountNumber(raw) {
  const cleaned = String(raw || '').replace(/[₹,\s]|rs\.?|inr/gi, '');
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}

export function parseCsvTransactions(csvText) {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const findCol = (patterns) => headers.findIndex((h) => patterns.some((p) => (p.length <= 3 ? new RegExp(`\\b${p}\\b`).test(h) : h.includes(p))));

  const dateCol = findCol(['date', 'time']);
  const titleCol = findCol(['title', 'narration', 'description', 'particular', 'remark', 'detail']);
  const partyCol = findCol(['party', 'merchant', 'payee', 'payer', 'name', 'counterparty']);
  const debitCol = findCol(['debit', 'withdrawal', 'dr']);
  const creditCol = findCol(['credit', 'deposit', 'cr']);
  const amountCol = findCol(['amount', 'value']);
  const typeCol = findCol(['type', 'd/c', 'cr/dr']);
  const modeCol = findCol(['mode', 'method', 'channel']);
  const statusCol = findCol(['status']);

  const entries = [];
  for (const line of lines.slice(1, 101)) {
    const row = parseCsvLine(line);
    if (!row.length) continue;

    const debit = debitCol >= 0 ? parseAmountNumber(row[debitCol]) : 0;
    const credit = creditCol >= 0 ? parseAmountNumber(row[creditCol]) : 0;
    const fallbackAmount = amountCol >= 0 ? parseAmountNumber(row[amountCol]) : 0;

    let amount = 0;
    let isIncome = false;
    if (credit > 0 && debit === 0) {
      amount = credit;
      isIncome = true;
    } else if (debit > 0 && credit === 0) {
      amount = debit;
      isIncome = false;
    } else if (fallbackAmount > 0) {
      amount = fallbackAmount;
      const typeVal = String(typeCol >= 0 ? row[typeCol] : '').toLowerCase();
      isIncome = /sale|income|credit|cr|received|inflow/.test(typeVal);
    }

    if (!amount) continue;
    const rawDesc = (titleCol >= 0 ? row[titleCol] : '') || (partyCol >= 0 ? row[partyCol] : '') || 'Bank / UPI entry';
    const rawParty = (partyCol >= 0 ? row[partyCol] : '') || rawDesc.slice(0, 48);
    const rawMode = String(modeCol >= 0 ? row[modeCol] : rawDesc).toLowerCase();
    const mode = /upi|gpay|phonepe|paytm|vpa|@/.test(rawMode)
      ? 'UPI'
      : /cash/.test(rawMode)
        ? 'Cash'
        : /credit|udhaar/.test(rawMode)
          ? 'Credit'
          : 'Bank';

    const rawStatus = String(statusCol >= 0 ? row[statusCol] : '').toLowerCase();
    const status = ['received', 'due', 'payable', 'paid'].includes(rawStatus)
      ? rawStatus
      : isIncome ? 'received' : 'paid';

    entries.push({
      title: rawDesc.slice(0, 100),
      party: rawParty.slice(0, 80),
      type: isIncome ? 'sale' : (/stock|inventory|maal|supplier|purchase/.test(rawDesc.toLowerCase()) ? 'purchase' : 'expense'),
      category: isIncome ? 'Sales' : 'Operating expense',
      amount,
      mode,
      date: normalizeDateString(dateCol >= 0 ? row[dateCol] : ''),
      status,
    });
  }
  return entries;
}
