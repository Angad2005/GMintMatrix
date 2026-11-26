import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSummary,
  demoTransactions,
  getCashFlowBars,
  isValidUpiId,
  parseCsvStatement,
  parseVoiceText,
  readinessScore,
  sampleVoiceText,
} from '../src/lib/finance.js';

test('Hinglish voice input creates distinct purchase and sale drafts', () => {
  const entries = parseVoiceText(sampleVoiceText);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map(({ type, amount, party, mode }) => ({ type, amount, party, mode })), [
    { type: 'purchase', amount: 5000, party: 'Sharma Traders', mode: 'Credit' },
    { type: 'sale', amount: 8000, party: 'Walk-in customers', mode: 'Cash' },
  ]);
});

test('summary separates received money from receivables and paid outflow from payables', () => {
  assert.deepEqual(calculateSummary(demoTransactions), {
    income: 26300,
    expenses: 14450,
    net: 11850,
    receivables: 2400,
    payables: 8200,
  });
});

test('readiness index returns 0 on empty ledger and updates after reconciliation', () => {
  assert.equal(readinessScore([], false), 0);
  assert.equal(readinessScore(demoTransactions, false), 680);
  assert.equal(readinessScore(demoTransactions, true), 715);
});

test('cash-flow chart series is derived from actual transaction dates', () => {
  const series = getCashFlowBars(demoTransactions);
  assert.equal(series.length, 12);
  assert.ok(series.some((day) => day.inflow > 0));
  assert.ok(series.some((day) => day.outflow > 0));
  assert.equal(series[series.length - 1].label, 'Today');
});

test('CSV statement parser extracts credit and debit UPI rows', () => {
  const csv = [
    'Date,Narration,Debit,Credit',
    '26/11/2026,UPI/CR/Rahul Kumar/okicici,,1250',
    '25/11/2026,UPI/DR/Metro Packaging,480,',
  ].join('\n');
  const rows = parseCsvStatement(csv, 'bank.csv');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].type, 'sale');
  assert.equal(rows[0].amount, 1250);
  assert.equal(rows[0].mode, 'UPI');
  assert.equal(rows[1].type, 'expense');
  assert.equal(rows[1].amount, 480);
});

test('UPI ID validator checks standard VPA format', () => {
  assert.equal(isValidUpiId('mystore@okaxis'), true);
  assert.equal(isValidUpiId('not-a-upi-id'), false);
});
