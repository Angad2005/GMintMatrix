// Kept exported for unit tests; never pre-loaded into the live UI workspace.
export const demoTransactions = [
  { id: 'TX-904', title: 'Counter sales', party: 'Walk-in customers', type: 'sale', category: 'Sales', amount: 18450, mode: 'Cash', date: '2026-11-26', status: 'received', source: 'Sample ledger' },
  { id: 'TX-903', title: 'Stock purchase', party: 'Sharma Traders', type: 'purchase', category: 'Inventory', amount: 5000, mode: 'Credit', date: '2026-11-26', status: 'payable', source: 'Sample ledger' },
  { id: 'TX-902', title: 'UPI payment received', party: 'Ramesh Kumar', type: 'sale', category: 'Sales', amount: 2400, mode: 'UPI', date: '2026-11-25', status: 'due', source: 'Sample UPI due record' },
  { id: 'TX-901', title: 'Shop rent', party: 'Landlord', type: 'expense', category: 'Rent', amount: 12000, mode: 'Bank', date: '2026-11-24', status: 'paid', source: 'Sample ledger' },
  { id: 'TX-900', title: 'Milk and dairy sales', party: 'Walk-in customers', type: 'sale', category: 'Sales', amount: 7850, mode: 'Cash', date: '2026-11-24', status: 'received', source: 'Sample ledger' },
  { id: 'TX-899', title: 'Packaging supplies', party: 'Punjab Packaging Co.', type: 'purchase', category: 'Inventory', amount: 3200, mode: 'Credit', date: '2026-11-23', status: 'payable', source: 'Sample invoice record' },
  { id: 'TX-898', title: 'Electricity bill', party: 'Electricity board', type: 'expense', category: 'Utilities', amount: 2450, mode: 'UPI', date: '2026-11-22', status: 'paid', source: 'Sample ledger' },
];

export const sampleVoiceText = 'Aaj Sharma Traders se ₹5,000 ka maal udhaar liya aur ₹8,000 ki cash sale hui.';

export function formatINR(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

export function formatCompact(value) {
  const amount = Number(value || 0);
  if (amount >= 100000) return `₹${(amount / 100000).toFixed(1)}L`;
  if (amount >= 1000) return `₹${(amount / 1000).toFixed(amount >= 10000 ? 0 : 1)}K`;
  return formatINR(amount);
}

export function isValidUpiId(value) {
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/.test(String(value || '').trim());
}

export function calculateSummary(transactions = []) {
  const income = transactions
    .filter((item) => {
      const received = !['due', 'unpaid', 'receivable'].includes(String(item.status || '').toLowerCase());
      return received && (['sale', 'income', 'payment_received'].includes(item.type) || item.type === 'SALE');
    })
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const expenses = transactions
    .filter((item) => {
      const status = String(item.status || '').toLowerCase();
      const isCashPaid = ['paid', 'received', 'completed'].includes(status);
      return isCashPaid && ['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE'].includes(item.type);
    })
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const receivables = transactions
    .filter((item) => ['due', 'unpaid', 'receivable'].includes(String(item.status || '').toLowerCase()))
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const payables = transactions
    .filter((item) => ['payable', 'pending_payment'].includes(String(item.status || '').toLowerCase()))
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  return { income, expenses, net: income - expenses, receivables, payables };
}

export function parseVoiceText(text) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const clauses = clean.split(/,(?!\d)|;|\n|\b(?:aur|and)\b/gi).map((part) => part.trim()).filter(Boolean);
  const entries = [];
  for (const clause of clauses) {
    const match = clause.match(/(?:₹|rs\.?\s*|inr\s*)?([\d,]+(?:\.\d{1,2})?)(?:\s*(?:rupees?|रुपये))?/i);
    if (!match) continue;
    const amount = Number(match[1].replaceAll(',', ''));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const lower = clause.toLowerCase();
    const isUpiCredit = /(credited|received|aaya|mila|deposited)/i.test(lower);
    const purchase = !isUpiCredit && /(maal|stock|purchase|kharid|udhaar liya|bought|supplier)/i.test(lower);
    const expense = !isUpiCredit && /(rent|kiraya|bijli|bill|expense|salary|petrol|debited|paid|sent|spent)/i.test(lower);
    const type = purchase ? 'purchase' : expense ? 'expense' : 'sale';

    let party = type === 'sale' ? 'Walk-in customers' : 'Unspecified party';
    const seParty = clause.match(/([A-Za-z][A-Za-z&. ]{1,28}?)\s+se\b/i);
    const fromParty = clause.match(/\b(?:from|by)\s+([A-Za-z0-9@._-][A-Za-z0-9@.&_ -]{1,36}?)(?:\s+(?:on|via|ref|for|upi)|$)/i);
    const toParty = clause.match(/\bto\s+([A-Za-z0-9@._-][A-Za-z0-9@.&_ -]{1,36}?)(?:\s+(?:on|via|ref|for|upi)|$)/i);
    if (seParty?.[1]) party = seParty[1].replace(/^aaj\s+/i, '').trim();
    else if (fromParty?.[1]) party = fromParty[1].trim();
    else if (toParty?.[1]) party = toParty[1].trim();
    if (type === 'sale' && !isUpiCredit && !fromParty?.[1]) party = 'Walk-in customers';

    const isCredit = /udhaar|credit(?!ed)/i.test(lower);
    entries.push({
      id: `DRAFT-${Date.now()}-${entries.length}`,
      title: isUpiCredit ? 'UPI payment received' : type === 'purchase' ? 'Stock purchase' : type === 'expense' ? 'Business expense' : 'Business sale',
      party,
      type,
      category: type === 'purchase' ? 'Inventory' : type === 'expense' ? 'Operating expense' : 'Sales',
      amount: Math.round(amount),
      mode: isCredit ? 'Credit' : /upi|gpay|phonepe|paytm|vpa|@/i.test(lower) ? 'UPI' : /bank|neft|imps|a\/c|acct/i.test(lower) ? 'Bank' : 'Cash',
      date: new Date().toISOString().slice(0, 10),
      status: type === 'purchase' && isCredit ? 'payable' : type === 'sale' ? 'received' : 'paid',
      source: 'Text / Voice entry',
      needsReview: true,
    });
  }
  return entries;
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

function normalizeDateString(raw) {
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

export function parseCsvStatement(csvText, fileName = 'statement.csv') {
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
  for (const [idx, line] of lines.slice(1, 101).entries()) {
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
    const rawDesc = (titleCol >= 0 ? row[titleCol] : '') || (partyCol >= 0 ? row[partyCol] : '') || 'Statement entry';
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
      id: `CSV-${Date.now()}-${idx}`,
      title: rawDesc.slice(0, 100),
      party: rawParty.slice(0, 80),
      type: isIncome ? 'sale' : (/stock|inventory|maal|supplier|purchase/.test(rawDesc.toLowerCase()) ? 'purchase' : 'expense'),
      category: isIncome ? 'Sales' : 'Operating expense',
      amount,
      mode,
      date: normalizeDateString(dateCol >= 0 ? row[dateCol] : ''),
      status,
      source: fileName,
      needsReview: true,
    });
  }
  return entries;
}

export function readinessScore(transactions = [], reconciled = false) {
  if (!transactions.length) return 0;
  const hasSales = transactions.some((item) => ['sale', 'SALE', 'income'].includes(item.type));
  const hasExpenses = transactions.some((item) => ['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE'].includes(item.type));
  const base = 650 + (hasSales ? 15 : 0) + (hasExpenses ? 15 : 0);
  return Math.min(900, base + (reconciled ? 35 : 0));
}

export function getCashFlowBars(transactions = [], days = 12) {
  const today = new Date();
  const localDateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const shortLabel = (date) => date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  const series = Array.from({ length: days }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - index));
    const key = localDateKey(day);
    return { date: key, label: index === days - 1 ? 'Today' : shortLabel(day), inflow: 0, outflow: 0 };
  });
  const byDate = new Map(series.map((item) => [item.date, item]));
  transactions.forEach((item) => {
    const row = byDate.get(String(item.date || '').slice(0, 10));
    if (!row) return;
    const amount = Number(item.amount || 0);
    const status = String(item.status || '').toLowerCase();
    if (['sale', 'income', 'payment_received', 'SALE'].includes(item.type) && !['due', 'unpaid', 'receivable'].includes(status)) row.inflow += amount;
    else if (['paid', 'received', 'completed'].includes(status) && ['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE'].includes(item.type)) row.outflow += amount;
  });
  const maxValue = Math.max(1, ...series.flatMap((item) => [item.inflow, item.outflow]));
  const scaleMax = Math.max(10000, Math.ceil(maxValue / 10000) * 10000);
  return series.map((item) => ({
    ...item,
    scaleMax,
    inHeight: item.inflow > 0 ? Math.max(6, Math.round((item.inflow / scaleMax) * 92)) : 0,
    outHeight: item.outflow > 0 ? Math.max(6, Math.round((item.outflow / scaleMax) * 92)) : 0,
  }));
}
