import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownLeft, ArrowRight, ArrowUpRight, AudioLines, Bell, BookOpen,
  Building2, Camera, Check, CheckCircle2, ChevronDown, ChevronRight, CircleHelp,
  Clock3, Download, FileCheck2, HandCoins, Headphones, LayoutDashboard,
  Lightbulb, Link2, LoaderCircle, LockKeyhole, LogOut, MessageCircle, Mic,
  MoreHorizontal, Pencil, Plus, RefreshCw, Send, Settings, ShieldCheck, Sparkles,
  TrendingUp, X, Zap,
} from 'lucide-react';
import {
  onAuthStateChanged, signInWithPopup, signOut,
} from 'firebase/auth';
import {
  addDoc, collection, doc, getDoc, onSnapshot, orderBy, query, serverTimestamp, setDoc,
} from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { auth, db, firebaseEnabled, googleProvider, storage } from './lib/firebase';
import {
  calculateSummary, demoTransactions, formatCompact, formatINR, getCashFlowBars,
  parseVoiceText, readinessScore, sampleVoiceText,
} from './lib/finance';
import { askCopilot, parseDocument } from './services/ai';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'ledger', label: 'Khata', icon: BookOpen },
  { id: 'cashflow', label: 'Cash flow', icon: Activity },
  { id: 'credit', label: 'Credit readiness', icon: ShieldCheck },
  { id: 'copilot', label: 'GMM Copilot', icon: Sparkles },
];

const initialMessages = [
  { role: 'assistant', text: 'Namaste! I have your ledger context ready. Ask me about sales, supplier dues, cash flow or records that need attention.' },
];

function loadDemoTransactions() {
  try {
    const saved = localStorage.getItem('gmm-demo-transactions');
    return saved ? JSON.parse(saved) : demoTransactions;
  } catch {
    return demoTransactions;
  }
}

function moneyValue(value) {
  return Number(value || 0).toLocaleString('en-IN');
}

function initials(name = 'Merchant') {
  return name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [transactions, setTransactions] = useState(() => firebaseEnabled ? [] : loadDemoTransactions());
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(!firebaseEnabled);
  const [stagedEntries, setStagedEntries] = useState([]);
  const [editingDraft, setEditingDraft] = useState(null);
  const [voiceText, setVoiceText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [messages, setMessages] = useState(initialMessages);
  const [agentTrace, setAgentTrace] = useState([
    { time: 'Now', agent: 'Workspace', detail: 'GMatrixMint workspace initialized. Ledger sync is ready.', status: 'complete' },
  ]);
  const [traceOpen, setTraceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [upiId, setUpiId] = useState(localStorage.getItem('gmm-upi-id') || '');
  const [toast, setToast] = useState('');
  const [reconciled, setReconciled] = useState(() => !firebaseEnabled && localStorage.getItem('gmm-reconciled') === 'true');
  const [businessName, setBusinessName] = useState(() => localStorage.getItem('gmm-business-name') || 'Verma General Store');
  const [manualOpen, setManualOpen] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [backendStatus, setBackendStatus] = useState(null);
  const backendUrl = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/$/, '');
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const chatEndRef = useRef(null);

  const summary = useMemo(() => calculateSummary(transactions), [transactions]);
  const score = readinessScore(transactions, reconciled);
  const isDemo = !firebaseEnabled;

  useEffect(() => {
    if (!backendUrl) { setBackendStatus(null); return undefined; }
    let active = true;
    fetch(`${backendUrl}/api/health`)
      .then((response) => { if (!response.ok) throw new Error(`Health check returned ${response.status}`); return response.json(); })
      .then((payload) => { if (active) setBackendStatus(payload); })
      .catch(() => { if (active) setBackendStatus({ ok: false }); });
    return () => { active = false; };
  }, [backendUrl]);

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
      const rows = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      setTransactions(rows);
    }, (error) => notify(`Ledger sync failed: ${error.message}`));
    return unsubscribe;
  }, [user]);

  useEffect(() => {
    if (!firebaseEnabled || !user || !db) return;
    getDoc(doc(db, 'users', user.uid)).then((snapshot) => {
      const savedUpiId = snapshot.exists() ? snapshot.data().upiId : '';
      const savedBusinessName = snapshot.exists() ? snapshot.data().businessName : '';
      const savedReconciliation = snapshot.exists() ? snapshot.data().sampleReconciled : false;
      if (savedUpiId) setUpiId(savedUpiId);
      if (savedBusinessName) setBusinessName(savedBusinessName);
      setReconciled(Boolean(savedReconciliation));
    }).catch((error) => notify(`Could not load business settings: ${error.message}`));
  }, [user]);

  useEffect(() => {
    if (!isDemo) return;
    localStorage.setItem('gmm-demo-transactions', JSON.stringify(transactions));
  }, [transactions, isDemo]);

  useEffect(() => {
    localStorage.setItem('gmm-upi-id', upiId);
    localStorage.setItem('gmm-business-name', businessName);
    if (!firebaseEnabled) localStorage.setItem('gmm-reconciled', String(reconciled));
  }, [upiId, businessName, reconciled]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 3400);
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
    setAgentTrace((current) => [
      { time: now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }), agent, detail, status },
      ...current,
    ].slice(0, 20));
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
    if (firebaseEnabled && user && db) {
      const docRef = await addDoc(collection(db, 'users', user.uid, 'transactions'), {
        ...cleanEntry,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ...cleanEntry, id: docRef.id };
    }
    return { ...cleanEntry, id: `TX-${Math.floor(1000 + Math.random() * 8999)}`, createdAt: new Date().toISOString() };
  }

  async function approveEntry(entry) {
    try {
      const saved = await saveTransaction(entry);
      if (!firebaseEnabled) setTransactions((current) => [saved, ...current]);
      setStagedEntries((current) => current.filter((item) => item.id !== entry.id));
      addTrace('Ledger Agent', `Saved ${formatINR(entry.amount)} · ${entry.title} to the merchant ledger.`, 'complete');
      notify('Entry approved and added to your khata.');
    } catch (error) {
      notify(`Could not save entry: ${error.message}`);
    }
  }

  async function approveAllEntries() {
    const pending = [...stagedEntries];
    if (!pending.length) return;
    try {
      for (const entry of pending) await saveTransaction(entry);
      if (!firebaseEnabled) {
        setTransactions((current) => [
          ...pending.map((entry) => ({ ...entry, id: `TX-${Math.floor(1000 + Math.random() * 8999)}` })),
          ...current,
        ]);
      }
      setStagedEntries([]);
      addTrace('Ledger Agent', `${pending.length} reviewed entries were committed to the ledger.`, 'complete');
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
      addTrace('Ledger Agent', `Added ${formatINR(entry.amount)} · ${entry.title} as a merchant-entered record.`, 'complete');
      notify('Transaction added to your khata.');
    } catch (error) {
      notify(`Could not add transaction: ${error.message}`);
    }
  }

  function resetDemoWorkspace() {
    if (firebaseEnabled) return;
    setTransactions(demoTransactions);
    setStagedEntries([]);
    setReconciled(false);
    setMessages(initialMessages);
    setVoiceText('');
    localStorage.removeItem('gmm-demo-transactions');
    localStorage.setItem('gmm-reconciled', 'false');
    addTrace('Workspace', 'Restored the original GMM demonstration dataset on this device.', 'complete');
    notify('Demo workspace reset to the original sample data.');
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

  function stageVoiceEntry(text) {
    setVoiceText(text);
    const parsed = parseVoiceText(text);
    if (!parsed.length) {
      notify('I could not find an amount. Try saying an amount and what it was for.');
      return;
    }
    setStagedEntries((current) => [...parsed, ...current]);
    addTrace('Ingestion Agent', `Parsed ${parsed.length} draft transaction(s) from a voice entry. Please review before saving.`, 'complete');
    setActiveTab('overview');
    notify(`${parsed.length} draft ${parsed.length === 1 ? 'entry' : 'entries'} ready for review.`);
  }

  function startVoiceCapture() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceText(sampleVoiceText);
      stageVoiceEntry(sampleVoiceText);
      notify('Speech recognition is unavailable here. Loaded the sample Hinglish entry instead.');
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
      notify('Mic input was interrupted. Use the sample entry as a demo fallback.');
    };
    recognition.onresult = (event) => stageVoiceEntry(event.results[0][0].transcript);
    try {
      recognition.start();
    } catch {
      setIsListening(false);
      notify('Microphone could not start. Use the sample Hinglish entry or type a transaction.');
    }
  }

  function playSampleVoice() {
    setVoiceText(sampleVoiceText);
    if ('speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(sampleVoiceText);
      utterance.lang = 'hi-IN';
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    }
    stageVoiceEntry(sampleVoiceText);
  }

  function resetFileInputs() {
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
  }

  async function handleFile(file) {
    if (!file) return;
    const extension = file.name.toLowerCase().split('.').pop();
    const allowedImageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    const allowed = allowedImageTypes.includes(file.type) || file.type === 'application/pdf' || file.type === 'text/csv' || (extension === 'csv' && ['application/vnd.ms-excel', 'application/octet-stream'].includes(file.type));
    if (!allowed) { notify('Choose a JPG, PNG, WEBP, HEIC, PDF or CSV file.'); resetFileInputs(); return; }
    if (file.size > 15 * 1024 * 1024) { notify('File is larger than the 15 MB upload limit.'); resetFileInputs(); return; }
    setIsUploading(true);
    addTrace('Document Agent', `Received ${file.name}. Validating file and preparing extraction.`, 'running');
    try {
      let storagePath = '';
      const normalizedContentType = extension === 'csv' ? 'text/csv' : file.type;
      if (firebaseEnabled && user && storage) {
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
        source: parsed.source === 'demo-extraction' ? `${file.name} · sample preview` : file.name,
        needsReview: true,
        documentPath: storagePath,
      }));
      setStagedEntries((current) => [...mapped, ...current]);
      addTrace('Document Agent', parsed.source === 'demo-extraction'
        ? `Demo extraction generated ${mapped.length} sample rows for review. Connect the Gemini document endpoint for real OCR.`
        : `Document extraction returned ${mapped.length} structured row(s).`, 'complete');
      notify(`${file.name} added. Review the extracted entries before approval.`);
    } catch (error) {
      addTrace('Document Agent', `Upload or extraction failed: ${error.message}`, 'error');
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
    setStagedEntries((current) => current.map((entry) => entry.id === updatedEntry.id ? { ...updatedEntry, needsReview: true } : entry));
    setEditingDraft(null);
    addTrace('Ledger Agent', `Merchant edited the draft for ${updatedEntry.party} before approval.`, 'complete');
    notify('Draft updated. Approve it when the details look right.');
  }

  function reconcileRecords() {
    setReconciled(true);
    if (firebaseEnabled && user && db) {
      setDoc(doc(db, 'users', user.uid), { sampleReconciled: true, updatedAt: serverTimestamp() }, { merge: true })
        .catch((error) => notify(`Could not save readiness state: ${error.message}`));
    }
    addTrace('Reconciliation Agent', 'Ran the built-in sample reconciliation scenario. No external bank or UPI account was accessed.', 'complete');
    notify('Sample reconciliation complete. The illustrative readiness index was updated.');
  }

  async function sendCopilotQuestion(question = queryText) {
    const prompt = question.trim();
    if (!prompt || isAsking) return;
    setMessages((current) => [...current, { role: 'user', text: prompt }]);
    setQueryText('');
    setIsAsking(true);
    addTrace('Copilot Gateway', 'Received a financial question and requested relevant ledger context.', 'running');
    try {
      const result = await askCopilot(prompt, transactions);
      setMessages((current) => [...current, {
        role: 'assistant',
        text: result.answer || 'I could not prepare an answer from the available records.',
        source: result.source,
      }]);
      (result.trace || []).forEach((step) => addTrace(step.agent, step.detail, step.status));
      if (result.source === 'gemini-enterprise-agent-platform') addTrace('Gemini Enterprise Agent Platform', 'Returned a grounded natural-language explanation. Financial arithmetic stayed in deterministic server functions.', 'complete');
      else if (result.source === 'deterministic-server' || result.source === 'deterministic-fallback') addTrace('Deterministic Finance Service', 'Generated the answer from server-calculated ledger totals without calling the language model.', 'complete');
    } catch (error) {
      setMessages((current) => [...current, { role: 'assistant', text: `I could not reach the copilot service: ${error.message}. Your ledger is still available.` }]);
      addTrace('GMM Copilot Backend', `AI endpoint error: ${error.message}`, 'error');
    } finally {
      setIsAsking(false);
    }
  }

  async function saveSettings() {
    const cleanUpiId = upiId.trim();
    localStorage.setItem('gmm-upi-id', cleanUpiId);
    localStorage.setItem('gmm-business-name', businessName.trim() || 'My business');
    try {
      if (firebaseEnabled && user && db) {
        await setDoc(doc(db, 'users', user.uid), { upiId: cleanUpiId, businessName: businessName.trim() || 'My business', updatedAt: serverTimestamp() }, { merge: true });
      }
      setSettingsOpen(false);
      notify(firebaseEnabled ? 'Business payment settings saved to Firebase.' : 'Business payment settings saved on this device.');
    } catch (error) {
      notify(`Could not save settings: ${error.message}`);
    }
  }

  function openReminder(transaction) {
    const text = `Namaste ${transaction.party}, a gentle reminder from ${businessName}: ₹${moneyValue(transaction.amount)} is pending. Please clear it at your convenience. Dhanyavaad.`;
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    addTrace('Collections Agent', `Prepared a WhatsApp reminder for ${transaction.party}. User will review and send it.`, 'complete');
  }

  function createUpiLink(transaction) {
    if (!upiId.trim()) {
      setSettingsOpen(true);
      notify('Add your business UPI ID in settings to create a payment link.');
      return;
    }
    const url = `upi://pay?pa=${encodeURIComponent(upiId.trim())}&pn=${encodeURIComponent(businessName)}&am=${Number(transaction.amount)}&cu=INR&tn=${encodeURIComponent(`Payment from ${transaction.party}`)}`;
    window.location.href = url;
  }

  function downloadCreditPack() {
    const pack = {
      product: 'GMatrixMint',
      acronym: 'General Money Manager',
      generatedAt: new Date().toISOString(),
      note: 'Illustrative financial information pack. Not a bureau score, loan approval, official OCEN payload or Account Aggregator statement.',
      merchant: { name: businessName, mode: 'Dukaan' },
      summary,
      readinessIndex: score,
      transactions: transactions.map(({ id, title, party, type, amount, mode, date, status }) => ({ id, title, party, type, amount, mode, date, status })),
      missingEvidence: [
        'Verified bank / UPI statement data and reconciliation (not connected in this demo)',
        ...(!transactions.some((item) => Boolean(item.documentPath)) ? ['Supplier invoice or source document evidence'] : []),
      ],
    };
    const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = 'gmm-financial-readiness-pack.json';
    link.click();
    URL.revokeObjectURL(href);
    addTrace('Credit-readiness Agent', 'Generated a downloadable financial information pack from the current ledger.', 'complete');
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
          <p>Sign in to keep your merchant ledger, documents and financial workspace private to you.</p>
          <button className="primary-button full-button" onClick={handleGoogleSignIn}><Building2 size={17} /> Continue with Google</button>
          <div className="auth-foot"><LockKeyhole size={13} /> Your records are stored in your Firebase workspace.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-wrap"><BrandMark /><div className="brand-lockup"><span className="brand-word">GMatrix<span>Mint</span></span><small>GENERAL MONEY MANAGER</small></div></div>
        <div className="workspace-switcher">
          <div className="store-avatar">VG</div>
          <div className="workspace-copy"><strong>{businessName}</strong><small>Dukaan workspace</small></div>
          <ChevronDown size={15} />
        </div>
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
          <div className="help-card"><div className="help-icon"><Headphones size={16} /></div><div><strong>Need a hand?</strong><span>Your GMM copilot is ready.</span></div><ChevronRight size={15} /></div>
          <button className="nav-item" onClick={() => setSettingsOpen(true)}><Settings size={18} /><span>Settings</span></button>
          <div className="profile-row">
            <div className="profile-avatar">{initials(user?.displayName || businessName)}</div>
            <div className="profile-copy"><strong>{user?.displayName || businessName}</strong><span>{user?.email || 'Demo owner'}</span></div>
            {firebaseEnabled ? <button className="icon-button tiny" aria-label="Sign out" onClick={handleSignOut}><LogOut size={15} /></button> : <span className="demo-dot" title="Demo mode" />}
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{NAV_ITEMS.find((item) => item.id === activeTab)?.label || 'Overview'}</strong></div>
          <div className="topbar-actions">
            <span className={`environment-pill ${isDemo ? 'demo' : 'live'}`}><span />{isDemo ? 'DEMO WORKSPACE' : 'FIREBASE CONNECTED'}</span>
            <button className="icon-button notification-button" onClick={() => setTraceOpen(true)} aria-label="Open agent activity"><Bell size={18} /><i /></button>
            <button className="top-avatar" onClick={() => setSettingsOpen(true)}>{initials(user?.displayName || businessName)}</button>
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
            onReminder={openReminder}
            onUpi={createUpiLink}
            onTrace={() => setTraceOpen(true)}
            onAddManual={() => setManualOpen(true)}
            businessName={businessName}
            showAllActivity={showAllActivity}
            setShowAllActivity={setShowAllActivity}
          />}
          {activeTab === 'ledger' && <LedgerPage transactions={transactions} stagedEntries={stagedEntries} voiceText={voiceText} onApprove={approveEntry} onEdit={setEditingDraft} onRemove={removeDraft} onApproveAll={approveAllEntries} onReminder={openReminder} onUpi={createUpiLink} onAddManual={() => setManualOpen(true)} onExport={downloadLedgerCsv} />}
          {activeTab === 'cashflow' && <CashFlowPage summary={summary} transactions={transactions} />}
          {activeTab === 'credit' && <CreditPage score={score} reconciled={reconciled} transactions={transactions} onReconcile={reconcileRecords} onDownload={downloadCreditPack} />}
          {activeTab === 'copilot' && <CopilotPage messages={messages} queryText={queryText} setQueryText={setQueryText} onAsk={sendCopilotQuestion} isAsking={isAsking} chatEndRef={chatEndRef} onTrace={() => setTraceOpen(true)} firebaseEnabled={firebaseEnabled} backendStatus={backendStatus} />}
        </div>

        {activeTab !== 'copilot' && <CaptureBar
          onMic={startVoiceCapture}
          isListening={isListening}
          onSample={playSampleVoice}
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
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.pdf,.csv"
          onChange={(event) => handleFile(event.target.files?.[0])}
        />
      </main>

      {traceOpen && <TraceDrawer trace={agentTrace} onClose={() => setTraceOpen(false)} />}
      {editingDraft && <EditDraftModal entry={editingDraft} onSave={saveDraftEdit} onClose={() => setEditingDraft(null)} />}
      {settingsOpen && <SettingsModal businessName={businessName} setBusinessName={setBusinessName} upiId={upiId} setUpiId={setUpiId} onSave={saveSettings} onClose={() => setSettingsOpen(false)} onResetDemo={resetDemoWorkspace} firebaseEnabled={firebaseEnabled} />}
      {manualOpen && <ManualEntryModal onSave={addManualEntry} onClose={() => setManualOpen(false)} />}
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

function Overview({ transactions, summary, score, reconciled, stagedEntries, voiceText, onApprove, onEditDraft, onRemoveDraft, onApproveAll, onReconcile, onNavigate, onReminder, onUpi, onTrace, onAddManual, businessName, showAllActivity, setShowAllActivity }) {
  const activity = showAllActivity ? transactions : transactions.slice(0, 4);
  return (
    <>
      <PageHeading
        eyebrow={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }).toUpperCase()}
        title={<>{new Date().getHours() < 12 ? 'Good morning.' : new Date().getHours() < 17 ? 'Good afternoon.' : 'Good evening.'} <em>Your business is in sync.</em></>}
        subtitle={`Here's what's happening with ${businessName} today.`}
        action={<div className="overview-heading-actions"><button className="outline-button" onClick={onAddManual}><Plus size={15} /> Add entry</button><button className="outline-button" onClick={onTrace}><Activity size={16} /> Agent activity <span className="live-pulse" /></button></div>}
      />
      {stagedEntries.length > 0 && <StagedReview entries={stagedEntries} voiceText={voiceText} onApprove={onApprove} onEdit={onEditDraft} onRemove={onRemoveDraft} onApproveAll={onApproveAll} />}
      <div className="stats-grid">
        <StatCard label="Money in" value={formatCompact(summary.income)} change="Ledger total" detail="Recorded sales" icon={ArrowDownLeft} variant="mint" />
        <StatCard label="Money out" value={formatCompact(summary.expenses)} change="Ledger total" detail="Purchases + expenses" icon={ArrowUpRight} variant="peach" />
        <StatCard label="To collect" value={formatCompact(summary.receivables)} change="Needs follow-up" detail="Customer receivables" icon={HandCoins} variant="lavender" />
        <StatCard label="To pay" value={formatCompact(summary.payables)} change="Supplier dues" detail="Outstanding payables" icon={Clock3} variant="yellow" />
      </div>
      <div className="overview-grid">
        <section className="panel cash-panel">
          <div className="panel-header"><div><div className="eyebrow">CASH FLOW OVERVIEW</div><h2>Money moving through your store</h2></div><button className="period-select" onClick={() => onNavigate('cashflow')}>Last 12 days <ChevronDown size={14} /></button></div>
          <div className="cash-total-row"><div><strong>{formatINR(summary.net)}</strong><span>Net recorded movement</span></div><div className="legend"><span><i className="legend-in" />Money in</span><span><i className="legend-out" />Money out</span></div></div>
          <CashChart transactions={transactions} />
          <div className="chart-footer"><span>15 Nov</span><span>18 Nov</span><span>21 Nov</span><span>24 Nov</span><span>Today</span></div>
        </section>
        <section className="panel readiness-panel">
          <div className="panel-header"><div><div className="eyebrow">VYAPAR READINESS INDEX</div><h2>Your records are getting stronger</h2></div><span className="info-dot" title="Illustrative bookkeeping-readiness indicator. Not a bureau score."><CircleHelp size={15} /></span></div>
          <div className="score-wrap"><div className="score-ring" style={{ '--score': `${(score / 900) * 100}%` }}><div><strong>{score}</strong><span>of 900</span></div></div><div className="score-copy"><span className="score-status"><i /> {reconciled ? 'SAMPLE SCENARIO COMPLETE' : 'IN PROGRESS'}</span><strong>{reconciled ? 'Sample run complete. Better visibility.' : 'Build your financial trail.'}</strong><p>{reconciled ? 'The sample reconciliation scenario is complete; no external bank or UPI account was accessed.' : 'Run the sample scenario to preview how a reconciled record could improve your bookkeeping trail.'}</p></div></div>
          <div className="score-progress"><div><span>Illustrative record completeness</span><strong>{reconciled ? '86%' : '64%'}</strong></div><div className="progress-track"><i style={{ width: reconciled ? '86%' : '64%' }} /></div></div>
          {!reconciled ? <button className="text-button" onClick={onReconcile}>Reconcile sample records <ArrowRight size={15} /></button> : <span className="success-note"><CheckCircle2 size={14} /> Sample reconciliation complete</span>}
          <div className="score-disclaimer">Illustrative bookkeeping-readiness index, not a bureau score or loan approval.</div>
        </section>
      </div>
      <div className="lower-grid">
        <section className="panel activity-panel">
          <div className="panel-header"><div><div className="eyebrow">RECENT ACTIVITY</div><h2>Your latest entries</h2></div><button className="text-button" onClick={() => onNavigate('ledger')}>View ledger <ArrowRight size={15} /></button></div>
          <TransactionList transactions={activity} compact onReminder={onReminder} onUpi={onUpi} />
          {transactions.length > 4 && <button className="show-more" onClick={() => setShowAllActivity((value) => !value)}>{showAllActivity ? 'Show less' : 'Show more activity'} <ChevronDown size={14} /></button>}
        </section>
        <section className="panel copilot-teaser">
          <div className="copilot-top"><div className="ai-orb"><Sparkles size={19} /></div><span className="ai-label">GMM INTELLIGENCE</span><span className="online-label"><i /> ONLINE</span></div>
          <h2>Your numbers,<br /><em>without the headache.</em></h2>
          <p>Ask a question in plain language. GMM answers using the records in your workspace.</p>
          <div className="suggestion-stack">
            <button onClick={() => onNavigate('copilot')}>Can I pay my supplier next week? <ArrowUpRight size={14} /></button>
            <button onClick={() => onNavigate('copilot')}>Who still owes me money? <ArrowUpRight size={14} /></button>
          </div>
          <button className="dark-button full-button" onClick={() => onNavigate('copilot')}>Talk to your GMM Copilot <ArrowRight size={16} /></button>
        </section>
      </div>
    </>
  );
}

function CashChart({ transactions }) {
  const bars = getCashFlowBars(transactions);
  return (
    <div className="chart-area">
      <div className="chart-y-labels"><span>{formatCompact(bars[0]?.scaleMax || 10000)}</span><span>{formatCompact((bars[0]?.scaleMax || 10000) * 2 / 3)}</span><span>{formatCompact((bars[0]?.scaleMax || 10000) / 3)}</span><span>₹0</span></div>
      <div className="chart-plot">
        <div className="chart-grid-lines"><i /><i /><i /><i /></div>
        <div className="chart-bars">{bars.map((item, index) => <div className="chart-bar-group" key={item.date} title={`${item.date}: in ${formatINR(item.inflow)}, out ${formatINR(item.outflow)}`}><i className="bar-in" style={{ height: `${item.inHeight}%` }} /><i className="bar-out" style={{ height: `${item.outHeight}%` }} /></div>)}</div>
      </div>
    </div>
  );
}

function StagedReview({ entries, voiceText, onApprove, onEdit, onRemove, onApproveAll }) {
  return (
    <section className="staged-panel">
      <div className="staged-heading"><div className="staged-title"><div className="staged-icon"><Sparkles size={17} /></div><div><strong>Ready for your review</strong><span>GMM found {entries.length} possible {entries.length === 1 ? 'entry' : 'entries'}. Nothing is saved until you approve it.</span></div></div><button className="outline-button small" onClick={onApproveAll}><Check size={15} /> Approve all</button></div>
      {voiceText && entries.some((entry) => entry.source === 'Voice entry') && <div className="heard-text"><AudioLines size={13} /><span>HEARD</span><p>{voiceText}</p></div>}<div className="staged-list">{entries.map((entry) => <div className="staged-entry" key={entry.id}><div className={`entry-type-icon ${entry.type === 'sale' ? 'positive' : 'negative'}`}>{entry.type === 'sale' ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</div><div className="staged-entry-copy"><strong>{entry.title}</strong><span>{entry.party} · {entry.mode} · {entry.source}</span></div><strong className="staged-amount">{formatINR(entry.amount)}</strong><button className="edit-mini" onClick={() => onEdit(entry)} title="Edit"><Pencil size={13} /></button><button className="approve-mini" onClick={() => onApprove(entry)} title="Approve"><Check size={15} /></button><button className="reject-mini" onClick={() => onRemove(entry.id)} title="Remove"><X size={15} /></button></div>)}</div>
      <div className="staged-foot"><ShieldCheck size={14} /> Review party, amount and payment type before saving to your ledger.</div>
    </section>
  );
}

function TransactionList({ transactions, compact = false, onReminder, onUpi }) {
  if (!transactions.length) return <div className="empty-state"><BookOpen size={22} /><strong>No ledger entries yet</strong><span>Record a sale or upload your khata to get started.</span></div>;
  return (
    <div className={`transaction-list ${compact ? 'compact' : ''}`}>
      {transactions.map((item) => {
        const isIncome = ['sale', 'income', 'payment_received', 'SALE'].includes(item.type);
        return (
          <div className="transaction-row" key={item.id}>
            <div className={`transaction-icon ${isIncome ? 'income' : 'expense'}`}>{isIncome ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}</div>
            <div className="transaction-info"><strong>{item.title || item.category || 'Ledger entry'}</strong><span>{item.party || 'Unspecified party'} <i>·</i> {item.source || item.mode || 'Manual entry'}</span></div>
            {!compact && <span className="transaction-date">{item.date || 'Today'}</span>}
            <div className="transaction-amount"><strong className={isIncome ? 'income-text' : ''}>{isIncome ? '+' : '−'}{formatINR(item.amount)}</strong><span>{item.mode || item.status || 'Recorded'}</span></div>
            {item.status === 'due' && <div className="row-actions"><button onClick={() => onReminder?.(item)} title="WhatsApp reminder"><MessageCircle size={15} /></button><button onClick={() => onUpi?.(item)} title="UPI pay link"><Link2 size={15} /></button></div>}
          </div>
        );
      })}
    </div>
  );
}

function LedgerPage({ transactions, stagedEntries, voiceText, onApprove, onEdit, onRemove, onApproveAll, onReminder, onUpi, onAddManual, onExport }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const filtered = transactions.filter((item) => {
    const matchesType = filter === 'all' || (filter === 'income' ? ['sale', 'income', 'payment_received', 'SALE'].includes(item.type) : ['expense', 'purchase', 'EXPENSE', 'CREDIT_PURCHASE'].includes(item.type));
    const haystack = `${item.title || ''} ${item.party || ''} ${item.category || ''} ${item.source || ''}`.toLowerCase();
    return matchesType && haystack.includes(search.toLowerCase().trim());
  });
  return (
    <>
      <PageHeading eyebrow="THE DIGITAL BAHI-KHATA" title="Your khata, <em>all caught up.</em>" subtitle="Every sale, purchase and payment in one place. Built from the way your business already works." action={<div className="ledger-heading-actions"><button className="outline-button" onClick={onExport}><Download size={15} /> Export CSV</button><button className="primary-button" onClick={onAddManual}><Plus size={15} /> Add transaction</button></div>} />
      {stagedEntries.length > 0 && <StagedReview entries={stagedEntries} voiceText={voiceText} onApprove={onApprove} onEdit={onEdit} onRemove={onRemove} onApproveAll={onApproveAll} />}
      <section className="panel ledger-panel"><div className="panel-header ledger-toolbar"><div><div className="eyebrow">TRANSACTION REGISTER</div><h2>{transactions.length} recorded entries</h2></div><input className="ledger-search" aria-label="Search khata" placeholder="Search party or entry…" value={search} onChange={(event) => setSearch(event.target.value)} /><div className="filter-pills"><button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>All entries</button><button className={filter === 'income' ? 'selected' : ''} onClick={() => setFilter('income')}>Money in</button><button className={filter === 'outflow' ? 'selected' : ''} onClick={() => setFilter('outflow')}>Money out</button></div></div><div className="ledger-table-head"><span>TRANSACTION</span><span>DATE</span><span>PAYMENT</span><span>AMOUNT</span><span>STATUS</span></div><div className="ledger-table">{filtered.length ? filtered.map((item) => { const income = ['sale', 'income', 'payment_received', 'SALE'].includes(item.type); return <div className="ledger-table-row" key={item.id}><div className="ledger-name"><div className={`transaction-icon ${income ? 'income' : 'expense'}`}>{income ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</div><div><strong>{item.title || item.category}</strong><span>{item.party} · {item.source || 'Manual entry'}</span></div></div><span className="table-date">{item.date || 'Today'}</span><span className="table-mode">{item.mode || '—'}</span><strong className={income ? 'income-text' : ''}>{income ? '+' : '−'}{formatINR(item.amount)}</strong><span><em className={`status-pill ${item.status === 'due' || item.status === 'payable' ? 'pending' : 'paid'}`}>{item.status || 'Recorded'}</em></span></div>; }) : <div className="empty-state"><BookOpen size={22} /><strong>No matching entries</strong><span>Try another filter.</span></div>}</div></section>
      <div className="ledger-note"><ShieldCheck size={16} /><span>All draft entries require your approval before they become part of the ledger. Changes are stored against your workspace.</span></div>
    </>
  );
}

function CashFlowPage({ summary, transactions }) {
  const bars = getCashFlowBars(transactions);
  const margin = summary.income ? Math.round((summary.net / summary.income) * 100) : 0;
  return (
    <>
      <PageHeading eyebrow="SEE WHAT'S COMING" title="Cash flow, <em>without guesswork.</em>" subtitle="A simple view of what came in, what went out and what still needs attention." action={<span className="forecast-pill"><span /> LEDGER-BASED VIEW</span>} />
      <div className="stats-grid three-stats"><StatCard label="Recorded inflow" value={formatCompact(summary.income)} change="All ledger sales" detail="Money received / earned" icon={ArrowDownLeft} variant="mint" /><StatCard label="Recorded outflow" value={formatCompact(summary.expenses)} change="Purchases + expenses" detail="Money spent / owed" icon={ArrowUpRight} variant="peach" /><StatCard label="Net movement" value={formatCompact(summary.net)} change={`${margin}% of inflow`} detail="Before unrecorded items" icon={Activity} variant="lavender" /></div>
      <section className="panel wide-chart-panel"><div className="panel-header"><div><div className="eyebrow">CASH MOVEMENT</div><h2>Daily inflow vs outflow</h2></div><span className="muted-pill">Last 12 days · ledger data</span></div><div className="large-chart"><div className="large-chart-y"><span>{formatCompact(bars[0]?.scaleMax || 10000)}</span><span>{formatCompact((bars[0]?.scaleMax || 10000) * 2 / 3)}</span><span>{formatCompact((bars[0]?.scaleMax || 10000) / 3)}</span><span>₹0</span></div><div className="large-chart-grid"><i /><i /><i /><i /><div className="large-bars">{bars.map((item) => <div className="large-bar-set" key={item.date} title={`${item.date}: in ${formatINR(item.inflow)}, out ${formatINR(item.outflow)}`}><div className="large-in" style={{ height: `${item.inHeight}%` }} /><div className="large-out" style={{ height: `${item.outHeight}%` }} /></div>)}</div></div></div><div className="chart-footer"><span>15 Nov</span><span>17 Nov</span><span>19 Nov</span><span>22 Nov</span><span>24 Nov</span><span>26 Nov</span></div></section>
      <div className="lower-grid cash-lower"><section className="panel"><div className="panel-header"><div><div className="eyebrow">NEXT ACTIONS</div><h2>Keep an eye on these</h2></div></div><div className="action-list"><div className="action-row"><div className="action-bubble warning"><Clock3 size={17} /></div><div><strong>{formatINR(summary.receivables)} to collect</strong><span>Customer payments marked as due</span></div><span className="action-tag">FOLLOW UP</span></div><div className="action-row"><div className="action-bubble peach"><ArrowUpRight size={17} /></div><div><strong>{formatINR(summary.payables)} to pay</strong><span>Supplier balances marked payable</span></div><span className="action-tag">PLAN</span></div><div className="action-row"><div className="action-bubble mint"><FileCheck2 size={17} /></div><div><strong>{transactions.length} ledger records</strong><span>Forecast quality improves as records are reconciled</span></div><span className="action-tag">RECORDS</span></div></div></section><section className="panel insight-panel"><div className="insight-kicker"><Lightbulb size={16} /> GMM INSIGHT</div><h2>Protect your cash buffer.</h2><p>Your ledger shows both customer receivables and supplier payables. Follow up on overdue customer payments before committing to new stock purchases.</p><div className="insight-foot"><Sparkles size={14} /> Based on current ledger entries · Not financial advice</div></section></div>
    </>
  );
}

function CreditPage({ score, reconciled, transactions, onReconcile, onDownload }) {
  const checks = [
    { label: 'Business income recorded', ready: transactions.some((item) => ['sale', 'SALE', 'income'].includes(item.type)), description: 'Sales and receipts in the digital khata' },
    { label: 'Business expenses recorded', ready: transactions.some((item) => ['expense', 'purchase', 'EXPENSE'].includes(item.type)), description: 'Purchases and recurring costs' },
    { label: 'Sample reconciliation scenario', ready: reconciled, description: 'Demo state only; no bank or UPI account is connected' },
    { label: 'Source documents attached', ready: transactions.some((item) => Boolean(item.documentPath)), description: 'Approved ledger entries linked to an uploaded file' },
  ];
  return (
    <>
      <PageHeading eyebrow="MAKE YOUR BUSINESS VISIBLE" title="A stronger trail. <em>More financial clarity.</em>" subtitle="Organise the records a lender or accountant may ask to review. This is preparation, not a promise of credit." action={<button className="primary-button" onClick={onDownload}><Download size={16} /> Download data pack</button>} />
      <div className="credit-hero-grid"><section className="panel credit-score-card"><div className="eyebrow">VYAPAR READINESS INDEX</div><div className="credit-score-content"><div className="score-ring large" style={{ '--score': `${(score / 900) * 100}%` }}><div><strong>{score}</strong><span>/ 900</span></div></div><div className="credit-score-copy"><span className="score-status"><i /> {reconciled ? 'SAMPLE SCENARIO COMPLETE' : 'RECORDS IN PROGRESS'}</span><h2>{reconciled ? 'Your demo readiness scenario is complete.' : 'Build a record lenders can review.'}</h2><p>GMM checks how complete and consistent your business records are. It does not calculate a bureau score or predict loan approval.</p><div className="score-delta"><TrendingUp size={15} />{reconciled ? '+35 readiness points after sample reconciliation' : 'Reconcile notebook + UPI to improve record completeness'}</div></div></div><div className="credit-footnote"><LockKeyhole size={13} /> Your data stays in your workspace. Share a report only when you choose.</div></section><section className="panel credit-summary-card"><div className="eyebrow">FINANCIAL SNAPSHOT</div><h2>What your ledger says</h2><div className="credit-summary-lines"><div><span>Recorded income</span><strong>{formatINR(calculateSummary(transactions).income)}</strong></div><div><span>Recorded outflow</span><strong>{formatINR(calculateSummary(transactions).expenses)}</strong></div><div><span>Customer receivables</span><strong>{formatINR(calculateSummary(transactions).receivables)}</strong></div><div><span>Supplier payables</span><strong>{formatINR(calculateSummary(transactions).payables)}</strong></div></div><span className="muted-note">Calculated from {transactions.length} ledger records</span></section></div>
      <section className="panel readiness-checklist"><div className="panel-header"><div><div className="eyebrow">DOCUMENT & RECORD CHECKLIST</div><h2>Get your books in better shape</h2></div><span className="checklist-count">{checks.filter((item) => item.ready).length} of {checks.length} complete</span></div><div className="checklist-items">{checks.map((item) => <div className="checklist-item" key={item.label}><div className={`check-state ${item.ready ? 'done' : ''}`}>{item.ready ? <Check size={15} /> : <span />}</div><div><strong>{item.label}</strong><span>{item.description}</span></div><em>{item.ready ? 'DONE' : 'TO DO'}</em></div>)}</div>{!reconciled && <button className="primary-button" onClick={onReconcile}><RefreshCw size={15} /> Run sample reconciliation</button>}</section>
      <div className="disclaimer-card"><ShieldCheck size={17} /><div><strong>Important: what this report is — and isn't</strong><p>This is an illustrative bookkeeping-readiness indicator and financial information pack. It is not a credit bureau score, loan offer, official OCEN payload or Account Aggregator data. Actual lending and regulated data-sharing require the appropriate lender, consent and verified integrations.</p></div></div>
    </>
  );
}

function CopilotPage({ messages, queryText, setQueryText, onAsk, isAsking, chatEndRef, onTrace, firebaseEnabled, backendStatus }) {
  const hasAIEndpoint = Boolean(firebaseEnabled && backendStatus?.ok && backendStatus?.authenticatedWorkflowsReady);
  const hasGeminiBackend = Boolean(hasAIEndpoint && backendStatus?.geminiEnterpriseConfigured);
  return (
    <>
      <PageHeading eyebrow="YOUR BUSINESS COPILOT" title="Meet your AI <em>finance copilot.</em>" subtitle="Ask in plain language. Get answers grounded in your current business records." action={<button className="outline-button" onClick={onTrace}><Activity size={15} /> View agent activity</button>} />
      <div className="copilot-layout"><section className="panel chat-panel"><div className="chat-header"><div className="ai-orb"><Sparkles size={18} /></div><div><strong>GMM assistant</strong><span><i /> {firebaseEnabled ? 'Firebase ledger connected' : 'Demo ledger context loaded'}</span></div><button className="icon-button" onClick={onTrace} title="Agent activity"><MoreHorizontal size={19} /></button></div><div className="chat-messages">{messages.map((message, index) => <div className={`chat-message ${message.role}`} key={index}><div className="chat-avatar">{message.role === 'assistant' ? <Sparkles size={15} /> : 'GM'}</div><div className="chat-bubble"><p>{message.text}</p>{message.source && <span className="demo-answer-tag">{message.source === 'local-demo' ? 'LOCAL DEMO ANSWER · LEDGER CONTEXT' : message.source === 'deterministic-server' ? 'SERVER ANSWER · DETERMINISTIC LEDGER' : message.source === 'gemini-enterprise-agent-platform' ? 'GEMINI-ASSISTED · LEDGER GROUNDED' : 'SERVER FALLBACK · LEDGER GROUNDED'}</span>}</div></div>)}{isAsking && <div className="chat-message assistant"><div className="chat-avatar"><Sparkles size={15} /></div><div className="chat-bubble typing"><i /><i /><i /></div></div>}<div ref={chatEndRef} /></div><div className="chat-suggestions"><button onClick={() => onAsk('Who still owes me money?')}>Who still owes me money?</button><button onClick={() => onAsk('How much do I owe suppliers?')}>Supplier dues</button><button onClick={() => onAsk('How much recorded income is in my ledger?')}>Income summary</button></div><form className="chat-composer" onSubmit={(event) => { event.preventDefault(); onAsk(); }}><input value={queryText} onChange={(event) => setQueryText(event.target.value)} placeholder="Ask about your business…" /><button type="submit" disabled={!queryText.trim() || isAsking}><Send size={17} /></button></form><div className="chat-privacy"><LockKeyhole size={12} /> Financial answers are based on records available in this workspace. Verify before acting.</div></section><aside className="copilot-side"><div className="panel copilot-capabilities"><div className="eyebrow">WHAT GMM CAN HELP WITH</div><div className="capability-row"><div className="capability-icon mint"><HandCoins size={16} /></div><div><strong>Collections & dues</strong><span>Who owes you and what needs follow-up</span></div></div><div className="capability-row"><div className="capability-icon peach"><Activity size={16} /></div><div><strong>Cash flow</strong><span>Recorded inflows, outflows and gaps</span></div></div><div className="capability-row"><div className="capability-icon lavender"><FileCheck2 size={16} /></div><div><strong>Books & compliance</strong><span>Find missing records and prepare documents for review</span></div></div><div className="capability-row"><div className="capability-icon yellow"><Lightbulb size={16} /></div><div><strong>Business decisions</strong><span>Understand the numbers behind your next move</span></div></div></div><div className="agent-safety-card"><ShieldCheck size={18} /><strong>Built with guardrails</strong><p>{hasGeminiBackend ? 'Gemini is configured on the Cloud Run service. Its permissions are exercised on request; ledger totals and balances are calculated by deterministic server functions, never by the model.' : hasAIEndpoint ? 'The Cloud Run API is reachable. Gemini is not configured, so the copilot uses deterministic server answers until its model access is enabled.' : 'Local demo answers are active. Connect the Cloud Run API and configure Gemini Enterprise Agent Platform to enable model-backed explanations.'}</p><button className="text-button" onClick={onTrace}>See tool activity <ArrowRight size={14} /></button></div><div className="panel service-map"><div className="eyebrow">INTEGRATION STATUS</div><div className="service-row"><span className="service-icon firebase">F</span><div><strong>Firebase Auth + Firestore + Storage</strong><span>{firebaseEnabled ? 'Web app configuration loaded' : 'Add Firebase environment values'}</span></div><i className={firebaseEnabled ? 'connected' : 'planned'}>{firebaseEnabled ? 'CONFIG' : 'DEMO'}</i></div><div className="service-row"><span className="service-icon gemini"><Sparkles size={14} /></span><div><strong>Gemini Enterprise Agent Platform</strong><span>{hasGeminiBackend ? `Configured · ${backendStatus.model || 'Gemini model'} (verified on request)` : hasAIEndpoint ? 'API online · model not configured' : 'Local demo response active'}</span></div><i className={hasGeminiBackend ? 'connected' : 'planned'}>{hasGeminiBackend ? 'CONFIG' : hasAIEndpoint ? 'API ONLY' : 'DEMO'}</i></div><div className="service-row"><span className="service-icon bigquery">BQ</span><div><strong>BigQuery analytics</strong><span>Connect for federated reporting</span></div><i className="planned">NEXT</i></div><div className="service-row"><span className="service-icon cloudrun"><Zap size={14} /></span><div><strong>Cloud Run API</strong><span>{hasAIEndpoint ? 'API reachable · Firebase Admin configured; permissions are checked per request' : backendStatus?.ok ? 'API online · configure Firebase Admin' : backendStatus ? 'Endpoint not reachable' : 'Deploy the GMM backend'}</span></div><i className={hasAIEndpoint ? 'connected' : 'planned'}>{hasAIEndpoint ? 'READY' : 'NEXT'}</i></div></div></aside></div>
    </>
  );
}

function CaptureBar({ onMic, isListening, onSample, onTakePhoto, onUploadFile, isUploading }) {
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
    <div className="capture-dock"><div className="capture-prompt"><div className="capture-spark"><AudioLines size={17} /></div><div><strong>Record it the way you always do.</strong><span>Speak a transaction or scan your bahi-khata. GMM structures it for you.</span></div></div><div className="capture-actions"><button className={`mic-button ${isListening ? 'listening' : ''}`} onClick={onMic}><Mic size={18} />{isListening ? 'Listening…' : 'Speak a transaction'}</button><div className="scan-action-wrap" ref={scanMenuRef}><button className="camera-button" onClick={() => setScanMenuOpen((open) => !open)} disabled={isUploading} aria-haspopup="menu" aria-expanded={scanMenuOpen}>{isUploading ? <LoaderCircle size={17} className="spin" /> : <Camera size={17} />}{isUploading ? 'Processing' : <>Scan khata <ChevronDown size={14} /></>}</button>{scanMenuOpen && !isUploading && <div className="scan-menu" role="menu"><button type="button" role="menuitem" onClick={() => { setScanMenuOpen(false); onTakePhoto(); }}><Camera size={15} />Open camera</button><button type="button" role="menuitem" onClick={() => { setScanMenuOpen(false); onUploadFile(); }}><FileCheck2 size={15} />Upload file</button></div>}</div><button className="sample-button" onClick={onSample} title="Play and load sample Hinglish voice entry"><AudioLines size={16} /><span>Sample</span></button></div></div>
  );
}

function ManualEntryModal({ onSave, onClose }) {
  const [title, setTitle] = useState('Daily counter sale');
  const [party, setParty] = useState('Walk-in customers');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState('sale');
  const [mode, setMode] = useState('Cash');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    const numericAmount = Number(amount);
    if (!title.trim() || !party.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter a description, party and a valid amount greater than zero.');
      return;
    }
    const status = mode === 'Credit' ? (type === 'sale' ? 'due' : 'payable') : (type === 'sale' ? 'received' : 'paid');
    onSave({ title: title.trim(), party: party.trim(), amount: numericAmount, type, mode, date, status, category: type === 'sale' ? 'Sales' : type === 'purchase' ? 'Inventory' : 'Operating expense' });
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="settings-modal edit-modal" onSubmit={submit}>
        <div className="modal-heading"><div><div className="eyebrow">QUICK ADD · BAHI-KHATA</div><h2>Record a transaction</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div>
        <label className="form-label">DESCRIPTION</label><input className="form-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Daily counter sale" />
        <label className="form-label form-label-spaced">CUSTOMER / SUPPLIER</label><input className="form-input" value={party} onChange={(event) => setParty(event.target.value)} placeholder="Name or walk-in customers" />
        <div className="edit-two-col"><div><label className="form-label form-label-spaced">AMOUNT (₹)</label><input className="form-input" type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="2500" /></div><div><label className="form-label form-label-spaced">ENTRY TYPE</label><select className="form-input" value={type} onChange={(event) => setType(event.target.value)}><option value="sale">Sale / income</option><option value="purchase">Stock purchase</option><option value="expense">Business expense</option></select></div></div>
        <div className="edit-two-col"><div><label className="form-label form-label-spaced">PAYMENT MODE</label><select className="form-input" value={mode} onChange={(event) => setMode(event.target.value)}><option>Cash</option><option>UPI</option><option>Bank</option><option>Credit</option></select></div><div><label className="form-label form-label-spaced">DATE</label><input className="form-input" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div></div>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit">Add to khata <Check size={15} /></button></div>
      </form>
    </div>
  );
}

function EditDraftModal({ entry, onSave, onClose }) {
  const [title, setTitle] = useState(entry.title || '');
  const [party, setParty] = useState(entry.party || '');
  const [amount, setAmount] = useState(String(entry.amount ?? ''));
  const [mode, setMode] = useState(entry.mode || 'Cash');
  const [type, setType] = useState(entry.type || 'sale');
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    const numericAmount = Number(amount);
    if (!title.trim() || !party.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter a description, party and a valid amount greater than zero.');
      return;
    }
    onSave({ ...entry, title: title.trim(), party: party.trim(), amount: numericAmount, mode, type, category: type === 'sale' ? 'Sales' : type === 'purchase' ? 'Inventory' : 'Operating expense', status: mode === 'Credit' ? (type === 'sale' ? 'due' : 'payable') : (type === 'sale' ? 'received' : 'paid') });
  }
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="settings-modal edit-modal" onSubmit={submit}><div className="modal-heading"><div><div className="eyebrow">REVIEW BEFORE SAVING</div><h2>Edit ledger entry</h2></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div><label className="form-label">DESCRIPTION</label><input className="form-input" value={title} onChange={(event) => setTitle(event.target.value)} /><label className="form-label form-label-spaced">PARTY / SHOP</label><input className="form-input" value={party} onChange={(event) => setParty(event.target.value)} /><div className="edit-two-col"><div><label className="form-label form-label-spaced">AMOUNT (₹)</label><input className="form-input" type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} /></div><div><label className="form-label form-label-spaced">ENTRY TYPE</label><select className="form-input" value={type} onChange={(event) => setType(event.target.value)}><option value="sale">Sale / income</option><option value="purchase">Stock purchase</option><option value="expense">Business expense</option></select></div></div><label className="form-label form-label-spaced">PAYMENT MODE</label><select className="form-input" value={mode} onChange={(event) => setMode(event.target.value)}><option>Cash</option><option>UPI</option><option>Bank</option><option>Credit</option></select>{error && <p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit">Save draft changes <Check size={15} /></button></div></form></div>
  );
}

function TraceDrawer({ trace, onClose }) {
  return (
    <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><aside className="trace-drawer"><div className="drawer-header"><div><div className="eyebrow">SYSTEM ACTIVITY</div><h2>Agent activity</h2><span>Tool and workflow events · Not model reasoning</span></div><button className="icon-button" onClick={onClose}><X size={19} /></button></div><div className="trace-summary"><div className="trace-summary-icon"><Activity size={17} /></div><div><strong>Workflow trace</strong><span>See which services handled your request.</span></div><span className="online-label"><i /> SESSION</span></div><div className="trace-list">{trace.map((item, index) => <div className="trace-item" key={`${item.time}-${index}`}><div className={`trace-node ${item.status}`}><span /></div><div className="trace-content"><div><strong>{item.agent}</strong><time>{item.time}</time></div><p>{item.detail}</p><span className={`trace-status ${item.status}`}>{item.status === 'complete' ? 'COMPLETED' : item.status === 'error' ? 'ERROR' : 'IN PROGRESS'}</span></div></div>)}</div><div className="drawer-footer"><ShieldCheck size={14} /> Activity shows service calls and outcomes, not private model chain-of-thought.</div></aside></div>
  );
}

function SettingsModal({ businessName, setBusinessName, upiId, setUpiId, onSave, onClose, onResetDemo, firebaseEnabled }) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="settings-modal"><div className="modal-heading"><div><div className="eyebrow">WORKSPACE SETTINGS</div><h2>Business details</h2></div><button className="icon-button" onClick={onClose}><X size={19} /></button></div><label className="form-label">BUSINESS NAME</label><input className="form-input" value={businessName} onChange={(event) => setBusinessName(event.target.value)} placeholder="Your business name" /><label className="form-label form-label-spaced">BUSINESS UPI ID <span>OPTIONAL</span></label><input className="form-input" value={upiId} onChange={(event) => setUpiId(event.target.value)} placeholder="yourstore@bank" /><p className="form-hint">Used only to create a UPI payment deep link. GMM will not initiate a payment.</p><div className="settings-status"><div className="settings-status-icon"><LockKeyhole size={16} /></div><div><strong>{firebaseEnabled ? 'Firebase workspace connected' : 'Demo workspace active'}</strong><span>{firebaseEnabled ? 'Google sign-in, Firestore ledger and Cloud Storage are configured for this project.' : 'This demo saves its sample ledger and settings in this browser.'}</span></div></div><div className="modal-actions"><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" onClick={onSave}>Save settings <Check size={15} /></button></div>{!firebaseEnabled && <button type="button" className="text-button demo-reset-button" onClick={onResetDemo}>Reset sample demo data</button>}</div></div>
  );
}

export default App;
