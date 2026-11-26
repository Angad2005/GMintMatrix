import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeterministicAnswer, calculateLedgerSummary, parseCsvTransactions } from '../src/finance.js';

const rows = [
  { type: 'sale', amount: 10000, status: 'received', party: 'Counter sales' },
  { type: 'sale', amount: 2000, status: 'due', party: 'Ramesh' },
  { type: 'purchase', amount: 3000, status: 'payable', party: 'Sharma Traders' },
  { type: 'expense', amount: 1500, status: 'paid', party: 'Electricity' },
];

test('server summary keeps due amounts separate from received and paid totals', () => {
  assert.deepEqual(calculateLedgerSummary(rows), {
    income: 10000, expenses: 1500, net: 8500, receivables: 2000, payables: 3000,
  });
});

test('copilot deterministic answer names receivables and does not claim bank receipt', () => {
  const answer = buildDeterministicAnswer('Who owes me money?', rows);
  assert.match(answer, /Ramesh/);
  assert.match(answer, /not verified bank receipts/);
});

test('backend CSV statement parser handles credit and debit columns', () => {
  const parsed = parseCsvTransactions('Date,Description,Debit,Credit\n2026-11-26,UPI receipt,,950\n2026-11-25,Stock purchase,400,');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].type, 'sale');
  assert.equal(parsed[0].amount, 950);
  assert.equal(parsed[1].type, 'purchase');
  assert.equal(parsed[1].amount, 400);
});
