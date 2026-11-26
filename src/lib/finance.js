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

export function calculateSummary(transactions) {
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
  // Split compound Hinglish entries into clauses so a nearby purchase keyword
  // does not incorrectly classify a separate sale in the same sentence.
  const clauses = clean.split(/,(?!\d)|;|\b(?:aur|and)\b/gi).map((part) => part.trim()).filter(Boolean);
  const entries = [];
  for (const clause of clauses) {
    const match = clause.match(/(?:₹|rs\.?\s*)?([\d,]+)(?:\s*(?:rupees?|रुपये))?/i);
    if (!match) continue;
    const amount = Number(match[1].replaceAll(',', ''));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const lower = clause.toLowerCase();
    const purchase = /(maal|stock|purchase|kharid|udhaar liya|bought|supplier)/i.test(lower);
    const expense = /(rent|kiraya|bijli|bill|expense|salary|petrol)/i.test(lower);
    const type = purchase ? 'purchase' : expense ? 'expense' : 'sale';
    let party = 'Walk-in customers';
    const seParty = clause.match(/([A-Za-z][A-Za-z&. ]{1,28}?)\s+se\b/i);
    const fromParty = clause.match(/\bfrom\s+([A-Za-z][A-Za-z&. ]{1,28}?)(?:\s+(?:for|on)|$)/i);
    if (seParty?.[1]) party = seParty[1].replace(/^aaj\s+/i, '').trim();
    else if (fromParty?.[1]) party = fromParty[1].trim();
    if (type === 'sale') party = 'Walk-in customers';
    const isCredit = /udhaar|credit/i.test(lower);
    entries.push({
      id: `DRAFT-${Date.now()}-${entries.length}`,
      title: type === 'purchase' ? 'Stock purchase' : type === 'expense' ? 'Business expense' : 'Business sale',
      party,
      type,
      category: type === 'purchase' ? 'Inventory' : type === 'expense' ? 'Operating expense' : 'Sales',
      amount,
      mode: isCredit ? 'Credit' : /upi/i.test(lower) ? 'UPI' : 'Cash',
      date: new Date().toISOString().slice(0, 10),
      status: type === 'purchase' && isCredit ? 'payable' : type === 'sale' ? 'received' : 'paid',
      source: 'Voice entry',
      needsReview: true,
    });
  }
  return entries;
}

export function readinessScore(transactions, reconciled) {
  // An illustrative bookkeeping-readiness index, not a bureau or lender credit score.
  const hasSales = transactions.some((item) => ['sale', 'SALE'].includes(item.type));
  const hasExpenses = transactions.some((item) => ['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE'].includes(item.type));
  const base = 650 + (hasSales ? 15 : 0) + (hasExpenses ? 15 : 0);
  return Math.min(900, base + (reconciled ? 35 : 0));
}

export function getCashFlowBars(transactions = []) {
  const today = new Date();
  const localDateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const series = Array.from({ length: 12 }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (11 - index));
    const key = localDateKey(day);
    return { date: key, inflow: 0, outflow: 0 };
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
    inHeight: Math.round((item.inflow / scaleMax) * 92),
    outHeight: Math.round((item.outflow / scaleMax) * 92),
  }));
}
