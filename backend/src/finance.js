const INCOME_TYPES = new Set(['sale', 'income', 'payment_received', 'SALE']);
const OUTFLOW_TYPES = new Set(['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE']);
const RECEIVABLE_STATUSES = new Set(['due', 'unpaid', 'receivable']);
const PAYABLE_STATUSES = new Set(['payable', 'pending_payment']);
const PAID_STATUSES = new Set(['paid', 'received', 'completed']);

export function calculateLedgerSummary(transactions = []) {
  const summary = transactions.reduce((summary, item) => {
    const amount = Number(item.amount || 0);
    const type = String(item.type || '');
    const status = String(item.status || '').toLowerCase();

    if (INCOME_TYPES.has(type) && !RECEIVABLE_STATUSES.has(status)) summary.income += amount;
    if (OUTFLOW_TYPES.has(type) && PAID_STATUSES.has(status)) summary.expenses += amount;
    if (RECEIVABLE_STATUSES.has(status)) summary.receivables += amount;
    if (PAYABLE_STATUSES.has(status)) summary.payables += amount;
    return summary;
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
