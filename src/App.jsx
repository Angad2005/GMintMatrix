import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, AudioLines, Bell, BookOpen,
  Building2, Camera, Check, CheckCircle2, ChevronDown, ChevronRight, CircleHelp,
  Clock3, Copy, Download, ExternalLink, FileCheck2, FileText, HandCoins, Headphones,
  Info, LayoutDashboard, Lightbulb, Link2, LoaderCircle, LockKeyhole, LogOut,
  MessageCircle, Mic, MoreHorizontal, Pencil, Plus, RefreshCw, Send, Settings,
  ShieldCheck, Sparkles, Trash2, TrendingUp, Upload, X, Zap,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  addDoc, collection, deleteDoc, doc, getDoc, onSnapshot, orderBy, query,
  serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { auth, db, firebaseEnabled, googleProvider, storage } from './lib/firebase';
import {
  calculateSummary, formatCompact, formatINR, getCashFlowBars,
  isValidUpiId, parseVoiceText, readinessScore,
} from './lib/finance';
import {
  askCopilot, fetchBackendHealth, parseDocument, parseTextWithAI, testBackendAI,
} from './services/ai';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'ledger', label: 'Khata', icon: BookOpen },
  { id: 'cashflow', label: 'Cash flow', icon: Activity },
  { id: 'credit', label: 'Credit readiness', icon: ShieldCheck },
  { id: 'copilot', label: 'GMM Copilot', icon: Sparkles },
];

const INITIAL_MESSAGES = [
  {
    role: 'assistant',
    text: 'Namaste! I am your GMM finance copilot. Once you add or import your transactions, ask me about recorded sales, supplier dues, customer receivables, or cash movement.',
  },
];

function loadLocalTransactions() {
  try {
    const saved = localStorage.getItem('gmm-ledger-transactions');
    return saved ? JSON.parse(saved) : [];
  } catch {
    return [];
  }
}

function moneyValue(value) {
  return Number(value || 0).toLocaleString('en-IN');
}

function initials(name = 'My Business') {
  const parts = String(name || 'MB').split(' ').filter(Boolean);
  if (!parts.length) return 'MB';
  return parts.slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function sourceTagLabel(source) {
  if (source === 'gemini-api') return 'GEMINI API · LEDGER GROUNDED';
  if (source === 'agy-cli') return 'ANTIGRAVITY CLI · LEDGER GROUNDED';
  if (source === 'gemini-cli') return 'GEMINI CLI · LEDGER GROUNDED';
  if (source === 'vertex' || source === 'gemini-enterprise-agent-platform') return 'VERTEX AI · LEDGER GROUNDED';
  if (source === 'deterministic-server') return 'SERVER LEDGER · DETERMINISTIC';
  if (source === 'deterministic-fallback') return 'SERVER FALLBACK · DETERMINISTIC';
  return 'LOCAL LEDGER · DETERMINISTIC';
}

function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [transactions, setTransactions] = useState(() => (firebaseEnabled ? [] : loadLocalTransactions()));
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(!firebaseEnabled);
  const [stagedEntries, setStagedEntries] = useState([]);
  const [editingDraft, setEditingDraft] = useState(null);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [voiceText, setVoiceText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [messages, setMessages] = useState(INITIAL_MESSAGES);
  const [agentTrace, setAgentTrace] = useState([
    { time: 'Now', agent: 'Workspace', detail: 'GMatrixMint live workspace initialized with zero dummy records.', status: 'complete' },
  ]);
  const [traceOpen, setTraceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [upiRequestTx, setUpiRequestTx] = useState(null);
  const [upiId, setUpiId] = useState(() => localStorage.getItem('gmm-upi-id') || '');
  const [toast, setToast] = useState('');
  const [reconciled, setReconciled] = useState(() => !firebaseEnabled && localStorage.getItem('gmm-reconciled') === 'true');
  const [businessName, setBusinessName] = useState(() => localStorage.getItem('gmm-business-name') || 'My Business');
  const [manualOpen, setManualOpen] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [backendStatus, setBackendStatus] = useState(null);
  const [aiTestState, setAiTestState] = useState({ testing: false, result: null });

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const chatEndRef = useRef(null);

  const summary = useMemo(() => calculateSummary(transactions), [transactions]);
  const score = readinessScore(transactions, reconciled);
  const isLocalOnly = !firebaseEnabled;

  async function refreshBackendHealth() {
    const status = await fetchBackendHealth();
    setBackendStatus(status);
    return status;
  }

  useEffect(() => {
    let active = true;
    let retryTimer;
    refreshBackendHealth().then((status) => {
      if (active && !status?.ok) {
        retryTimer = setTimeout(() => {
          if (active) refreshBackendHealth();
        }, 1500);
      }
    });
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  useEffect(() => {
    if (!firebaseEnabled || !auth) return undefined;
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!firebaseEnabled || !user || !db) return undefined;
    const txQuery = query(collection(db, 'users', user.uid, 'transactions'), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(txQuery, (snapshot) => {
      const rows = snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
      setTransactions(rows);
    }, (error) => notify(`Ledger sync failed: ${error.message}`));
    return unsubscribe;
  }, [user]);

  useEffect(() => {
    if (!firebaseEnabled || !user || !db) return;
    getDoc(doc(db, 'users', user.uid)).then((snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (data.upiId) setUpiId(data.upiId);
      if (data.businessName) setBusinessName(data.businessName);
      setReconciled(Boolean(data.sampleReconciled));
    }).catch((error) => notify(`Could not load business settings: ${error.message}`));
  }, [user]);

  useEffect(() => {
    if (!isLocalOnly) return;
    localStorage.setItem('gmm-ledger-transactions', JSON.stringify(transactions));
  }, [transactions, isLocalOnly]);

  useEffect(() => {
    localStorage.setItem('gmm-upi-id', upiId);
    localStorage.setItem('gmm-business-name', businessName);
    if (!firebaseEnabled) localStorage.setItem('gmm-reconciled', String(reconciled));
  }, [upiId, businessName, reconciled]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isAsking]);

  function notify(message) {
    setToast(message);
  }

  function addTrace(agent, detail, status = 'complete') {
    const now = new Date();
    const traceId = `TR-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setAgentTrace((current) => [
      { id: traceId, time: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }), agent, detail, status },
      ...current,
    ].slice(0, 25));
    return traceId;
  }

  function updateTrace(traceId, status, detail, agent) {
    const now = new Date();
    setAgentTrace((current) => current.map((item) => (item.id === traceId
      ? {
        ...item,
        ...(agent ? { agent } : {}),
        ...(detail ? { detail } : {}),
        status,
        time: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      }
      : item)));
  }

  async function handleGoogleSignIn() {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      notify(error.message || 'Google sign-in could not be completed.');
    }
  }

  async function handleSignOut() {
    if (auth) await signOut(auth);
  }

  async function saveTransaction(entry) {
    const { needsReview, id, ...cleanEntry } = entry;
    const normalized = {
      title: String(cleanEntry.title || 'Ledger entry').trim().slice(0, 160),
      party: String(cleanEntry.party || 'Unspecified party').trim().slice(0, 160),
      type: ['sale', 'purchase', 'expense'].includes(cleanEntry.type) ? cleanEntry.type : 'sale',
      category: String(cleanEntry.category || 'General').trim().slice(0, 80),
      amount: Number(cleanEntry.amount),
      mode: ['Cash', 'UPI', 'Bank', 'Credit'].includes(cleanEntry.mode) ? cleanEntry.mode : 'Cash',
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(cleanEntry.date || '')) ? cleanEntry.date : new Date().toISOString().slice(0, 10),
      status: ['received', 'due', 'payable', 'paid'].includes(cleanEntry.status) ? cleanEntry.status : 'received',
      source: String(cleanEntry.source || 'Manual entry').trim().slice(0, 180),
      ...(cleanEntry.documentPath ? { documentPath: String(cleanEntry.documentPath).slice(0, 500) } : {}),
    };

    if (firebaseEnabled && user && db) {
      const docRef = await addDoc(collection(db, 'users', user.uid, 'transactions'), {
        ...normalized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ...normalized, id: docRef.id };
    }
    return { ...normalized, id: `TX-${Date.now()}-${Math.floor(Math.random() * 1000)}`, createdAt: new Date().toISOString() };
  }

  async function updateExistingTransaction(updated) {
    const { id, createdAt, ...rest } = updated;
    const payload = {
      title: String(rest.title || 'Ledger entry').trim().slice(0, 160),
      party: String(rest.party || 'Unspecified party').trim().slice(0, 160),
      type: ['sale', 'purchase', 'expense'].includes(rest.type) ? rest.type : 'sale',
      category: String(rest.category || 'General').trim().slice(0, 80),
      amount: Number(rest.amount),
      mode: ['Cash', 'UPI', 'Bank', 'Credit'].includes(rest.mode) ? rest.mode : 'Cash',
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(rest.date || '')) ? rest.date : new Date().toISOString().slice(0, 10),
      status: ['received', 'due', 'payable', 'paid'].includes(rest.status) ? rest.status : 'received',
      source: String(rest.source || 'Manual entry').trim().slice(0, 180),
      ...(rest.documentPath ? { documentPath: String(rest.documentPath).slice(0, 500) } : {}),
    };
    try {
      if (firebaseEnabled && user && db) {
        await updateDoc(doc(db, 'users', user.uid, 'transactions', id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        setTransactions((current) => current.map((item) => (item.id === id ? { ...item, ...payload } : item)));
      }
      setEditingTransaction(null);
      addTrace('Ledger Agent', `Updated ${payload.title} (${formatINR(payload.amount)}).`, 'complete');
      notify('Transaction updated.');
    } catch (error) {
      notify(`Could not update transaction: ${error.message}`);
    }
  }

  async function settleTransaction(item) {
    const nextStatus = item.status === 'due' ? 'received' : 'paid';
    await updateExistingTransaction({ ...item, status: nextStatus });
  }

  async function deleteTransaction(item) {
    try {
      if (firebaseEnabled && user && db) {
        await deleteDoc(doc(db, 'users', user.uid, 'transactions', item.id));
      } else {
        setTransactions((current) => current.filter((row) => row.id !== item.id));
      }
      addTrace('Ledger Agent', `Removed ${item.title} (${formatINR(item.amount)}) from ledger.`, 'complete');
      notify('Entry removed from khata.');
    } catch (error) {
      notify(`Could not delete entry: ${error.message}`);
    }
  }

  async function approveEntry(entry) {
    try {
      const saved = await saveTransaction(entry);
      if (!firebaseEnabled) setTransactions((current) => [saved, ...current]);
      setStagedEntries((current) => current.filter((item) => item.id !== entry.id));
      addTrace('Ledger Agent', `Saved ${formatINR(entry.amount)} · ${entry.title} to your live ledger.`, 'complete');
      notify('Entry approved and added to your khata.');
    } catch (error) {
      notify(`Could not save entry: ${error.message}`);
    }
  }

  async function approveAllEntries() {
    const pending = [...stagedEntries];
    if (!pending.length) return;
    try {
      const savedItems = [];
      for (const entry of pending) {
        savedItems.push(await saveTransaction(entry));
      }
      if (!firebaseEnabled) setTransactions((current) => [...savedItems, ...current]);
      setStagedEntries([]);
      addTrace('Ledger Agent', `${pending.length} reviewed entries committed to your ledger.`, 'complete');
      notify(`${pending.length} entries added to your khata.`);
    } catch (error) {
      notify(`Some entries could not be saved: ${error.message}`);
    }
  }

  async function addManualEntry(entry) {
    try {
      const saved = await saveTransaction({
        ...entry,
        date: entry.date || new Date().toISOString().slice(0, 10),
        source: 'Manual entry',
      });
      if (!firebaseEnabled) setTransactions((current) => [saved, ...current]);
      setManualOpen(false);
      addTrace('Ledger Agent', `Added ${formatINR(entry.amount)} · ${entry.title}.`, 'complete');
      notify('Transaction added to your khata.');
    } catch (error) {
      notify(`Could not add transaction: ${error.message}`);
    }
  }

  function clearLocalWorkspace() {
    if (firebaseEnabled) return;
    setTransactions([]);
    setStagedEntries([]);
    setReconciled(false);
    setMessages(INITIAL_MESSAGES);
    setVoiceText('');
    localStorage.removeItem('gmm-ledger-transactions');
    localStorage.setItem('gmm-reconciled', 'false');
    addTrace('Workspace', 'Cleared all local ledger records.', 'complete');
    notify('Local ledger cleared.');
    setSettingsOpen(false);
  }

  function downloadLedgerCsv() {
    const columns = ['date', 'title', 'party', 'type', 'category', 'amount', 'mode', 'status', 'source'];
    const escapeCell = (value) => {
      const raw = String(value ?? '');
      const safe = /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = [columns.join(','), ...transactions.map((item) => columns.map((key) => escapeCell(item[key])).join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = 'gmm-khata-export.csv';
    link.click();
    URL.revokeObjectURL(href);
    addTrace('Export Agent', `Exported ${transactions.length} ledger record(s) as CSV.`, 'complete');
    notify('Khata CSV exported.');
  }

  async function processTextCapture(rawText, originLabel = 'Voice / Text') {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return;
    setVoiceText(trimmed);
    const traceId = addTrace('Ingestion Agent', `Extracting structured entries from ${originLabel} input...`, 'running');
    const result = await parseTextWithAI(trimmed);
    const entries = (result.entries || []).map((entry, idx) => ({
      ...entry,
      id: entry.id || `TXT-${Date.now()}-${idx}`,
      source: result.source === 'deterministic-parser' ? `${originLabel} parser` : `${originLabel} · ${result.source}`,
      needsReview: true,
    }));
    if (!entries.length) {
      const fallback = parseVoiceText(trimmed);
      if (!fallback.length) {
        updateTrace(traceId, 'error', 'Could not detect an amount or transaction in the input.');
        notify('No transaction amount detected. Try including an amount like ₹500 or Rs 1200.');
        return;
      }
      setStagedEntries((current) => [...fallback, ...current]);
      updateTrace(traceId, 'complete', `Parsed ${fallback.length} draft entry from ${originLabel}. Review before saving.`);
      setPasteModalOpen(false);
      setActiveTab('overview');
      notify(`${fallback.length} draft entry ready for review.`);
      return;
    }
    setStagedEntries((current) => [...entries, ...current]);
    updateTrace(traceId, 'complete', `Extracted ${entries.length} candidate row(s) via ${result.source}. Review before saving.`);
    setPasteModalOpen(false);
    setActiveTab('overview');
    notify(`${entries.length} draft ${entries.length === 1 ? 'entry' : 'entries'} ready for review.`);
  }

  function startVoiceCapture() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setPasteModalOpen(true);
      notify('Browser microphone speech API is unavailable here. Type or paste your note instead.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'hi-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => setIsListening(true);
    recognition.onend = () => setIsListening(false);
    recognition.onerror = () => {
      setIsListening(false);
      setPasteModalOpen(true);
      notify('Microphone capture stopped. You can type or paste your entry here.');
    };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      processTextCapture(transcript, 'Voice entry');
    };
    try {
      recognition.start();
    } catch {
      setIsListening(false);
      setPasteModalOpen(true);
    }
  }

  function resetFileInputs() {
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  async function handleFile(file) {
    if (!file) return;
    const extension = file.name.toLowerCase().split('.').pop();
    const allowedImageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    const allowed = allowedImageTypes.includes(file.type)
      || file.type === 'application/pdf'
      || file.type === 'text/csv'
      || file.type === 'text/plain'
      || (extension === 'csv' && ['application/vnd.ms-excel', 'application/octet-stream'].includes(file.type));
    if (!allowed) {
      notify('Choose a JPG, PNG, WEBP, HEIC, PDF, CSV or TXT file.');
      resetFileInputs();
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      notify('File is larger than the 15 MB upload limit.');
      resetFileInputs();
      return;
    }
    setIsUploading(true);
    const traceId = addTrace('Document Agent', `Uploading ${file.name} for live extraction...`, 'running');
    try {
      let storagePath = '';
      const normalizedContentType = extension === 'csv' ? 'text/csv' : file.type;
      if (firebaseEnabled && user && storage && normalizedContentType !== 'text/plain') {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const fileRef = ref(storage, `users/${user.uid}/documents/${Date.now()}-${safeName}`);
        await uploadBytes(fileRef, file, { contentType: normalizedContentType });
        storagePath = fileRef.fullPath;
        if (db) {
          await addDoc(collection(db, 'users', user.uid, 'documents'), {
            name: file.name,
            contentType: normalizedContentType,
            size: file.size,
            storagePath,
            createdAt: serverTimestamp(),
          });
        }
      }
      const parsed = await parseDocument(file);
      const mapped = (parsed.entries || []).map((entry, index) => ({
        ...entry,
        date: entry.date || new Date().toISOString().slice(0, 10),
        id: entry.id || `DOC-${Date.now()}-${index}`,
        source: `${file.name} · ${parsed.source || 'extracted'}`,
        needsReview: true,
        documentPath: storagePath,
      }));
      if (!mapped.length) {
        updateTrace(traceId, 'error', `No legible transactions were found in ${file.name}.`);
        notify(`No legible transactions found in ${file.name}.`);
      } else {
        setStagedEntries((current) => [...mapped, ...current]);
        updateTrace(traceId, 'complete', `Extracted ${mapped.length} transaction(s) from ${file.name} (${parsed.source}).`);
        setActiveTab('overview');
        notify(`${mapped.length} entries extracted from ${file.name}. Review before saving.`);
      }
    } catch (error) {
      updateTrace(traceId, 'error', `Extraction failed: ${error.message}`);
      notify(`Document processing failed: ${error.message}`);
    } finally {
      setIsUploading(false);
      resetFileInputs();
    }
  }

  function removeDraft(id) {
    setStagedEntries((current) => current.filter((entry) => entry.id !== id));
  }

  function saveDraftEdit(updatedEntry) {
    setStagedEntries((current) => current.map((entry) => (entry.id === updatedEntry.id ? { ...updatedEntry, needsReview: true } : entry)));
    setEditingDraft(null);
    addTrace('Ledger Agent', `Edited draft for ${updatedEntry.party} before approval.`, 'complete');
    notify('Draft updated. Approve to save to khata.');
  }

  function reconcileRecords() {
    if (!transactions.length) {
      notify('Add or import real transactions before marking records reconciled.');
      return;
    }
    setReconciled(true);
    if (firebaseEnabled && user && db) {
      setDoc(doc(db, 'users', user.uid), { sampleReconciled: true, updatedAt: serverTimestamp() }, { merge: true })
        .catch((error) => notify(`Could not save reconciliation state: ${error.message}`));
    }
    addTrace('Reconciliation Agent', `Marked ${transactions.length} ledger records as reviewed & reconciled.`, 'complete');
    notify('Ledger marked reconciled. Readiness index updated.');
  }

  async function sendCopilotQuestion(question = queryText) {
    const prompt = question.trim();
    if (!prompt || isAsking) return;
    setMessages((current) => [...current, { role: 'user', text: prompt }]);
    setQueryText('');
    setIsAsking(true);
    const traceId = addTrace('Copilot Gateway', 'Sending question + ledger context to backend AI...', 'running');
    try {
      const result = await askCopilot(prompt, transactions);
      setMessages((current) => [
        ...current,
        {
          role: 'assistant',
          text: result.answer || 'I could not prepare an answer from the available records.',
          source: result.source,
          model: result.model,
        },
      ]);
      const isFallback = result.source === 'deterministic-local';
      updateTrace(
        traceId,
        'complete',
        isFallback
          ? 'Backend API unavailable; handled via deterministic local ledger.'
          : `Processed copilot query (${sourceTagLabel(result.source)}).`,
      );
      (result.trace || []).forEach((step) => addTrace(step.agent, step.detail, step.status));
    } catch (error) {
      setMessages((current) => [...current, { role: 'assistant', text: `Could not reach copilot service: ${error.message}` }]);
      updateTrace(traceId, 'error', `AI endpoint error: ${error.message}`, 'GMM Copilot Backend');
    } finally {
      setIsAsking(false);
    }
  }

  function askFromOverview(promptText) {
    setActiveTab('copilot');
    sendCopilotQuestion(promptText);
  }

  async function handleTestAI() {
    setAiTestState({ testing: true, result: null });
    try {
      const res = await testBackendAI();
      setAiTestState({ testing: false, result: res });
      addTrace('AI Diagnostics', `Verified ${res.providerLabel} (${res.model}) in ${res.latencyMs}ms.`, 'complete');
      notify(`AI connected: ${res.providerLabel} (${res.latencyMs}ms)`);
      refreshBackendHealth();
    } catch (error) {
      setAiTestState({ testing: false, result: { ok: false, error: error.message } });
      addTrace('AI Diagnostics', `AI test failed: ${error.message}`, 'error');
      notify(`AI test failed: ${error.message}`);
    }
  }

  async function saveSettings() {
    const cleanUpiId = upiId.trim();
    if (cleanUpiId && !isValidUpiId(cleanUpiId)) {
      notify('Enter a valid UPI ID (e.g. yourstore@okaxis) or leave it blank.');
      return;
    }
    const cleanName = businessName.trim() || 'My Business';
    setBusinessName(cleanName);
    setUpiId(cleanUpiId);
    localStorage.setItem('gmm-upi-id', cleanUpiId);
    localStorage.setItem('gmm-business-name', cleanName);
    try {
      if (firebaseEnabled && user && db) {
        await setDoc(doc(db, 'users', user.uid), { upiId: cleanUpiId, businessName: cleanName, updatedAt: serverTimestamp() }, { merge: true });
      }
      setSettingsOpen(false);
      notify(firebaseEnabled ? 'Business settings saved to Firebase.' : 'Business settings saved locally.');
    } catch (error) {
      notify(`Could not save settings: ${error.message}`);
    }
  }

  function openReminder(transaction) {
    const upiNote = upiId.trim() ? ` You can pay via UPI ID: ${upiId.trim()}.` : '';
    const text = `Namaste ${transaction.party}, a gentle reminder from ${businessName}: ₹${moneyValue(transaction.amount)} is pending.${upiNote} Dhanyavaad.`;
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    addTrace('Collections Agent', `Prepared a WhatsApp reminder for ${transaction.party}.`, 'complete');
  }

  function openUpiRequest(transaction) {
    if (!upiId.trim()) {
      setSettingsOpen(true);
      notify('Add your business UPI ID in Settings to generate a UPI payment request.');
      return;
    }
    setUpiRequestTx(transaction);
  }

  function downloadCreditPack() {
    const pack = {
      product: 'GMatrixMint',
      acronym: 'General Money Manager',
      generatedAt: new Date().toISOString(),
      note: 'Ledger-derived financial information pack. Not a credit bureau score, loan approval, OCEN payload or Account Aggregator feed.',
      merchant: { name: businessName, upiId: upiId || null, mode: 'Dukaan' },
      summary,
      readinessIndex: score,
      transactions: transactions.map(({ id, title, party, type, amount, mode, date, status }) => ({ id, title, party, type, amount, mode, date, status })),
      missingEvidence: [
        ...(!reconciled ? ['Statement reconciliation not yet completed'] : []),
        ...(!transactions.some((item) => Boolean(item.documentPath)) ? ['Source invoice or bank statement upload'] : []),
      ],
    };
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = 'gmm-financial-readiness-pack.json';
    link.click();
    URL.revokeObjectURL(href);
    addTrace('Credit-readiness Agent', 'Exported financial readiness JSON pack from live ledger.', 'complete');
    notify('Financial information pack downloaded.');
  }

  if (firebaseEnabled && !authReady) {
    return <div className="loading-screen"><LoaderCircle className="spin" size={24} /><span>Connecting your secure workspace…</span></div>;
  }

  if (firebaseEnabled && !user) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="brand-wrap auth-brand"><BrandMark /><div className="brand-lockup"><span className="brand-word">GMatrix<span>Mint</span></span><small>GENERAL MONEY MANAGER</small></div></div>
          <div className="eyebrow">YOUR BUSINESS, IN SYNC</div>
          <h1>Your money.<br /><em>Finally in control.</em></h1>
          <p>Sign in to keep your live merchant khata, uploaded statements, and AI insights synced privately in your Firebase workspace.</p>
          <button className="primary-button full-button" onClick={handleGoogleSignIn}><Building2 size={17} /> Continue with Google</button>
          <div className="auth-foot"><LockKeyhole size={13} /> Records stay private in your Firebase account.</div>
        </div>
      </div>
    );
  }

  const aiReady = Boolean(backendStatus?.ok && backendStatus?.geminiEnterpriseConfigured);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-wrap"><BrandMark /><div className="brand-lockup"><span className="brand-word">GMatrix<span>Mint</span></span><small>GENERAL MONEY MANAGER</small></div></div>
        <button type="button" className="workspace-switcher" onClick={() => setSettingsOpen(true)} title="Edit business & UPI settings">
          <div className="store-avatar">{initials(businessName)}</div>
          <div className="workspace-copy"><strong>{businessName}</strong><small>{upiId || 'Configure UPI & store'}</small></div>
          <ChevronDown size={15} />
        </button>
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={`nav-item ${activeTab === item.id ? 'active' : ''}`} onClick={() => setActiveTab(item.id)}>
                <Icon size={18} strokeWidth={1.8} /><span>{item.label}</span>
                {item.id === 'ledger' && stagedEntries.length > 0 && <b className="nav-count">{stagedEntries.length}</b>}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <button type="button" className="help-card" onClick={() => setActiveTab('copilot')}>
            <div className="help-icon"><Headphones size={16} /></div>
            <div><strong>Need a hand?</strong><span>Ask your GMM Copilot.</span></div>
            <ChevronRight size={15} />
          </button>
          <button className="nav-item" onClick={() => setSettingsOpen(true)}><Settings size={18} /><span>Settings</span></button>
          <div className="profile-row">
            <div className="profile-avatar">{initials(user?.displayName || businessName)}</div>
            <div className="profile-copy"><strong>{user?.displayName || businessName}</strong><span>{user?.email || (aiReady ? backendStatus.aiProviderLabel : 'Local live workspace')}</span></div>
            {firebaseEnabled ? <button className="icon-button tiny" aria-label="Sign out" onClick={handleSignOut}><LogOut size={15} /></button> : <span className="live-dot" title="Local workspace active" />}
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{NAV_ITEMS.find((item) => item.id === activeTab)?.label || 'Overview'}</strong></div>
          <div className="topbar-actions">
            <span className={`environment-pill ${aiReady ? 'live' : 'local'}`}>
              <span />{aiReady ? `AI · ${backendStatus.aiProviderLabel?.toUpperCase()}` : firebaseEnabled ? 'FIREBASE LIVE' : 'LOCAL LIVE'}
            </span>
            <button className="icon-button notification-button" onClick={() => setTraceOpen(true)} aria-label="Open agent activity">
              <Bell size={18} />
              {agentTrace.some((t) => t.status === 'running' || t.status === 'error') && <i />}
            </button>
            <button className="top-avatar" onClick={() => setSettingsOpen(true)} title="Workspace settings">{initials(user?.displayName || businessName)}</button>
          </div>
        </header>

        <div className="page-content">
          {activeTab === 'overview' && <Overview
            transactions={transactions}
            summary={summary}
            score={score}
            reconciled={reconciled}
            stagedEntries={stagedEntries}
            voiceText={voiceText}
            onApprove={approveEntry}
            onEditDraft={setEditingDraft}
            onRemoveDraft={removeDraft}
            onApproveAll={approveAllEntries}
            onReconcile={reconcileRecords}
            onNavigate={setActiveTab}
            onAskQuick={askFromOverview}
            onReminder={openReminder}
            onUpi={openUpiRequest}
            onSettle={settleTransaction}
            onTrace={() => setTraceOpen(true)}
            onAddManual={() => setManualOpen(true)}
            onOpenPaste={() => setPasteModalOpen(true)}
            onUploadFile={() => fileInputRef.current?.click()}
            businessName={businessName}
            upiId={upiId}
            onOpenSettings={() => setSettingsOpen(true)}
            showAllActivity={showAllActivity}
            setShowAllActivity={setShowAllActivity}
            aiReady={aiReady}
            backendStatus={backendStatus}
          />}
          {activeTab === 'ledger' && <LedgerPage
            transactions={transactions}
            stagedEntries={stagedEntries}
            voiceText={voiceText}
            onApprove={approveEntry}
            onEdit={setEditingDraft}
            onRemove={removeDraft}
            onApproveAll={approveAllEntries}
            onReminder={openReminder}
            onUpi={openUpiRequest}
            onSettle={settleTransaction}
            onEditTx={setEditingTransaction}
            onDeleteTx={deleteTransaction}
            onAddManual={() => setManualOpen(true)}
            onOpenPaste={() => setPasteModalOpen(true)}
            onUploadFile={() => fileInputRef.current?.click()}
            onExport={downloadLedgerCsv}
          />}
          {activeTab === 'cashflow' && <CashFlowPage summary={summary} transactions={transactions} />}
          {activeTab === 'credit' && <CreditPage score={score} reconciled={reconciled} transactions={transactions} onReconcile={reconcileRecords} onDownload={downloadCreditPack} onAddManual={() => setManualOpen(true)} />}
          {activeTab === 'copilot' && <CopilotPage
            messages={messages}
            queryText={queryText}
            setQueryText={setQueryText}
            onAsk={sendCopilotQuestion}
            isAsking={isAsking}
            chatEndRef={chatEndRef}
            onTrace={() => setTraceOpen(true)}
            firebaseEnabled={firebaseEnabled}
            backendStatus={backendStatus}
            onTestAI={handleTestAI}
            aiTestState={aiTestState}
            transactionsCount={transactions.length}
          />}
        </div>

        {activeTab !== 'copilot' && <CaptureBar
          onMic={startVoiceCapture}
          isListening={isListening}
          onPaste={() => setPasteModalOpen(true)}
          onTakePhoto={() => cameraInputRef.current?.click()}
          onUploadFile={() => fileInputRef.current?.click()}
          isUploading={isUploading}
        />}
        <input
          ref={cameraInputRef}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
          capture="environment"
          onChange={(event) => handleFile(event.target.files?.[0])}
        />
        <input
          ref={fileInputRef}
          className="visually-hidden"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.csv,.txt"
          onChange={(event) => handleFile(event.target.files?.[0])}
        />
      </main>

      {traceOpen && <TraceDrawer trace={agentTrace} onClose={() => setTraceOpen(false)} />}
      {editingDraft && <EditEntryModal titleText="Edit draft entry" eyebrowText="REVIEW BEFORE SAVING" submitLabel="Save draft changes" entry={editingDraft} onSave={saveDraftEdit} onClose={() => setEditingDraft(null)} />}
      {editingTransaction && <EditEntryModal titleText="Edit khata entry" eyebrowText="UPDATE RECORD" submitLabel="Update transaction" entry={editingTransaction} onSave={updateExistingTransaction} onClose={() => setEditingTransaction(null)} />}
      {settingsOpen && <SettingsModal
        businessName={businessName}
        setBusinessName={setBusinessName}
        upiId={upiId}
        setUpiId={setUpiId}
        onSave={saveSettings}
        onClose={() => setSettingsOpen(false)}
        onClearLocal={clearLocalWorkspace}
        firebaseEnabled={firebaseEnabled}
        backendStatus={backendStatus}
        onTestAI={handleTestAI}
        aiTestState={aiTestState}
        transactionsCount={transactions.length}
      />}
      {manualOpen && <ManualEntryModal onSave={addManualEntry} onClose={() => setManualOpen(false)} />}
      {pasteModalOpen && <PasteTextModal onExtract={(text) => processTextCapture(text, 'UPI SMS / Note')} onClose={() => setPasteModalOpen(false)} />}
      {upiRequestTx && <UpiRequestModal transaction={upiRequestTx} upiId={upiId} businessName={businessName} onCopy={(msg) => notify(msg)} onWhatsApp={() => openReminder(upiRequestTx)} onClose={() => setUpiRequestTx(null)} />}
      {toast && <div className="toast"><CheckCircle2 size={17} />{toast}</div>}
    </div>
  );
}

function BrandMark() {
  return <div className="brand-mark" aria-label="GMatrixMint"><span>G</span><i /></div>;
}

function PageHeading({ eyebrow, title, subtitle, action }) {
  return (
    <div className="page-heading">
      <div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {action && <div className="heading-action">{action}</div>}
    </div>
  );
}

function StatCard({ label, value, change, icon: Icon, variant, detail }) {
  return (
    <div className="stat-card">
      <div className="stat-top"><span>{label}</span><div className={`stat-icon ${variant}`}><Icon size={17} /></div></div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot"><span className="stat-change"><TrendingUp size={13} />{change}</span><span>{detail}</span></div>
    </div>
  );
}

function Overview({
  transactions, summary, score, reconciled, stagedEntries, voiceText,
  onApprove, onEditDraft, onRemoveDraft, onApproveAll, onReconcile, onNavigate,
  onAskQuick, onReminder, onUpi, onSettle, onTrace, onAddManual, onOpenPaste, onUploadFile,
  businessName, upiId, onOpenSettings, showAllActivity, setShowAllActivity, aiReady, backendStatus,
}) {
  const activity = showAllActivity ? transactions : transactions.slice(0, 5);
  const bars = useMemo(() => getCashFlowBars(transactions, 12), [transactions]);
  const completenessPct = transactions.length === 0 ? 0 : reconciled ? 92 : Math.min(82, 45 + transactions.length * 6);

  return (
    <>
      <PageHeading
        eyebrow={new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase()}
        title={<>{new Date().getHours() < 12 ? 'Good morning.' : new Date().getHours() < 17 ? 'Good afternoon.' : 'Good evening.'} <em>{transactions.length ? 'Your business is in sync.' : 'Ready for live records.'}</em></>}
        subtitle={transactions.length ? `Live ledger overview for ${businessName} (${transactions.length} recorded entries).` : `No dummy data loaded. Add a transaction or import your UPI / bank statement for ${businessName}.`}
        action={
          <div className="overview-heading-actions">
            <button className="outline-button" onClick={onOpenPaste}><FileText size={15} /> Paste UPI SMS</button>
            <button className="primary-button" onClick={onAddManual}><Plus size={15} /> Add entry</button>
            <button className="outline-button" onClick={onTrace}><Activity size={16} /> Activity <span className="live-pulse" /></button>
          </div>
        }
      />

      {stagedEntries.length > 0 && <StagedReview entries={stagedEntries} voiceText={voiceText} onApprove={onApprove} onEdit={onEditDraft} onRemove={onRemoveDraft} onApproveAll={onApproveAll} />}

      {transactions.length === 0 && (
        <section className="onboarding-banner">
          <div className="onboarding-copy">
            <div className="eyebrow">START WITH LIVE DATA</div>
            <h2>Your ledger is clean and empty — import or record real transactions.</h2>
            <p>
              <strong>Note on UPI IDs:</strong> Entering your UPI ID ({upiId || 'in Settings'}) creates instant payment-collection links for customers,
              but Indian banking/NPCI rules do not allow any app to fetch your transaction history from a UPI ID alone. To load real UPI data,
              upload your GPay / PhonePe / Paytm / Bank statement (CSV, PDF, screenshot) or paste UPI SMS alerts.
            </p>
            <div className="onboarding-actions">
              <button className="primary-button" onClick={onUploadFile}><Upload size={15} /> Import UPI / Bank statement</button>
              <button className="outline-button" onClick={onOpenPaste}><FileText size={15} /> Paste UPI SMS / text</button>
              <button className="outline-button" onClick={onAddManual}><Plus size={15} /> Record manual entry</button>
              {!upiId && <button className="text-button" onClick={onOpenSettings}>Set Business UPI ID <ArrowRight size={14} /></button>}
            </div>
          </div>
        </section>
      )}

      <div className="stats-grid">
        <StatCard label="Money in" value={formatCompact(summary.income)} change="Live total" detail="Recorded sales" icon={ArrowDownLeft} variant="mint" />
        <StatCard label="Money out" value={formatCompact(summary.expenses)} change="Live total" detail="Purchases + expenses" icon={ArrowUpRight} variant="peach" />
        <StatCard label="To collect" value={formatCompact(summary.receivables)} change="Receivables" detail="Pending from customers" icon={HandCoins} variant="lavender" />
        <StatCard label="To pay" value={formatCompact(summary.payables)} change="Payables" detail="Due to suppliers" icon={Clock3} variant="yellow" />
      </div>

      <div className="overview-grid">
        <section className="panel cash-panel">
          <div className="panel-header">
            <div><div className="eyebrow">CASH FLOW OVERVIEW</div><h2>Money moving through your store</h2></div>
            <button className="period-select" onClick={() => onNavigate('cashflow')}>Last 12 days <ChevronRight size={14} /></button>
          </div>
          <div className="cash-total-row">
            <div><strong>{formatINR(summary.net)}</strong><span>Net recorded movement</span></div>
            <div className="legend"><span><i className="legend-in" />Money in</span><span><i className="legend-out" />Money out</span></div>
          </div>
          <CashChart bars={bars} />
          <div className="chart-footer">
            <span>{bars[0]?.label}</span>
            <span>{bars[3]?.label}</span>
            <span>{bars[6]?.label}</span>
            <span>{bars[9]?.label}</span>
            <span>{bars[bars.length - 1]?.label}</span>
          </div>
        </section>

        <section className="panel readiness-panel">
          <div className="panel-header">
            <div><div className="eyebrow">VYAPAR READINESS INDEX</div><h2>{transactions.length ? 'Your records are getting stronger' : 'Start building your trail'}</h2></div>
            <span className="info-dot" title="Derived from your live ledger completeness. Not a bureau credit score."><CircleHelp size={15} /></span>
          </div>
          <div className="score-wrap">
            <div className="score-ring" style={{ '--score': `${(score / 900) * 100}%` }}><div><strong>{score}</strong><span>of 900</span></div></div>
            <div className="score-copy">
              <span className="score-status"><i /> {transactions.length === 0 ? 'AWAITING RECORDS' : reconciled ? 'RECONCILED' : 'IN PROGRESS'}</span>
              <strong>{transactions.length === 0 ? 'Add entries to compute index.' : reconciled ? 'Ledger verified & reconciled.' : 'Verify entries against statements.'}</strong>
              <p>{transactions.length === 0 ? 'Import a statement or record sales and expenses to build your readiness trail.' : reconciled ? 'Your recorded transactions have been marked verified by you.' : 'Import your UPI/bank statement and verify entries to strengthen completeness.'}</p>
            </div>
          </div>
          <div className="score-progress">
            <div><span>Record completeness</span><strong>{completenessPct}%</strong></div>
            <div className="progress-track"><i style={{ width: `${completenessPct}%` }} /></div>
          </div>
          {transactions.length > 0 && (!reconciled
            ? <button className="text-button" onClick={onReconcile}>Verify & mark reconciled <ArrowRight size={15} /></button>
            : <span className="success-note"><CheckCircle2 size={14} /> Records verified</span>)}
          <div className="score-disclaimer">Ledger completeness indicator based only on your recorded data, not a bureau score.</div>
        </section>
      </div>

      <div className="lower-grid">
        <section className="panel activity-panel">
          <div className="panel-header"><div><div className="eyebrow">RECENT ACTIVITY</div><h2>Your latest entries</h2></div><button className="text-button" onClick={() => onNavigate('ledger')}>View khata <ArrowRight size={15} /></button></div>
          <TransactionList transactions={activity} compact onReminder={onReminder} onUpi={onUpi} onSettle={onSettle} onAddManual={onAddManual} />
          {transactions.length > 5 && <button className="show-more" onClick={() => setShowAllActivity((value) => !value)}>{showAllActivity ? 'Show less' : `Show all ${transactions.length} entries`} <ChevronDown size={14} /></button>}
        </section>

        <section className="panel copilot-teaser">
          <div className="copilot-top">
            <div className="ai-orb"><Sparkles size={19} /></div>
            <span className="ai-label">GMM INTELLIGENCE</span>
            <span className={`online-label ${aiReady ? '' : 'offline'}`}><i /> {aiReady ? (backendStatus.aiProvider?.toUpperCase() || 'LLM READY') : 'DETERMINISTIC'}</span>
          </div>
          <h2>Your numbers,<br /><em>without the headache.</em></h2>
          <p>{aiReady ? `Powered by ${backendStatus.aiProviderLabel}. Ask anything about your live ledger.` : 'Connect Gemini API Key or Antigravity CLI in backend/.env for live LLM answers.'}</p>
          <div className="suggestion-stack">
            <button onClick={() => onAskQuick('Can I pay my supplier dues from my current cash flow?')}>Can I pay my supplier dues? <ArrowUpRight size={14} /></button>
            <button onClick={() => onAskQuick('Who still owes me money?')}>Who still owes me money? <ArrowUpRight size={14} /></button>
          </div>
          <button className="dark-button full-button" onClick={() => onNavigate('copilot')}>Open GMM Copilot <ArrowRight size={16} /></button>
        </section>
      </div>
    </>
  );
}

function CashChart({ bars }) {
  const scaleMax = bars[0]?.scaleMax || 10000;
  return (
    <div className="chart-area">
      <div className="chart-y-labels">
        <span>{formatCompact(scaleMax)}</span>
        <span>{formatCompact((scaleMax * 2) / 3)}</span>
        <span>{formatCompact(scaleMax / 3)}</span>
        <span>₹0</span>
      </div>
      <div className="chart-plot">
        <div className="chart-grid-lines"><i /><i /><i /><i /></div>
        <div className="chart-bars">
          {bars.map((item) => (
            <div className="chart-bar-group" key={item.date} title={`${item.label} (${item.date}) — In: ${formatINR(item.inflow)}, Out: ${formatINR(item.outflow)}`}>
              <i className="bar-in" style={{ height: `${item.inHeight}%` }} />
              <i className="bar-out" style={{ height: `${item.outHeight}%` }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function StagedReview({ entries, voiceText, onApprove, onEdit, onRemove, onApproveAll }) {
  return (
    <section className="staged-panel">
      <div className="staged-heading">
        <div className="staged-title">
          <div className="staged-icon"><Sparkles size={17} /></div>
          <div>
            <strong>Ready for your review ({entries.length})</strong>
            <span>Extracted candidates wait here until you approve them into your khata.</span>
          </div>
        </div>
        <button className="primary-button small" onClick={onApproveAll}><Check size={15} /> Approve all</button>
      </div>
      {voiceText && entries.some((entry) => String(entry.source || '').includes('Voice') || String(entry.source || '').includes('SMS')) && (
        <div className="heard-text"><AudioLines size={13} /><span>CAPTURED</span><p>{voiceText}</p></div>
      )}
      <div className="staged-list">
        {entries.map((entry) => (
          <div className="staged-entry" key={entry.id}>
            <div className={`entry-type-icon ${entry.type === 'sale' ? 'positive' : 'negative'}`}>
              {entry.type === 'sale' ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
            </div>
            <div className="staged-entry-copy">
              <strong>{entry.title}</strong>
              <span>{entry.party} · {entry.mode} · {entry.date} · {entry.source}</span>
            </div>
            <strong className="staged-amount">{formatINR(entry.amount)}</strong>
            <button className="edit-mini" onClick={() => onEdit(entry)} title="Edit draft"><Pencil size={13} /></button>
            <button className="approve-mini" onClick={() => onApprove(entry)} title="Approve & save"><Check size={15} /></button>
            <button className="reject-mini" onClick={() => onRemove(entry.id)} title="Discard"><X size={15} /></button>
          </div>
        ))}
      </div>
      <div className="staged-foot"><ShieldCheck size={14} /> Verify party, amount, date and payment mode before approving.</div>
    </section>
  );
}

function TransactionList({ transactions, compact = false, onReminder, onUpi, onSettle, onAddManual }) {
  if (!transactions.length) {
    return (
      <div className="empty-state">
        <BookOpen size={24} />
        <strong>No ledger entries yet</strong>
        <span>Record a transaction or upload a UPI / bank statement to see live activity.</span>
        {onAddManual && <button className="outline-button small" onClick={onAddManual}><Plus size={14} /> Add first entry</button>}
      </div>
    );
  }
  return (
    <div className={`transaction-list ${compact ? 'compact' : ''}`}>
      {transactions.map((item) => {
        const isIncome = ['sale', 'income', 'payment_received', 'SALE'].includes(item.type);
        const isPending = item.status === 'due' || item.status === 'payable';
        return (
          <div className="transaction-row" key={item.id}>
            <div className={`transaction-icon ${isIncome ? 'income' : 'expense'}`}>{isIncome ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}</div>
            <div className="transaction-info">
              <strong>{item.title || item.category || 'Ledger entry'}</strong>
              <span>{item.party || 'Unspecified party'} <i>·</i> {item.date || 'Today'} <i>·</i> {item.source || item.mode || 'Manual entry'}</span>
            </div>
            <div className="transaction-amount">
              <strong className={isIncome ? 'income-text' : ''}>{isIncome ? '+' : '−'}{formatINR(item.amount)}</strong>
              <span className={isPending ? 'pending-text' : ''}>{item.mode} · {item.status || 'Recorded'}</span>
            </div>
            {isPending && (
              <div className="row-actions">
                {onSettle && <button onClick={() => onSettle(item)} title={item.status === 'due' ? 'Mark payment received' : 'Mark bill paid'}><Check size={15} /></button>}
                {item.status === 'due' && onReminder && <button onClick={() => onReminder(item)} title="WhatsApp reminder"><MessageCircle size={15} /></button>}
                {item.status === 'due' && onUpi && <button onClick={() => onUpi(item)} title="UPI payment request"><Link2 size={15} /></button>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function LedgerPage({
  transactions, stagedEntries, voiceText, onApprove, onEdit, onRemove, onApproveAll,
  onReminder, onUpi, onSettle, onEditTx, onDeleteTx, onAddManual, onOpenPaste, onUploadFile, onExport,
}) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const filtered = transactions.filter((item) => {
    const isIncome = ['sale', 'income', 'payment_received', 'SALE'].includes(item.type);
    const isPending = item.status === 'due' || item.status === 'payable';
    const matchesType = filter === 'all'
      || (filter === 'income' && isIncome)
      || (filter === 'outflow' && !isIncome)
      || (filter === 'pending' && isPending);
    const haystack = `${item.title || ''} ${item.party || ''} ${item.category || ''} ${item.source || ''} ${item.mode || ''}`.toLowerCase();
    return matchesType && haystack.includes(search.toLowerCase().trim());
  });

  return (
    <>
      <PageHeading
        eyebrow="THE DIGITAL BAHI-KHATA"
        title={<>Your khata, <em>all caught up.</em></>}
        subtitle="Every live sale, purchase, expense and UPI entry with full edit and settlement controls."
        action={
          <div className="ledger-heading-actions">
            <button className="outline-button" onClick={onUploadFile}><Upload size={15} /> Import CSV/PDF</button>
            <button className="outline-button" onClick={onOpenPaste}><FileText size={15} /> Paste SMS</button>
            <button className="outline-button" onClick={onExport} disabled={!transactions.length}><Download size={15} /> Export CSV</button>
            <button className="primary-button" onClick={onAddManual}><Plus size={15} /> Add entry</button>
          </div>
        }
      />
      {stagedEntries.length > 0 && <StagedReview entries={stagedEntries} voiceText={voiceText} onApprove={onApprove} onEdit={onEdit} onRemove={onRemove} onApproveAll={onApproveAll} />}
      <section className="panel ledger-panel">
        <div className="panel-header ledger-toolbar">
          <div><div className="eyebrow">TRANSACTION REGISTER</div><h2>{transactions.length} recorded {transactions.length === 1 ? 'entry' : 'entries'}</h2></div>
          <input className="ledger-search" aria-label="Search khata" placeholder="Search party, title or mode…" value={search} onChange={(event) => setSearch(event.target.value)} />
          <div className="filter-pills">
            <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>All</button>
            <button className={filter === 'income' ? 'selected' : ''} onClick={() => setFilter('income')}>Money in</button>
            <button className={filter === 'outflow' ? 'selected' : ''} onClick={() => setFilter('outflow')}>Money out</button>
            <button className={filter === 'pending' ? 'selected' : ''} onClick={() => setFilter('pending')}>Dues</button>
          </div>
        </div>
        <div className="ledger-table-head">
          <span>TRANSACTION</span><span>DATE</span><span>PAYMENT</span><span>AMOUNT</span><span>STATUS</span><span>ACTIONS</span>
        </div>
        <div className="ledger-table">
          {filtered.length ? filtered.map((item) => {
            const income = ['sale', 'income', 'payment_received', 'SALE'].includes(item.type);
            const isPending = item.status === 'due' || item.status === 'payable';
            return (
              <div className="ledger-table-row" key={item.id}>
                <div className="ledger-name">
                  <div className={`transaction-icon ${income ? 'income' : 'expense'}`}>{income ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</div>
                  <div><strong>{item.title || item.category}</strong><span>{item.party} · {item.source || 'Manual entry'}</span></div>
                </div>
                <span className="table-date">{item.date || 'Today'}</span>
                <span className="table-mode">{item.mode || '—'}</span>
                <strong className={income ? 'income-text' : ''}>{income ? '+' : '−'}{formatINR(item.amount)}</strong>
                <span><em className={`status-pill ${isPending ? 'pending' : 'paid'}`}>{item.status || 'Recorded'}</em></span>
                <div className="row-actions">
                  {isPending && <button onClick={() => onSettle(item)} title={item.status === 'due' ? 'Mark received' : 'Mark paid'}><Check size={14} /></button>}
                  {item.status === 'due' && <button onClick={() => onReminder(item)} title="WhatsApp reminder"><MessageCircle size={14} /></button>}
                  {item.status === 'due' && <button onClick={() => onUpi(item)} title="UPI payment link"><Link2 size={14} /></button>}
                  <button onClick={() => onEditTx(item)} title="Edit entry"><Pencil size={14} /></button>
                  <button className="danger-icon" onClick={() => onDeleteTx(item)} title="Delete entry"><Trash2 size={14} /></button>
                </div>
              </div>
            );
          }) : (
            <div className="empty-state">
              <BookOpen size={22} />
              <strong>{transactions.length ? 'No matching entries' : 'Your khata is empty'}</strong>
              <span>{transactions.length ? 'Try another search term or filter.' : 'Add an entry manually or import a CSV/PDF/image statement.'}</span>
            </div>
          )}
        </div>
      </section>
      <div className="ledger-note"><ShieldCheck size={16} /><span>Extracted drafts always wait for your approval before entering your live khata.</span></div>
    </>
  );
}

function CashFlowPage({ summary, transactions }) {
  const [days, setDays] = useState(12);
  const bars = useMemo(() => getCashFlowBars(transactions, days), [transactions, days]);
  const margin = summary.income ? Math.round((summary.net / summary.income) * 100) : 0;
  const labelIndices = days === 7 ? [0, 2, 4, 6] : days === 12 ? [0, 3, 6, 9, 11] : [0, 7, 14, 21, 29];

  return (
    <>
      <PageHeading
        eyebrow="SEE WHAT'S MOVING"
        title={<>Cash flow, <em>without guesswork.</em></>}
        subtitle="Computed deterministically from your live recorded inflows and outflows."
        action={
          <div className="filter-pills">
            {[7, 12, 30].map((d) => (
              <button key={d} className={days === d ? 'selected' : ''} onClick={() => setDays(d)}>{d} days</button>
            ))}
          </div>
        }
      />
      <div className="stats-grid three-stats">
        <StatCard label="Recorded inflow" value={formatCompact(summary.income)} change="Live sales" detail="Money received" icon={ArrowDownLeft} variant="mint" />
        <StatCard label="Recorded outflow" value={formatCompact(summary.expenses)} change="Purchases + expenses" detail="Money paid out" icon={ArrowUpRight} variant="peach" />
        <StatCard label="Net movement" value={formatCompact(summary.net)} change={`${margin}% margin`} detail="Recorded net flow" icon={Activity} variant="lavender" />
      </div>
      <section className="panel wide-chart-panel">
        <div className="panel-header">
          <div><div className="eyebrow">CASH MOVEMENT</div><h2>Daily inflow vs outflow</h2></div>
          <span className="muted-pill">Last {days} days · live ledger</span>
        </div>
        <div className="large-chart">
          <div className="large-chart-y">
            <span>{formatCompact(bars[0]?.scaleMax || 10000)}</span>
            <span>{formatCompact(((bars[0]?.scaleMax || 10000) * 2) / 3)}</span>
            <span>{formatCompact((bars[0]?.scaleMax || 10000) / 3)}</span>
            <span>₹0</span>
          </div>
          <div className="large-chart-grid">
            <i /><i /><i /><i />
            <div className="large-bars">
              {bars.map((item) => (
                <div className="large-bar-set" key={item.date} title={`${item.label} (${item.date}) — In: ${formatINR(item.inflow)}, Out: ${formatINR(item.outflow)}`}>
                  <div className="large-in" style={{ height: `${item.inHeight}%` }} />
                  <div className="large-out" style={{ height: `${item.outHeight}%` }} />
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="chart-footer">
          {labelIndices.map((idx) => <span key={idx}>{bars[idx]?.label || ''}</span>)}
        </div>
      </section>
      <div className="lower-grid cash-lower">
        <section className="panel">
          <div className="panel-header"><div><div className="eyebrow">NEXT ACTIONS</div><h2>Keep an eye on these</h2></div></div>
          <div className="action-list">
            <div className="action-row"><div className="action-bubble warning"><Clock3 size={17} /></div><div><strong>{formatINR(summary.receivables)} to collect</strong><span>Customer payments marked as due</span></div><span className="action-tag">FOLLOW UP</span></div>
            <div className="action-row"><div className="action-bubble peach"><ArrowUpRight size={17} /></div><div><strong>{formatINR(summary.payables)} to pay</strong><span>Supplier balances marked payable</span></div><span className="action-tag">PLAN</span></div>
            <div className="action-row"><div className="action-bubble mint"><FileCheck2 size={17} /></div><div><strong>{transactions.length} live records</strong><span>All totals update immediately as you approve entries</span></div><span className="action-tag">RECORDS</span></div>
          </div>
        </section>
        <section className="panel insight-panel">
          <div className="insight-kicker"><Lightbulb size={16} /> GMM INSIGHT</div>
          <h2>{summary.receivables > 0 ? 'Collect receivables to strengthen your cash buffer.' : 'Protect your working-capital buffer.'}</h2>
          <p>{transactions.length ? `You currently have ${formatINR(summary.receivables)} in customer receivables and ${formatINR(summary.payables)} in supplier payables alongside ${formatINR(summary.net)} net recorded movement.` : 'Add or import transactions to generate live cash-flow alerts and buffer insights.'}</p>
          <div className="insight-foot"><Sparkles size={14} /> Computed from your live ledger · Not financial advice</div>
        </section>
      </div>
    </>
  );
}

function CreditPage({ score, reconciled, transactions, onReconcile, onDownload, onAddManual }) {
  const summary = calculateSummary(transactions);
  const checks = [
    { label: 'Business income recorded', ready: transactions.some((item) => ['sale', 'SALE', 'income'].includes(item.type)), description: 'Sales and receipts in your live khata' },
    { label: 'Business expenses recorded', ready: transactions.some((item) => ['expense', 'purchase', 'EXPENSE'].includes(item.type)), description: 'Purchases and operating costs' },
    { label: 'Records verified & reconciled', ready: reconciled && transactions.length > 0, description: 'Confirmed against your UPI or bank statements' },
    { label: 'Source documents attached', ready: transactions.some((item) => Boolean(item.documentPath) || String(item.source || '').includes('.csv') || String(item.source || '').includes('.pdf')), description: 'Entries linked to uploaded invoices or statements' },
  ];
  return (
    <>
      <PageHeading
        eyebrow="MAKE YOUR BUSINESS VISIBLE"
        title={<>A stronger trail. <em>More financial clarity.</em></>}
        subtitle="Organise your live bookkeeping trail into an exportable readiness snapshot."
        action={<button className="primary-button" onClick={onDownload} disabled={!transactions.length}><Download size={16} /> Download data pack</button>}
      />
      <div className="credit-hero-grid">
        <section className="panel credit-score-card">
          <div className="eyebrow">VYAPAR READINESS INDEX</div>
          <div className="credit-score-content">
            <div className="score-ring large" style={{ '--score': `${(score / 900) * 100}%` }}><div><strong>{score}</strong><span>/ 900</span></div></div>
            <div className="credit-score-copy">
              <span className="score-status"><i /> {transactions.length === 0 ? 'NO DATA YET' : reconciled ? 'RECORDS VERIFIED' : 'RECORDS IN PROGRESS'}</span>
              <h2>{transactions.length === 0 ? 'Add transactions to measure readiness.' : reconciled ? 'Your ledger trail is verified.' : 'Verify your records against statements.'}</h2>
              <p>GMM measures how complete and consistent your live bookkeeping records are. It is not a bureau credit score or loan decision.</p>
              <div className="score-delta">
                <TrendingUp size={15} />
                {transactions.length === 0 ? 'Record sales & expenses to begin' : reconciled ? '+35 readiness points from verified reconciliation' : 'Verify & reconcile records for +35 completeness points'}
              </div>
            </div>
          </div>
          <div className="credit-footnote"><LockKeyhole size={13} /> Your data stays in your workspace. Export only when you choose.</div>
        </section>
        <section className="panel credit-summary-card">
          <div className="eyebrow">FINANCIAL SNAPSHOT</div>
          <h2>What your ledger says</h2>
          <div className="credit-summary-lines">
            <div><span>Recorded income</span><strong>{formatINR(summary.income)}</strong></div>
            <div><span>Recorded outflow</span><strong>{formatINR(summary.expenses)}</strong></div>
            <div><span>Customer receivables</span><strong>{formatINR(summary.receivables)}</strong></div>
            <div><span>Supplier payables</span><strong>{formatINR(summary.payables)}</strong></div>
          </div>
          <span className="muted-note">Calculated from {transactions.length} live ledger records</span>
        </section>
      </div>
      <section className="panel readiness-checklist">
        <div className="panel-header">
          <div><div className="eyebrow">DOCUMENT & RECORD CHECKLIST</div><h2>Bookkeeping completeness</h2></div>
          <span className="checklist-count">{checks.filter((item) => item.ready).length} of {checks.length} complete</span>
        </div>
        <div className="checklist-items">
          {checks.map((item) => (
            <div className="checklist-item" key={item.label}>
              <div className={`check-state ${item.ready ? 'done' : ''}`}>{item.ready ? <Check size={15} /> : <span />}</div>
              <div><strong>{item.label}</strong><span>{item.description}</span></div>
              <em>{item.ready ? 'DONE' : 'TO DO'}</em>
            </div>
          ))}
        </div>
        {transactions.length === 0
          ? <button className="primary-button" onClick={onAddManual}><Plus size={15} /> Add first transaction</button>
          : !reconciled && <button className="primary-button" onClick={onReconcile}><RefreshCw size={15} /> Verify & mark reconciled</button>}
      </section>
      <div className="disclaimer-card"><ShieldCheck size={17} /><div><strong>Important: what this report is — and isn't</strong><p>This readiness index reflects the completeness of your recorded khata entries. It is not a CIBIL/bureau score, loan approval, OCEN payload or regulated Account Aggregator feed.</p></div></div>
    </>
  );
}

function CopilotPage({
  messages, queryText, setQueryText, onAsk, isAsking, chatEndRef, onTrace,
  firebaseEnabled, backendStatus, onTestAI, aiTestState, transactionsCount,
}) {
  const apiOnline = Boolean(backendStatus?.ok);
  const aiReady = Boolean(apiOnline && backendStatus?.geminiEnterpriseConfigured);
  const activeLabel = aiReady ? backendStatus.aiProviderLabel : apiOnline ? 'Deterministic Server' : 'Offline Fallback';

  return (
    <>
      <PageHeading
        eyebrow="YOUR BUSINESS COPILOT"
        title={<>Meet your AI <em>finance copilot.</em></>}
        subtitle={`Grounded in your ${transactionsCount} live ledger records. Arithmetic always runs in deterministic server code.`}
        action={
          <div className="overview-heading-actions">
            {apiOnline && (
              <button className="outline-button" onClick={onTestAI} disabled={aiTestState.testing}>
                {aiTestState.testing ? <LoaderCircle size={14} className="spin" /> : <Zap size={14} />}
                {aiTestState.testing ? 'Testing LLM…' : 'Test LLM'}
              </button>
            )}
            <button className="outline-button" onClick={onTrace}><Activity size={15} /> Activity trace</button>
          </div>
        }
      />
      <div className="copilot-layout">
        <section className="panel chat-panel">
          <div className="chat-header">
            <div className="ai-orb"><Sparkles size={18} /></div>
            <div>
              <strong>GMM assistant</strong>
              <span><i className={aiReady ? '' : 'warn'} /> {activeLabel}{backendStatus?.model ? ` · ${backendStatus.model}` : ''}</span>
            </div>
            <button className="icon-button" onClick={onTrace} title="Agent activity"><MoreHorizontal size={19} /></button>
          </div>
          <div className="chat-messages">
            {messages.map((message, index) => (
              <div className={`chat-message ${message.role}`} key={index}>
                <div className="chat-avatar">{message.role === 'assistant' ? <Sparkles size={15} /> : 'ME'}</div>
                <div className="chat-bubble">
                  <p className="multiline-text">{message.text}</p>
                  {message.source && <span className="demo-answer-tag">{sourceTagLabel(message.source)}{message.model ? ` · ${message.model}` : ''}</span>}
                </div>
              </div>
            ))}
            {isAsking && <div className="chat-message assistant"><div className="chat-avatar"><Sparkles size={15} /></div><div className="chat-bubble typing"><i /><i /><i /></div></div>}
            <div ref={chatEndRef} />
          </div>
          <div className="chat-suggestions">
            <button onClick={() => onAsk('Who still owes me money?')}>Who still owes me money?</button>
            <button onClick={() => onAsk('How much do I owe suppliers?')}>Supplier dues</button>
            <button onClick={() => onAsk('Summarize my cash flow and net movement')}>Cash flow summary</button>
          </div>
          <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); onAsk(); }}>
            <input value={queryText} onChange={(event) => setQueryText(event.target.value)} placeholder="Ask in English or Hinglish about your live khata…" />
            <button type="submit" disabled={!queryText.trim() || isAsking}><Send size={17} /></button>
          </form>
          <div className="chat-privacy"><LockKeyhole size={12} /> Grounded in your workspace records. Verify before financial action.</div>
        </section>

        <aside className="copilot-side">
          <div className="panel copilot-capabilities">
            <div className="eyebrow">WHAT GMM CAN HELP WITH</div>
            <div className="capability-row"><div className="capability-icon mint"><HandCoins size={16} /></div><div><strong>Collections & dues</strong><span>Track customer receivables and prepare reminders</span></div></div>
            <div className="capability-row"><div className="capability-icon peach"><Activity size={16} /></div><div><strong>Cash flow</strong><span>Explain inflows, outflows, and net movement</span></div></div>
            <div className="capability-row"><div className="capability-icon lavender"><FileCheck2 size={16} /></div><div><strong>Statement extraction</strong><span>Turn CSVs, PDFs, photos & UPI SMS into khata entries</span></div></div>
            <div className="capability-row"><div className="capability-icon yellow"><Lightbulb size={16} /></div><div><strong>Plain-language Q&A</strong><span>Ask questions in English or natural Hinglish</span></div></div>
          </div>

          <div className="panel service-map">
            <div className="eyebrow">LIVE INFRASTRUCTURE</div>
            <div className="service-row">
              <span className="service-icon firebase">F</span>
              <div><strong>Firebase Auth + Firestore</strong><span>{firebaseEnabled ? 'Connected to gmintmatrix' : 'Local browser storage active'}</span></div>
              <i className={firebaseEnabled ? 'connected' : 'planned'}>{firebaseEnabled ? 'LIVE' : 'LOCAL'}</i>
            </div>
            <div className="service-row">
              <span className="service-icon cloudrun"><Zap size={14} /></span>
              <div><strong>Local / Cloud Backend API</strong><span>{apiOnline ? 'Reachable on /api' : 'Start with npm run dev:api'}</span></div>
              <i className={apiOnline ? 'connected' : 'planned'}>{apiOnline ? 'ONLINE' : 'OFFLINE'}</i>
            </div>
            <div className="service-row">
              <span className="service-icon gemini"><Sparkles size={14} /></span>
              <div>
                <strong>LLM Provider</strong>
                <span>{aiReady ? `${backendStatus.aiProviderLabel}${backendStatus.model ? ` · ${backendStatus.model}` : ''}` : 'Set GEMINI_API_KEY or ENABLE_LOCAL_CLI_LLM in backend/.env'}</span>
              </div>
              <i className={aiReady ? 'connected' : 'planned'}>{aiReady ? 'READY' : 'SETUP'}</i>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

function CaptureBar({ onMic, isListening, onPaste, onTakePhoto, onUploadFile, isUploading }) {
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const scanMenuRef = useRef(null);

  useEffect(() => {
    if (!scanMenuOpen) return undefined;
    function closeOnOutsideClick(event) {
      if (!scanMenuRef.current?.contains(event.target)) setScanMenuOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key === 'Escape') setScanMenuOpen(false);
    }
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [scanMenuOpen]);

  return (
    <div className="capture-dock">
      <div className="capture-prompt">
        <div className="capture-spark"><AudioLines size={17} /></div>
        <div><strong>Capture live transactions</strong><span>Speak Hinglish/English, paste UPI SMS alerts, or upload a statement.</span></div>
      </div>
      <div className="capture-actions">
        <button className={`mic-button ${isListening ? 'listening' : ''}`} onClick={onMic}><Mic size={17} />{isListening ? 'Listening…' : 'Speak entry'}</button>
        <button className="sample-button" onClick={onPaste} title="Paste UPI SMS or type transaction"><FileText size={16} /><span>Paste SMS / Note</span></button>
        <div className="scan-action-wrap" ref={scanMenuRef}>
          <button className="camera-button" onClick={() => setScanMenuOpen((open) => !open)} disabled={isUploading} aria-haspopup="menu" aria-expanded={scanMenuOpen}>
            {isUploading ? <LoaderCircle size={17} className="spin" /> : <Camera size={17} />}
            {isUploading ? 'Extracting…' : <>Import file <ChevronDown size={14} /></>}
          </button>
          {scanMenuOpen && !isUploading && (
            <div className="scan-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setScanMenuOpen(false); onTakePhoto(); }}><Camera size={15} />Scan bill / photo</button>
              <button type="button" role="menuitem" onClick={() => { setScanMenuOpen(false); onUploadFile(); }}><Upload size={15} />Upload CSV / PDF / Image</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PasteTextModal({ onExtract, onClose }) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  async function handleSubmit(event) {
    event.preventDefault();
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onExtract(text);
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="settings-modal edit-modal" onSubmit={handleSubmit}>
        <div className="modal-heading">
          <div><div className="eyebrow">LIVE TEXT & UPI SMS INGESTION</div><h2>Paste UPI SMS or transaction note</h2></div>
          <button type="button" className="icon-button" onClick={onClose}><X size={19} /></button>
        </div>
        <label className="form-label">UPI BANK SMS, WHATSAPP ORDER OR HINGLISH NOTE</label>
        <textarea
          className="form-textarea"
          rows={5}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Example:&#10;Rs 1,250.00 credited to a/c XX4321 by UPI from Rahul Sharma Ref 433102&#10;Paid ₹480 to Metro Packaging via UPI"
        />
        <p className="form-hint">Uses your configured Gemini / CLI backend when running, or the local parser. Extracted rows open in your review queue before saving.</p>
        <div className="modal-actions">
          <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit" disabled={!text.trim() || submitting}>
            {submitting ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />}
            {submitting ? 'Extracting…' : 'Extract entries'}
          </button>
        </div>
      </form>
    </div>
  );
}

function UpiRequestModal({ transaction, upiId, businessName, onCopy, onWhatsApp, onClose }) {
  const upiUri = `upi://pay?pa=${encodeURIComponent(upiId.trim())}&pn=${encodeURIComponent(businessName)}&am=${Number(transaction.amount)}&cu=INR&tn=${encodeURIComponent(`Payment from ${transaction.party}`)}`;
  function copyText(value, label) {
    navigator.clipboard?.writeText(value);
    onCopy(`${label} copied to clipboard.`);
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="settings-modal">
        <div className="modal-heading">
          <div><div className="eyebrow">UPI COLLECT LINK</div><h2>Request {formatINR(transaction.amount)}</h2></div>
          <button type="button" className="icon-button" onClick={onClose}><X size={19} /></button>
        </div>
        <div className="upi-card">
          <div className="upi-row"><span>Customer</span><strong>{transaction.party}</strong></div>
          <div className="upi-row"><span>Payee VPA</span><strong>{upiId}</strong></div>
          <div className="upi-row"><span>Amount</span><strong>{formatINR(transaction.amount)}</strong></div>
        </div>
        <p className="form-hint">On mobile, "Open UPI app" launches GPay / PhonePe / Paytm directly. On desktop, copy the payment link or send a WhatsApp reminder.</p>
        <div className="modal-actions wrap-actions">
          <button type="button" className="outline-button" onClick={() => copyText(upiUri, 'UPI link')}><Copy size={14} /> Copy UPI link</button>
          <button type="button" className="outline-button" onClick={onWhatsApp}><MessageCircle size={14} /> WhatsApp reminder</button>
          <a className="primary-button link-button" href={upiUri}><ExternalLink size={14} /> Open UPI app</a>
        </div>
      </div>
    </div>
  );
}

function ManualEntryModal({ onSave, onClose }) {
  const [title, setTitle] = useState('');
  const [party, setParty] = useState('');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState('sale');
  const [mode, setMode] = useState('UPI');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    const numericAmount = Number(amount);
    if (!title.trim() || !party.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter a description, party name and a valid amount greater than zero.');
      return;
    }
    const status = mode === 'Credit' ? (type === 'sale' ? 'due' : 'payable') : (type === 'sale' ? 'received' : 'paid');
    onSave({
      title: title.trim(),
      party: party.trim(),
      amount: numericAmount,
      type,
      mode,
      date,
      status,
      category: type === 'sale' ? 'Sales' : type === 'purchase' ? 'Inventory' : 'Operating expense',
    });
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="settings-modal edit-modal" onSubmit={submit}>
        <div className="modal-heading"><div><div className="eyebrow">QUICK ADD · BAHI-KHATA</div><h2>Record a transaction</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div>
        <label className="form-label">DESCRIPTION</label><input className="form-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Grocery counter sale, Packaging stock" />
        <label className="form-label form-label-spaced">CUSTOMER / SUPPLIER</label><input className="form-input" value={party} onChange={(event) => setParty(event.target.value)} placeholder="e.g. Walk-in customer or supplier name" />
        <div className="edit-two-col"><div><label className="form-label form-label-spaced">AMOUNT (₹)</label><input className="form-input" type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="2500" /></div><div><label className="form-label form-label-spaced">ENTRY TYPE</label><select className="form-input" value={type} onChange={(event) => setType(event.target.value)}><option value="sale">Sale / income</option><option value="purchase">Stock purchase</option><option value="expense">Business expense</option></select></div></div>
        <div className="edit-two-col"><div><label className="form-label form-label-spaced">PAYMENT MODE</label><select className="form-input" value={mode} onChange={(event) => setMode(event.target.value)}><option>UPI</option><option>Cash</option><option>Bank</option><option>Credit</option></select></div><div><label className="form-label form-label-spaced">DATE</label><input className="form-input" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div></div>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit">Add to khata <Check size={15} /></button></div>
      </form>
    </div>
  );
}

function EditEntryModal({ titleText, eyebrowText, submitLabel, entry, onSave, onClose }) {
  const [title, setTitle] = useState(entry.title || '');
  const [party, setParty] = useState(entry.party || '');
  const [amount, setAmount] = useState(String(entry.amount ?? ''));
  const [mode, setMode] = useState(entry.mode || 'Cash');
  const [type, setType] = useState(entry.type || 'sale');
  const [status, setStatus] = useState(entry.status || (type === 'sale' ? 'received' : 'paid'));
  const [date, setDate] = useState(entry.date || new Date().toISOString().slice(0, 10));
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    const numericAmount = Number(amount);
    if (!title.trim() || !party.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter a description, party and a valid amount greater than zero.');
      return;
    }
    onSave({
      ...entry,
      title: title.trim(),
      party: party.trim(),
      amount: numericAmount,
      mode,
      type,
      date,
      category: type === 'sale' ? 'Sales' : type === 'purchase' ? 'Inventory' : 'Operating expense',
      status,
    });
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="settings-modal edit-modal" onSubmit={submit}>
        <div className="modal-heading"><div><div className="eyebrow">{eyebrowText}</div><h2>{titleText}</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div>
        <label className="form-label">DESCRIPTION</label><input className="form-input" value={title} onChange={(event) => setTitle(event.target.value)} />
        <label className="form-label form-label-spaced">PARTY / SHOP</label><input className="form-input" value={party} onChange={(event) => setParty(event.target.value)} />
        <div className="edit-two-col"><div><label className="form-label form-label-spaced">AMOUNT (₹)</label><input className="form-input" type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} /></div><div><label className="form-label form-label-spaced">ENTRY TYPE</label><select className="form-input" value={type} onChange={(event) => setType(event.target.value)}><option value="sale">Sale / income</option><option value="purchase">Stock purchase</option><option value="expense">Business expense</option></select></div></div>
        <div className="edit-two-col">
          <div><label className="form-label form-label-spaced">PAYMENT MODE</label><select className="form-input" value={mode} onChange={(event) => setMode(event.target.value)}><option>UPI</option><option>Cash</option><option>Bank</option><option>Credit</option></select></div>
          <div><label className="form-label form-label-spaced">STATUS</label><select className="form-input" value={status} onChange={(event) => setStatus(event.target.value)}><option value="received">Received</option><option value="due">Due (Customer owes)</option><option value="paid">Paid</option><option value="payable">Payable (Owe supplier)</option></select></div>
        </div>
        <label className="form-label form-label-spaced">DATE</label><input className="form-input" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit">{submitLabel} <Check size={15} /></button></div>
      </form>
    </div>
  );
}

function TraceDrawer({ trace, onClose }) {
  return (
    <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside className="trace-drawer">
        <div className="drawer-header"><div><div className="eyebrow">SYSTEM ACTIVITY</div><h2>Agent & service activity</h2><span>Live workflow events · Not hidden reasoning</span></div><button className="icon-button" onClick={onClose}><X size={19} /></button></div>
        <div className="trace-summary"><div className="trace-summary-icon"><Activity size={17} /></div><div><strong>Workflow trace</strong><span>Inspect API, extraction, and ledger events.</span></div><span className="online-label"><i /> LIVE</span></div>
        <div className="trace-list">{trace.map((item, index) => <div className="trace-item" key={`${item.time}-${index}`}><div className={`trace-node ${item.status}`}><span /></div><div className="trace-content"><div><strong>{item.agent}</strong><time>{item.time}</time></div><p>{item.detail}</p><span className={`trace-status ${item.status}`}>{item.status === 'complete' ? 'COMPLETED' : item.status === 'error' ? 'ERROR' : 'IN PROGRESS'}</span></div></div>)}</div>
        <div className="drawer-footer"><ShieldCheck size={14} /> Shows service calls and outcomes cleanly for auditing.</div>
      </aside>
    </div>
  );
}

function SettingsModal({
  businessName, setBusinessName, upiId, setUpiId, onSave, onClose,
  onClearLocal, firebaseEnabled, backendStatus, onTestAI, aiTestState, transactionsCount,
}) {
  const apiOnline = Boolean(backendStatus?.ok);
  const aiReady = Boolean(apiOnline && backendStatus?.geminiEnterpriseConfigured);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="settings-modal">
        <div className="modal-heading"><div><div className="eyebrow">WORKSPACE SETTINGS</div><h2>Business & AI configuration</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div>
        <label className="form-label">BUSINESS NAME</label>
        <input className="form-input" value={businessName} onChange={(event) => setBusinessName(event.target.value)} placeholder="Your business name" />
        <label className="form-label form-label-spaced">BUSINESS UPI ID <span>PAYMENT LINKS</span></label>
        <input className="form-input" value={upiId} onChange={(event) => setUpiId(event.target.value)} placeholder="yourstore@okaxis" />
        <div className="upi-explainer">
          <Info size={14} />
          <span>Entering a UPI ID creates <code>upi://pay</code> collection links for due customers. To load past UPI transactions, import your GPay/PhonePe/Paytm/Bank CSV/PDF or paste SMS alerts.</span>
        </div>

        <div className="settings-status">
          <div className="settings-status-icon"><Sparkles size={16} /></div>
          <div className="settings-status-copy">
            <strong>{aiReady ? `Backend AI Ready · ${backendStatus.aiProviderLabel}` : apiOnline ? 'Backend API online (no LLM key active)' : 'Backend API offline'}</strong>
            <span>
              {aiReady
                ? `Active model: ${backendStatus.model || 'CLI default'}.`
                : 'Add GEMINI_API_KEY (or ENABLE_LOCAL_CLI_LLM=true) in backend/.env and run npm run dev:api.'}
            </span>
          </div>
          {apiOnline && (
            <button type="button" className="outline-button small" onClick={onTestAI} disabled={aiTestState.testing}>
              {aiTestState.testing ? 'Testing…' : 'Test AI'}
            </button>
          )}
        </div>
        {aiTestState.result && (
          <p className={aiTestState.result.ok ? 'form-success' : 'form-error'}>
            {aiTestState.result.ok
              ? `Verified ${aiTestState.result.providerLabel} (${aiTestState.result.model}) in ${aiTestState.result.latencyMs}ms.`
              : aiTestState.result.error}
          </p>
        )}

        <div className="modal-actions">
          <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
          <button type="button" className="primary-button" onClick={onSave}>Save settings <Check size={15} /></button>
        </div>
        {!firebaseEnabled && transactionsCount > 0 && (
          <button type="button" className="text-button demo-reset-button" onClick={onClearLocal}>Clear local ledger ({transactionsCount} entries)</button>
        )}
      </div>
    </div>
  );
}

export default App;
