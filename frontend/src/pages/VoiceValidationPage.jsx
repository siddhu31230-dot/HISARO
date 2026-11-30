import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileText,
  Headphones,
  HelpCircle,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Store,
  User,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDateTime, formatINR } from '../utils/formatters';
import { pickSupportedAudioMimeType } from '../utils/speech';

export default function VoiceValidationPage() {
  const [loading, setLoading] = useState(true);
  const [evalData, setEvalData] = useState(null);
  const [selectedParticipantId, setSelectedParticipantId] = useState('P1');
  const [selectedTestId, setSelectedTestId] = useState('TEST-H1');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Form State for Ground Truth
  const [language, setLanguage] = useState('hi-IN');
  const [expectedTranscript, setExpectedTranscript] = useState('Ramesh ko 200 rupaye ka udhaar likh do');
  const [expectedCustomer, setExpectedCustomer] = useState('Ramesh');
  const [expectedAmount, setExpectedAmount] = useState('200');
  const [expectedIntent, setExpectedIntent] = useState('CREDIT');
  const [consentObtained, setConsentObtained] = useState(true);

  // Audio Recording State
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [recordedUrl, setRecordedUrl] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  const [latestResult, setLatestResult] = useState(null);

  // Markdown Report Modal State
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportText, setReportText] = useState('');
  const [reportLoading, setReportLoading] = useState(false);

  const mediaRecorderRef = useRef(null);
  const timerRef = useRef(null);
  const chunksRef = useRef([]);

  const fetchProtocolData = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getValidationProtocol();
      setEvalData(data);
      // If selected test exists in data, sync form
      if (selectedTestId) {
        const found = data.tests?.find((t) => t.id === selectedTestId);
        if (found) {
          syncFormWithTest(found);
        }
      }
    } catch (err) {
      setError(err.message || 'Failed to load human voice validation protocol.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProtocolData();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const syncFormWithTest = (test) => {
    setSelectedTestId(test.id);
    setSelectedParticipantId(test.participant_id || 'P1');
    setLanguage(test.language || 'hi-IN');
    setExpectedTranscript(test.expected_transcript || '');
    setExpectedCustomer(test.expected_customer || '');
    setExpectedAmount(test.expected_amount !== null && test.expected_amount !== undefined ? String(test.expected_amount) : '');
    setExpectedIntent(test.expected_intent || 'CREDIT');
    setLatestResult(test.status === 'COMPLETED' ? test : null);
    setRecordedBlob(null);
    setRecordedUrl('');
  };

  const handleSelectParticipant = (pId) => {
    setSelectedParticipantId(pId);
    if (!evalData?.tests) return;
    const participantTests = evalData.tests.filter((t) => t.participant_id === pId);
    if (participantTests.length > 0) {
      syncFormWithTest(participantTests[0]);
    }
  };

  const handleSelectTest = (test) => {
    syncFormWithTest(test);
  };

  // Microphone Recording Handlers
  const startRecording = async () => {
    setError('');
    setSuccessMsg('');
    if (!consentObtained) {
      setError('Participant consent must be confirmed before recording voice audio.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setRecordedUrl(url);
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingDuration(0);

      timerRef.current = setInterval(() => {
        setRecordingDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      setError('Microphone permission denied or audio device not found: ' + err.message);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    setIsRecording(false);
  };

  const handleSubmitEvaluation = async () => {
    if (!recordedBlob) {
      setError('Please record audio before submitting for evaluation.');
      return;
    }
    if (!consentObtained) {
      setError('Participant consent must be obtained.');
      return;
    }

    setEvaluating(true);
    setError('');
    setSuccessMsg('');

    try {
      const formData = new FormData();
      formData.append('audio', recordedBlob, `human_${selectedTestId}.webm`);
      formData.append('test_id', selectedTestId);
      const participant = evalData?.participants?.find((p) => p.id === selectedParticipantId);
      formData.append('participant_name', participant?.name || 'Kirana Shopkeeper');
      formData.append('shop_name', participant?.shop_name || 'Kirana Store');
      formData.append('language', language);
      formData.append('expected_transcript', expectedTranscript);
      if (expectedCustomer) formData.append('expected_customer', expectedCustomer);
      if (expectedAmount) formData.append('expected_amount', parseFloat(expectedAmount));
      if (expectedIntent) formData.append('expected_intent', expectedIntent);
      formData.append('consent_obtained', consentObtained ? 'true' : 'false');

      const result = await api.recordValidationAudio(formData);
      setLatestResult(result);
      setSuccessMsg(`Test ${selectedTestId} evaluated successfully in ${result.latency_ms}ms.`);
      // Refresh protocol metrics
      await fetchProtocolData();
    } catch (err) {
      setError(err.message || 'Evaluation failed.');
    } finally {
      setEvaluating(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm('Reset all human evaluation data back to pending protocol state? This clears genuine recorded tests.')) {
      return;
    }
    setLoading(true);
    try {
      await api.resetValidation();
      await fetchProtocolData();
      setLatestResult(null);
      setRecordedBlob(null);
      setRecordedUrl('');
      setSuccessMsg('Human evaluation data reset to pristine pending state.');
    } catch (err) {
      setError(err.message || 'Failed to reset validation data.');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenReport = async () => {
    setReportModalOpen(true);
    setReportLoading(true);
    try {
      const markdown = await api.getValidationReport();
      setReportText(markdown);
    } catch (err) {
      setReportText('# Error\nFailed to load validation report.');
    } finally {
      setReportLoading(false);
    }
  };

  const handleDownloadReport = () => {
    const blob = new Blob([reportText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HISARO_Human_Voice_Validation_Report_${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const summary = evalData?.summary || {
    total_tests: 20,
    completed_count: 0,
    pending_count: 20,
    customer_accuracy_pct: 0,
    amount_accuracy_pct: 0,
    intent_accuracy_pct: 0,
    average_latency_ms: 0,
  };

  const currentParticipant = evalData?.participants?.find((p) => p.id === selectedParticipantId) || evalData?.participants?.[0];
  const participantTests = evalData?.tests?.filter((t) => t.participant_id === selectedParticipantId) || [];

  return (
    <div className="space-y-6 pb-12">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 p-6 text-white shadow-xl">
        <div className="relative z-10 flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                <ShieldCheck className="h-3.5 w-3.5" />
                Genuine Human Voice Validation Studio
              </span>
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-medium text-amber-300">
                Dry-Run Mode (0 Ledger Writes)
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-white md:text-3xl">
              Kirana Merchant Voice Evaluation
            </h1>
            <p className="mt-1 text-sm text-emerald-100/80">
              Rigorous field testing with 5 consenting kirana shopkeepers across Hindi, Telugu, English & Hinglish.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleOpenReport}
              className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-sm font-semibold text-white shadow-sm backdrop-blur hover:bg-white/20 transition"
            >
              <FileText className="h-4 w-4" />
              View Validation Report
            </button>
            <button
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-500/20 px-3 py-2.5 text-sm font-medium text-red-200 hover:bg-red-500/30 transition"
              title="Reset all tests to pending"
            >
              <RotateCcw className="h-4 w-4" />
              Reset Matrix
            </button>
          </div>
        </div>
      </div>

      {/* Global Alerts */}
      {error && (
        <div className="flex items-center gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <p>{error}</p>
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-3 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <p>{successMsg}</p>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Tests Progress</span>
            <Award className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {summary.completed_count} / {summary.total_tests}
            </span>
            <span className="text-xs text-slate-400">
              ({summary.pending_count} pending)
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${(summary.completed_count / summary.total_tests) * 100}%` }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Customer Name Match</span>
            <User className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {summary.customer_accuracy_pct}%
            </span>
            <p className="mt-1 text-xs text-slate-500">Exact match on extracted customer</p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Amount Exact Match</span>
            <Sparkles className="h-4 w-4 text-purple-600" />
          </div>
          <div className="mt-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {summary.amount_accuracy_pct}%
            </span>
            <p className="mt-1 text-xs text-slate-500">Exact amount in ₹ (Indic digits)</p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Intent Accuracy</span>
            <CheckCircle2 className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {summary.intent_accuracy_pct}%
            </span>
            <p className="mt-1 text-xs text-slate-500">Credit / Payment / Query / Stock</p>
          </div>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Average Latency</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {summary.average_latency_ms} ms
            </span>
            <p className="mt-1 text-xs text-slate-500">End-to-end Whisper STT time</p>
          </div>
        </div>
      </div>

      {/* Main Studio Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: 5 Consenting Kirana Shopkeepers */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                1. Consenting Shopkeepers (5)
              </h2>
              <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                5 Consented
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {evalData?.participants?.map((p) => {
                const isSelected = p.id === selectedParticipantId;
                const pTests = evalData?.tests?.filter((t) => t.participant_id === p.id) || [];
                const completedCount = pTests.filter((t) => t.status === 'COMPLETED').length;

                return (
                  <button
                    key={p.id}
                    onClick={() => handleSelectParticipant(p.id)}
                    className={`w-full rounded-xl p-3.5 text-left transition border ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/20 dark:border-emerald-500'
                        : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="font-semibold text-slate-900 dark:text-white text-sm">
                        {p.name}
                      </div>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-mono font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {completedCount}/{pTests.length} done
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                      <Store className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span>{p.shop_name} ({p.location})</span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <Languages className="h-3.5 w-3.5 shrink-0" />
                      <span>{p.dialect}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Participant Assigned Tests */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Assigned Test Commands ({participantTests.length})
            </h2>
            <div className="mt-3 space-y-2">
              {participantTests.map((t) => {
                const isSelected = t.id === selectedTestId;
                const isDone = t.status === 'COMPLETED';

                return (
                  <button
                    key={t.id}
                    onClick={() => handleSelectTest(t)}
                    className={`w-full rounded-lg p-3 text-left transition border text-xs ${
                      isSelected
                        ? 'border-teal-500 bg-teal-50/70 dark:bg-teal-950/30'
                        : 'border-slate-100 bg-slate-50 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {t.id}
                      </span>
                      {isDone ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> Done
                        </span>
                      ) : (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                          Pending
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-medium text-slate-900 dark:text-white line-clamp-1">
                      "{t.expected_transcript}"
                    </p>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                      <span>{t.category}</span>
                      {t.expected_amount && <span>₹{t.expected_amount}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Live Recording, Manual Ground Truth & Live Diff Inspection */}
        <div className="lg:col-span-8 space-y-6">
          {/* Active Field Test Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
              <div>
                <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                  {selectedTestId}
                </span>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Live Human Audio Capture & Ground Truth
                </h3>
                <p className="text-xs text-slate-500">
                  Shopkeeper: <strong>{currentParticipant?.name}</strong> ({currentParticipant?.shop_name})
                </p>
              </div>

              {/* Consent Checkbox Banner */}
              <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={consentObtained}
                    onChange={(e) => setConsentObtained(e.target.checked)}
                    className="h-4 w-4 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Shopkeeper Consent Confirmed</span>
                </label>
              </div>
            </div>

            {/* Ground Truth Manual Entry Grid */}
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Expected Spoken Transcript (Ground Truth)
                </label>
                <input
                  type="text"
                  value={expectedTranscript}
                  onChange={(e) => setExpectedTranscript(e.target.value)}
                  placeholder="e.g. Ramesh ko 200 rupaye ka udhaar likh do"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 shadow-sm focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Expected Customer Name
                </label>
                <input
                  type="text"
                  value={expectedCustomer}
                  onChange={(e) => setExpectedCustomer(e.target.value)}
                  placeholder="e.g. Ramesh (leave blank if none)"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 shadow-sm focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Expected Amount (₹)
                </label>
                <input
                  type="number"
                  value={expectedAmount}
                  onChange={(e) => setExpectedAmount(e.target.value)}
                  placeholder="e.g. 200"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 shadow-sm focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Expected Transaction Intent
                </label>
                <select
                  value={expectedIntent}
                  onChange={(e) => setExpectedIntent(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 shadow-sm focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="CREDIT">Customer Credit (Udhaar)</option>
                  <option value="PAYMENT">Customer Payment (Jama)</option>
                  <option value="QUERY">Balance / Sales Query</option>
                  <option value="STOCK_ADD">Inventory Stock Add</option>
                  <option value="SALE">Cash Sale</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Spoken Language / Dialect
                </label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 shadow-sm focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="hi-IN">Hindi (हिंदी - Devanagari)</option>
                  <option value="te-IN">Telugu (తెలుగు)</option>
                  <option value="hi-Latn">Hinglish (Colloquial Mumbai/Delhi)</option>
                  <option value="en-IN">Indian English</option>
                </select>
              </div>
            </div>

            {/* Audio Recording Controller */}
            <div className="mt-6 rounded-xl bg-slate-50 p-5 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Headphones className="h-4 w-4 text-emerald-600" />
                    Microphone Input
                  </h4>
                  <p className="text-xs text-slate-500">
                    Ask {currentParticipant?.name} to speak naturally in their store environment.
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  {!isRecording ? (
                    <button
                      onClick={startRecording}
                      disabled={!consentObtained || evaluating}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50 transition"
                    >
                      <Mic className="h-4 w-4" />
                      Record Human Audio
                    </button>
                  ) : (
                    <button
                      onClick={stopRecording}
                      className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm animate-pulse hover:bg-red-500 transition"
                    >
                      <Square className="h-4 w-4 fill-white" />
                      Stop Recording ({recordingDuration}s)
                    </button>
                  )}
                </div>
              </div>

              {/* Recorded Audio Preview */}
              {recordedUrl && (
                <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg bg-white p-3 border border-slate-200 dark:bg-slate-900 dark:border-slate-700">
                  <div className="flex items-center gap-3">
                    <Volume2 className="h-5 w-5 text-emerald-600" />
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        Genuine Voice Sample Captured
                      </p>
                      <audio controls src={recordedUrl} className="mt-1 h-8 max-w-[240px]" />
                    </div>
                  </div>

                  <button
                    onClick={handleSubmitEvaluation}
                    disabled={evaluating}
                    className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-teal-500 disabled:opacity-50 transition"
                  >
                    {evaluating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Evaluating via Whisper...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        Evaluate with Whisper & NLU
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Real-Time Live Diff & Match Inspection Card */}
            {latestResult && (
              <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50/50 p-5 dark:border-slate-800 dark:bg-slate-900/50 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Award className="h-4 w-4 text-emerald-600" />
                    Evaluation Results & Diff ({latestResult.id})
                  </h4>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-mono font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      Latency: {latestResult.latency_ms} ms
                    </span>
                    <span className="rounded bg-teal-100 px-2 py-0.5 text-xs font-medium text-teal-800 dark:bg-teal-950 dark:text-teal-300">
                      Engine: {latestResult.whisper_provider}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
                  {/* Transcripts Comparison */}
                  <div className="rounded-lg bg-white p-3 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
                    <span className="font-semibold text-slate-500">Expected Ground Truth</span>
                    <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                      "{latestResult.expected_transcript}"
                    </p>
                  </div>
                  <div className="rounded-lg bg-white p-3 border border-slate-200 dark:bg-slate-900 dark:border-slate-800">
                    <span className="font-semibold text-slate-500">Whisper Actual Output</span>
                    <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">
                      "{latestResult.actual_transcript || '(No speech detected)'}"
                    </p>
                  </div>
                </div>

                {/* Accuracy Matches Pill Badges */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  {latestResult.expected_customer && (
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                        latestResult.customer_match
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                      }`}
                    >
                      {latestResult.customer_match ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      Customer: {latestResult.actual_customer || 'None'} (Expected: {latestResult.expected_customer})
                    </div>
                  )}

                  {latestResult.expected_amount !== null && (
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                        latestResult.amount_match
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                      }`}
                    >
                      {latestResult.amount_match ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      Amount: ₹{latestResult.actual_amount ?? 'None'} (Expected: ₹{latestResult.expected_amount})
                    </div>
                  )}

                  <div
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                      latestResult.intent_match
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    }`}
                  >
                    {latestResult.intent_match ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    )}
                    Intent: {latestResult.actual_intent || 'None'} (Expected: {latestResult.expected_intent})
                  </div>

                  {latestResult.audio_url && (
                    <a
                      href={latestResult.audio_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-slate-200 px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Play className="h-3 w-3" /> Listen Audio
                    </a>
                  )}
                </div>

                {latestResult.error_detail && (
                  <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
                    <strong>Error Diagnostic:</strong> {latestResult.error_detail}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Protocol Matrix Table (All 20 Tests) */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Complete Protocol Matrix (20 Kirana Tests)
            </h3>
            <p className="text-xs text-slate-500">
              Live status across all 5 participating shopkeepers
            </p>
          </div>
          <button
            onClick={handleOpenReport}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
          >
            <FileText className="h-4 w-4" /> Full Report
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3">Shopkeeper</th>
                <th className="px-4 py-3">Lang</th>
                <th className="px-4 py-3">Expected Ground Truth</th>
                <th className="px-4 py-3">Whisper Heard</th>
                <th className="px-4 py-3 text-center">Cust</th>
                <th className="px-4 py-3 text-center">Amt</th>
                <th className="px-4 py-3 text-center">Latency</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
              {evalData?.tests?.map((t) => {
                const isCompleted = t.status === 'COMPLETED';
                return (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">
                      {t.id}
                    </td>
                    <td className="px-4 py-3">
                      <div>{t.participant_name}</div>
                      <div className="text-[10px] text-slate-400">{t.shop_name}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {t.language}
                    </td>
                    <td className="px-4 py-3 max-w-[200px] truncate" title={t.expected_transcript}>
                      "{t.expected_transcript}"
                    </td>
                    <td className="px-4 py-3 max-w-[200px] truncate text-slate-500" title={t.actual_transcript}>
                      {t.actual_transcript ? `"${t.actual_transcript}"` : <span className="italic text-slate-400">Awaiting audio</span>}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {t.customer_match === true && <span className="text-emerald-600 font-bold">✓</span>}
                      {t.customer_match === false && <span className="text-red-500 font-bold">✗</span>}
                      {t.customer_match === null && <span className="text-slate-300">-</span>}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {t.amount_match === true && <span className="text-emerald-600 font-bold">✓</span>}
                      {t.amount_match === false && <span className="text-red-500 font-bold">✗</span>}
                      {t.amount_match === null && <span className="text-slate-300">-</span>}
                    </td>
                    <td className="px-4 py-3 text-center font-mono">
                      {t.latency_ms ? `${t.latency_ms}ms` : '-'}
                    </td>
                    <td className="px-4 py-3">
                      {isCompleted ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> Tested
                        </span>
                      ) : (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          Pending
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => handleSelectTest(t)}
                        className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 transition"
                      >
                        {isCompleted ? 'Re-test' : 'Record'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Markdown Report Modal */}
      {reportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="relative max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900 flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  HISARO Human Voice Validation Report
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadReport}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500"
                >
                  <Download className="h-3.5 w-3.5" /> Download .md
                </button>
                <button
                  onClick={() => setReportModalOpen(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950">
              {reportLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
                </div>
              ) : (
                <pre className="whitespace-pre-wrap">{reportText}</pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
