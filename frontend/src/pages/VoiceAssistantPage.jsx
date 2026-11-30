import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bot,
  CheckCircle2,
  Edit3,
  HelpCircle,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PackagePlus,
  Radio,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Truck,
  User,
  UserPlus,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import LanguageSelect from '../i18n/LanguageSelect';
import { ALL_LANGUAGES, getLanguageMeta } from '../i18n/languages';
import { ttsService } from '../services/ttsService';
import { createContinuousVoiceController } from '../services/continuousVoiceService';
import {
  WAKE_ENGINE_OPTIONS,
  checkMicrophonePermission,
  createWakeWordListener,
  getWakeWordCapability,
  requestMicrophoneAccess,
} from '../services/wakeWordService';
import { TRANSACTION_META, formatINR, generateIdempotencyKey } from '../utils/formatters';
import {
  getSpeechRecognitionCtor,
  isMediaRecorderSupported,
  isSpeechRecognitionSupported,
  mapMicPermissionError,
  mapSpeechError,
  pickSupportedAudioMimeType,
} from '../utils/speech';

const PROMPT_EXAMPLES = [
  { label: 'Udhaar (Hindi)', text: 'Ramesh ko 200 rupaye udhaar likho.' },
  { label: 'Follow-up', text: 'Ramesh ka udhaar kitna hai?' },
  { label: 'Pronoun Follow-up', text: 'Usne abhi 500 diye.' },
  { label: 'Voice Confirm', text: 'Haan.' },
  { label: 'Sale', text: 'Aaj 1500 ki sale hui.' },
  { label: 'Inventory', text: 'Rice ke 10 packets add karo.' },
  { label: 'Profit', text: 'Aaj kitna profit hua?' },
  { label: 'Telugu (తెలుగు)', text: 'రమేష్కు 200 రూపాయల అప్పు రాయండి.' },
];

const FLOW_STAGES = [
  { id: 'LISTENING', label: 'Listening' },
  { id: 'UNDERSTANDING', label: 'Understanding' },
  { id: 'RESPONSE', label: 'Response' },
  { id: 'CONFIRMATION', label: 'Confirmation' },
  { id: 'SAVING', label: 'Saving' },
  { id: 'SUCCESS', label: 'Success' },
];

const CONVERSATION_STATES = [
  'IDLE',
  'WAKE_DETECTED',
  'LISTENING_COMMAND',
  'PROCESSING',
  'AWAITING_CONFIRMATION',
  'LISTENING_CONFIRMATION',
  'SAVING',
  'SPEAKING',
  'CONTINUOUS_LISTENING',
  'ERROR',
];

export default function VoiceAssistantPage({
  customers = [],
  products = [],
  suppliers = [],
  speechLanguage,
  autoSpeak,
  onChangeLanguage,
  onToggleAutoSpeak,
  pendingSampleCommand,
  onConsumeSampleCommand,
  onDataChanged,
  onQuickAddCustomer,
  onOpenVoiceValidation,
}) {
  const { t } = useI18n();
  const recognitionSupported = isSpeechRecognitionSupported();
  const recorderSupported = isMediaRecorderSupported();
  const ttsSupported = ttsService.isSupported();

  const voiceMeta = getLanguageMeta(speechLanguage);
  const voiceSttAvailable =
    voiceMeta.whisperSupported || (recognitionSupported && voiceMeta.browserSttSupported);
  const ttsVoiceAvailable = ttsSupported && ttsService.hasVoiceFor(voiceMeta.bcp47);

  const [conversationId] = useState(() => `conv-${Date.now().toString(36)}`);
  const [flowStage, setFlowStage] = useState('IDLE'); // IDLE | LISTENING | UNDERSTANDING | RESPONSE | CONFIRMATION | SAVING | SUCCESS
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [wakeEngine, setWakeEngine] = useState(WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER);
  const [backendWakeStatus, setBackendWakeStatus] = useState(null);
  const [wakePhrase, setWakePhrase] = useState('Hey Hisaro');
  const [wakeStatus, setWakeStatus] = useState('off'); // off | starting | active | paused | restarting | unavailable | error | unsupported
  const [wakeError, setWakeError] = useState('');
  const [wakeAudioLevel, setWakeAudioLevel] = useState(0);
  const [convState, setConvState] = useState('IDLE');
  const [handsFreeMode, setHandsFreeMode] = useState(false);
  const [micConnStatus, setMicConnStatus] = useState('disconnected'); // disconnected | connecting | connected | denied | error
  const [lastSpokenText, setLastSpokenText] = useState('');
  const [browserSpeechUnavailable, setBrowserSpeechUnavailable] = useState({
    unavailable: false,
    code: '',
    reason: '',
  });
  const [recognizedBeforeProcess, setRecognizedBeforeProcess] = useState(null);

  const wakeCapability = getWakeWordCapability(voiceMeta.bcp47, wakeEngine, backendWakeStatus);
  const [micPermission, setMicPermission] = useState('checking');
  const [recognitionStarted, setRecognitionStarted] = useState(false);
  const [lastRecognizedSpeech, setLastRecognizedSpeech] = useState('');
  const [wakeLiveTranscript, setWakeLiveTranscript] = useState('');
  const [lastRecognitionError, setLastRecognitionError] = useState('');
  const [wakeDetectedInfo, setWakeDetectedInfo] = useState({
    detected: false,
    phrase: '',
    timestamp: '',
  });
  const [diagnosticEvents, setDiagnosticEvents] = useState([]);
  const [showDiagnostics, setShowDiagnostics] = useState(true);

  const [sttStatus, setSttStatus] = useState({
    available: false,
    provider: 'checking',
    label: 'Checking speech service...',
  });
  const [engineMode, setEngineMode] = useState('auto');
  const [listening, setListening] = useState(false);
  const [capturePhase, setCapturePhase] = useState('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [waveformBars, setWaveformBars] = useState([20, 32, 46, 30, 56, 40, 50, 28, 42, 34, 24, 18]);

  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [lastProvider, setLastProvider] = useState('');
  const [speechError, setSpeechError] = useState('');
  const [parseResult, setParseResult] = useState(null);
  const [editingPreview, setEditingPreview] = useState(false);
  const [draftPreview, setDraftPreview] = useState(null);
  const [savedBanner, setSavedBanner] = useState(null);
  const [actionError, setActionError] = useState('');
  const [duplicateWarning, setDuplicateWarning] = useState('');
  const [messages, setMessages] = useState([
    {
      id: 'welcome-msg',
      role: 'assistant',
      text: 'Namaste! Tap the microphone (or enable "Hey Hisaro" below) and speak naturally in Hindi, Telugu, English, or Hinglish.',
      time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const audioCtxRef = useRef(null);
  const meterFrameRef = useRef(null);
  const timerIntervalRef = useRef(null);
  const wakeListenerRef = useRef(null);
  const chatEndRef = useRef(null);

  const finalTranscriptRef = useRef('');
  const nativeFailedRef = useRef(false);
  const userStoppedRef = useRef(false);
  const skipBackendUploadRef = useRef(false);
  const handsFreeConfirmRef = useRef(false);
  const continuousCtrlRef = useRef(null);
  const handsFreeModeRef = useRef(false);
  const pendingPreviewRef = useRef(null);
  const convStateRef = useRef('IDLE');
  const voiceMetaRef = useRef(voiceMeta);
  const autoSpeakRef = useRef(autoSpeak);
  const audioMimeRef = useRef({ mimeType: '', ext: 'webm' });

  useEffect(() => {
    voiceMetaRef.current = voiceMeta;
    continuousCtrlRef.current?.setConfig({ language: voiceMeta.bcp47, wakePhrase });
  }, [voiceMeta, wakePhrase]);

  useEffect(() => {
    autoSpeakRef.current = autoSpeak;
  }, [autoSpeak]);

  useEffect(() => {
    handsFreeModeRef.current = handsFreeMode;
  }, [handsFreeMode]);

  useEffect(() => {
    let active = true;
    api
      .getVoiceStatus()
      .then((res) => {
        if (active) setSttStatus(res);
      })
      .catch(() => {
        if (active) {
          setSttStatus({
            available: false,
            provider: 'unavailable',
            label: 'Backend STT unreachable',
          });
        }
      });
    api
      .getWakeStatus()
      .then((res) => {
        if (active) setBackendWakeStatus(res);
      })
      .catch(() => {
        if (active) {
          setBackendWakeStatus({
            local_wake_available: false,
            engine: 'unavailable',
            label: 'Backend wake check unreachable',
          });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (pendingSampleCommand) {
      setTranscript(pendingSampleCommand);
      onConsumeSampleCommand?.();
      handleAnalyzeCommand(pendingSampleCommand, 'Quick Sample');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSampleCommand]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  function pushDiagnosticEvent(source, eventName, detail = '', explicitTs = null) {
    const timestamp = explicitTs || new Date().toISOString();
    setDiagnosticEvents((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        source,
        event: eventName,
        timestamp,
        detail,
      },
      ...prev.slice(0, 15),
    ]);
  }

  useEffect(() => {
    checkMicrophonePermission().then((perm) => setMicPermission(perm));
  }, []);

  function setConversationState(nextState) {
    convStateRef.current = nextState;
    setConvState(nextState);
  }

  function buildPendingPreviewPayload(previewObj = draftPreview, fallbackText = '') {
    if (!previewObj) return null;
    return {
      action_type: previewObj.action_type,
      transaction_type: previewObj.action_type === 'TRANSACTION' ? previewObj.transaction_type : null,
      payment_mode: previewObj.payment_mode || 'CASH',
      amount: previewObj.amount ? Number(previewObj.amount) : null,
      customer_id: previewObj.customer_id ? Number(previewObj.customer_id) : null,
      customer_name:
        customers.find((c) => c.id === Number(previewObj.customer_id))?.name ||
        previewObj.customer_name ||
        null,
      supplier_id: previewObj.supplier_id ? Number(previewObj.supplier_id) : null,
      supplier_name:
        suppliers.find((s) => s.id === Number(previewObj.supplier_id))?.name ||
        previewObj.supplier_name ||
        null,
      product_id: previewObj.product_id ? Number(previewObj.product_id) : null,
      product_name:
        products.find((p) => p.id === Number(previewObj.product_id))?.name ||
        previewObj.product_name ||
        null,
      quantity: previewObj.quantity ? Number(previewObj.quantity) : null,
      unit: previewObj.unit || 'kg',
      expense_category: previewObj.expense_category || 'Other',
      description: previewObj.description || fallbackText,
      idempotency_key: previewObj.idempotency_key,
    };
  }

  function speakAndContinue({ text, language = voiceMetaRef.current.bcp47, nextState, nextCaptureMode }) {
    continuousCtrlRef.current?.setMode('paused');
    if (text) setLastSpokenText(text);

    const proceed = () => {
      setIsSpeaking(false);
      if (!handsFreeModeRef.current || !continuousCtrlRef.current) return;
      // Brief 260ms echo guard so speaker output never leaks into microphone capture
      setTimeout(() => {
        if (!handsFreeModeRef.current || !continuousCtrlRef.current) return;
        const targetState = nextState || 'CONTINUOUS_LISTENING';
        const targetMode = nextCaptureMode || 'command';
        setConversationState(targetState);
        setFlowStage(
          targetMode === 'confirmation'
            ? 'CONFIRMATION'
            : targetMode === 'command'
              ? 'LISTENING'
              : 'IDLE',
        );
        continuousCtrlRef.current.setMode(targetMode);
      }, 260);
    };

    if (autoSpeakRef.current && ttsSupported && text) {
      setConversationState('SPEAKING');
      ttsService.speak({
        text,
        language,
        onStart: () => setIsSpeaking(true),
        onEnd: proceed,
        onError: proceed,
      });
    } else {
      setTimeout(proceed, 120);
    }
  }

  function stopHandsFreeSession(reason = 'User stopped hands-free mode') {
    handsFreeConfirmRef.current = false;
    handsFreeModeRef.current = false;
    setHandsFreeMode(false);
    setWakeEnabled(false);
    if (continuousCtrlRef.current) {
      continuousCtrlRef.current.destroy();
      continuousCtrlRef.current = null;
    }
    if (wakeListenerRef.current) {
      wakeListenerRef.current.stop();
      wakeListenerRef.current = null;
    }
    ttsService.stop();
    setIsSpeaking(false);
    setRecognitionStarted(false);
    setWakeAudioLevel(0);
    setAudioLevel(0);
    setMicConnStatus('disconnected');
    setWakeStatus('off');
    setConversationState('IDLE');
    setFlowStage('IDLE');
    pushDiagnosticEvent('Continuous', 'stopped', reason);
  }

  async function handleContinuousAudio({ mode, audioBlob, filename }) {
    if (!handsFreeModeRef.current) return;
    setConversationState('PROCESSING');
    setFlowStage('UNDERSTANDING');
    setProcessing(true);
    setSpeechError('');
    setActionError('');
    setRecognizedBeforeProcess(null);

    try {
      const lang = voiceMetaRef.current.bcp47;
      const trRes = await api.transcribeVoiceAudio({
        audioBlob,
        filename,
        language: lang,
        conversationId,
        transcribeOnly: true,
      });
      if (!handsFreeModeRef.current) return;

      const providerLabel =
        trRes.provider === 'openai'
          ? 'OpenAI Speech-to-Text'
          : trRes.provider === 'groq'
            ? 'Groq Whisper'
            : 'HISARO Local Whisper';
      setTranscript(trRes.transcript);
      setLastRecognizedSpeech(trRes.transcript);
      setLastProvider(providerLabel);
      setRecognizedBeforeProcess({ transcript: trRes.transcript, provider: providerLabel });
      appendMessage('user', trRes.transcript, { provider: providerLabel });
      pushDiagnosticEvent('Whisper', 'transcribed', `"${trRes.transcript}"`);

      const pendingPayload = pendingPreviewRef.current;
      const convRes = await api.convertVoice({
        transcript: trRes.transcript,
        language: lang,
        conversationId,
        pendingPreview: pendingPayload,
      });
      if (!handsFreeModeRef.current) return;

      const outcome = applyConverseResult(convRes, trRes.transcript, providerLabel, {
        skipSpeak: true,
      });

      if (convRes?.stage === 'SUCCESS') {
        setConversationState('SAVING');
        setTimeout(() => {
          speakAndContinue({
            text: outcome.spoken || 'Done! Transaction saved.',
            language: lang,
            nextState: 'CONTINUOUS_LISTENING',
            nextCaptureMode: 'command',
          });
        }, 120);
      } else if (outcome.nextCaptureMode === 'confirmation') {
        setConversationState('AWAITING_CONFIRMATION');
        speakAndContinue({
          text: outcome.spoken || outcome.assistantText,
          language: lang,
          nextState: 'LISTENING_CONFIRMATION',
          nextCaptureMode: 'confirmation',
        });
      } else {
        speakAndContinue({
          text: outcome.spoken || outcome.assistantText,
          language: lang,
          nextState: 'CONTINUOUS_LISTENING',
          nextCaptureMode: 'command',
        });
      }
    } catch (err) {
      if (!handsFreeModeRef.current) return;
      const errMsg = err?.message || 'Could not process speech. Please try again.';
      setSpeechError(errMsg);
      setLastRecognitionError(errMsg);
      pushDiagnosticEvent('Continuous', 'onerror', errMsg);
      setConversationState('ERROR');

      const fallbackMode = pendingPreviewRef.current ? 'confirmation' : 'command';
      const nextSt = pendingPreviewRef.current ? 'LISTENING_CONFIRMATION' : 'CONTINUOUS_LISTENING';
      const promptText =
        err?.code === 'NO_SPEECH'
          ? 'I could not hear clearly. Please say it again.'
          : 'Sorry, speech processing hit a temporary error. Please try again.';
      speakAndContinue({
        text: promptText,
        language: voiceMetaRef.current.bcp47,
        nextState: nextSt,
        nextCaptureMode: fallbackMode,
      });
    } finally {
      setProcessing(false);
    }
  }

  async function handleToggleWakePhrase() {
    if (handsFreeMode || wakeEnabled) {
      stopHandsFreeSession('User stopped hands-free conversation');
      return;
    }

    setWakeError('');
    setSpeechError('');
    setLastRecognitionError('');
    setWakeLiveTranscript('');
    setBrowserSpeechUnavailable({ unavailable: false, code: '', reason: '' });
    setWakeDetectedInfo({ detected: false, phrase: '', timestamp: '' });

    if (!wakeCapability.supported) {
      setWakeStatus('unavailable');
      setWakeError(wakeCapability.reason);
      setLastRecognitionError(wakeCapability.reason);
      pushDiagnosticEvent('Wake', 'unavailable', wakeCapability.reason);
      return;
    }

    // Use unified single-stream Continuous Hands-Free Controller for Local VAD + Whisper
    if (wakeEngine === WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER) {
      cleanupAudioResources();
      setListening(false);
      setCapturePhase('idle');
      setWakeStatus('starting');
      setConversationState('IDLE');
      handsFreeModeRef.current = true;
      setHandsFreeMode(true);
      setWakeEnabled(true);

      const ctrl = createContinuousVoiceController({
        wakePhrase,
        language: voiceMeta.bcp47,
        checkWakeAudio: api.checkWakeAudio,
        onMicStateChange: (st) => {
          setMicConnStatus(st);
          if (st === 'connected') setMicPermission('granted');
          if (st === 'denied') setMicPermission('denied');
        },
        onAudioLevel: (lvl) => {
          setWakeAudioLevel(lvl);
          setAudioLevel(lvl);
        },
        onDiagnosticEvent: ({ event, timestamp, detail }) => {
          pushDiagnosticEvent('Continuous', event, detail, timestamp);
          if (event === 'onerror' && detail) setLastRecognitionError(detail);
        },
        onWakeDetected: ({ wakePhrase: matchedWake, trailingCommand, engine: detectedEngine }) => {
          setConversationState('WAKE_DETECTED');
          setWakeStatus('paused');
          setRecognitionStarted(false);
          setWakeDetectedInfo({
            detected: true,
            phrase: `${matchedWake} (${detectedEngine})`,
            timestamp: new Date().toLocaleTimeString('en-IN'),
          });

          if (trailingCommand && trailingCommand.length >= 3) {
            setTranscript(trailingCommand);
            setRecognizedBeforeProcess({
              transcript: trailingCommand,
              provider: 'Hey Hisaro Wake + Command',
            });
            handleAnalyzeCommand(trailingCommand, 'Wake Phrase');
          } else {
            const greeting =
              voiceMetaRef.current.code === 'te'
                ? 'అవును, నేను వింటున్నాను. మీరు ఏం చేయాలనుకుంటున్నారు?'
                : voiceMetaRef.current.code === 'hi'
                  ? 'Haan, main sun rahi hoon. Aap kya record karna chahte hain?'
                  : "Yes, I'm listening. What would you like to do?";
            appendMessage('assistant', greeting, { tag: 'Wake Activated' });
            speakAndContinue({
              text: greeting,
              language: voiceMetaRef.current.bcp47,
              nextState: 'LISTENING_COMMAND',
              nextCaptureMode: 'command',
            });
          }
        },
        onSpeechCaptured: handleContinuousAudio,
        onNoSpeech: ({ mode }) => {
          if (!handsFreeModeRef.current) return;
          if (mode === 'confirmation' && pendingPreviewRef.current) {
            setConversationState('AWAITING_CONFIRMATION');
            speakAndContinue({
              text: 'Please say Yes or Haan to confirm, or No to cancel.',
              language: voiceMetaRef.current.bcp47,
              nextState: 'LISTENING_CONFIRMATION',
              nextCaptureMode: 'confirmation',
            });
          } else {
            setConversationState('IDLE');
            setFlowStage('IDLE');
            setWakeStatus('active');
            setRecognitionStarted(true);
            continuousCtrlRef.current?.setMode('wake');
          }
        },
        onError: ({ code, message }) => {
          setWakeError(message);
          setLastRecognitionError(`${code}: ${message}`);
          setConversationState('ERROR');
          if (code === 'NotAllowedError' || code === 'PermissionDeniedError' || code === 'MEDIA_UNSUPPORTED' || code === 'WAKE_ENGINE_UNAVAILABLE') {
            stopHandsFreeSession(message);
            setWakeStatus('unavailable');
          } else {
            setWakeStatus('error');
          }
        },
      });

      continuousCtrlRef.current = ctrl;
      const ok = await ctrl.init('wake');
      if (ok) {
        setWakeStatus('active');
        setRecognitionStarted(true);
        setConversationState('IDLE');
      }
      return;
    }

    pushDiagnosticEvent(
      'Wake',
      'user-start',
      `Requesting microphone permission for ${wakeEngine} wake detector`,
    );
    const permRes = await requestMicrophoneAccess();
    setMicPermission(permRes.permission);

    if (!permRes.ok) {
      setWakeStatus('error');
      setWakeError(permRes.error);
      setLastRecognitionError(permRes.error);
      setWakeEnabled(false);
      pushDiagnosticEvent('Wake', 'mic-denied', permRes.error);
      return;
    }

    setWakeStatus('starting');
    setWakeEnabled(true);
  }

  useEffect(() => {
    // Only manage legacy separate wake listener when NOT using unified continuous Local VAD controller
    if (wakeEngine === WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER) {
      return undefined;
    }
    if (!wakeEnabled || listening || processing || saving || isSpeaking) {
      if (wakeListenerRef.current) {
        wakeListenerRef.current.stop();
        wakeListenerRef.current = null;
      }
      if (!listening) {
        setRecognitionStarted(false);
      }
      setWakeAudioLevel(0);
      if (wakeEnabled) {
        setWakeStatus((prev) =>
          prev === 'error' || prev === 'unsupported' || prev === 'unavailable' ? prev : 'paused',
        );
      } else {
        setWakeStatus((prev) =>
          prev === 'error' || prev === 'unsupported' || prev === 'unavailable' ? prev : 'off',
        );
      }
      return undefined;
    }

    setWakeError('');
    const listener = createWakeWordListener({
      wakePhrase,
      language: voiceMeta.bcp47,
      engine: wakeEngine,
      checkWakeAudio: api.checkWakeAudio,
      onAudioLevel: (lvl) => setWakeAudioLevel(lvl),
      onStatusChange: (st) => {
        setWakeStatus((prev) => {
          const next = typeof st === 'function' ? st(prev) : st;
          setRecognitionStarted(next === 'active');
          return next;
        });
      },
      onTranscript: ({ transcript: liveText, wakeMatched, matchedPhrase }) => {
        if (liveText) {
          setWakeLiveTranscript(liveText);
          setLastRecognizedSpeech(liveText);
        }
        if (wakeMatched) {
          setWakeDetectedInfo({
            detected: true,
            phrase: matchedPhrase,
            timestamp: new Date().toLocaleTimeString('en-IN'),
          });
        }
      },
      onDiagnosticEvent: ({ event, timestamp, detail }) => {
        pushDiagnosticEvent('Wake', event, detail, timestamp);
        if (event === 'onerror' && detail) {
          setLastRecognitionError(detail);
        }
      },
      onError: (errMsg, code) => {
        const isServiceUnavailable =
          code === 'network' ||
          code === 'service-not-allowed' ||
          code === 'PORCUPINE_UNCONFIGURED' ||
          code === 'WAKE_ENGINE_UNAVAILABLE' ||
          code === 'MEDIA_RECORDER_UNSUPPORTED';
        if (isServiceUnavailable && wakeEngine === WAKE_ENGINE_OPTIONS.BROWSER_SPEECH) {
          setBrowserSpeechUnavailable({ unavailable: true, code, reason: errMsg });
        }
        setWakeError(errMsg);
        setLastRecognitionError(code ? `${code}: ${errMsg}` : errMsg);
        setRecognitionStarted(false);
        setWakeAudioLevel(0);
        setWakeStatus(isServiceUnavailable ? 'unavailable' : 'error');
        setWakeEnabled(false);
      },
      onWake: ({ wakePhrase: matchedWake, trailingCommand, engine: detectedEngine }) => {
        wakeListenerRef.current = null;
        setRecognitionStarted(false);
        setWakeAudioLevel(0);
        setWakeStatus('paused');
        setWakeDetectedInfo({
          detected: true,
          phrase: `${matchedWake} (${detectedEngine || wakeEngine})`,
          timestamp: new Date().toLocaleTimeString('en-IN'),
        });

        if (trailingCommand && trailingCommand.length >= 3) {
          handsFreeConfirmRef.current = true;
          setTranscript(trailingCommand);
          setRecognizedBeforeProcess({
            transcript: trailingCommand,
            provider: 'Hey Hisaro Wake + Command',
          });
          handleAnalyzeCommand(trailingCommand, 'Wake Phrase');
        } else {
          const greeting =
            voiceMeta.code === 'te'
              ? 'చెప్పండి, ఎలా సహాయం చేయాలి?'
              : voiceMeta.code === 'hi'
                ? 'Ji, boliye! Kaise madad karun?'
                : 'Yes, how can I help?';
          handsFreeConfirmRef.current = true;
          appendMessage('assistant', greeting, { tag: 'Wake Activated' });
          let launched = false;
          const launchMic = () => {
            if (launched) return;
            launched = true;
            startListening();
          };
          if (autoSpeak && ttsSupported) {
            ttsService.speak({
              text: greeting,
              language: voiceMeta.bcp47,
              onStart: () => setIsSpeaking(true),
              onEnd: () => {
                setIsSpeaking(false);
                setTimeout(launchMic, 120);
              },
              onError: () => {
                setIsSpeaking(false);
                setTimeout(launchMic, 120);
              },
            });
            setTimeout(launchMic, 2800);
          } else {
            setTimeout(launchMic, 120);
          }
        }
      },
    });
    wakeListenerRef.current = listener;

    return () => {
      listener.stop();
      wakeListenerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    wakeEnabled,
    wakePhrase,
    wakeEngine,
    voiceMeta.bcp47,
    listening,
    processing,
    saving,
    isSpeaking,
  ]);

  // Hands-free follow-up: after Hisaro asks "Confirm karun?" following a wake turn, listen for "Haan" / "Nahi" once TTS ends
  useEffect(() => {
    if (
      flowStage === 'CONFIRMATION' &&
      handsFreeConfirmRef.current &&
      !listening &&
      !processing &&
      !saving &&
      !isSpeaking &&
      voiceSttAvailable
    ) {
      handsFreeConfirmRef.current = false;
      const timer = setTimeout(() => {
        startListening();
      }, 220);
      return () => clearTimeout(timer);
    }
    if (flowStage === 'IDLE' || flowStage === 'SUCCESS') {
      handsFreeConfirmRef.current = false;
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowStage, listening, processing, saving, isSpeaking, voiceSttAvailable]);

  useEffect(() => {
    return () => {
      cleanupAudioResources();
      if (wakeListenerRef.current) wakeListenerRef.current.stop();
      if (continuousCtrlRef.current) continuousCtrlRef.current.destroy();
      ttsService.stop();
    };
  }, []);

  function appendMessage(role, text, extra = {}) {
    const time = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [
      ...prev.slice(-24),
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, role, text, time, ...extra },
    ]);
  }

  function speakResponse(text, lang = voiceMeta.bcp47) {
    if (!autoSpeak || !ttsSupported || !text) return;
    ttsService.speak({
      text,
      language: lang,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  }

  function cleanupAudioResources() {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (meterFrameRef.current) {
      cancelAnimationFrame(meterFrameRef.current);
      meterFrameRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
    setAudioLevel(0);
  }

  function applyConverseResult(
    converseRes,
    userUtterance,
    providerLabel = '',
    { skipSpeak = false } = {},
  ) {
    if (providerLabel) setLastProvider(providerLabel);
    const parsed = converseRes?.parsed || converseRes;

    if (converseRes?.stage === 'SUCCESS' && converseRes?.saved_result) {
      pendingPreviewRef.current = null;
      setFlowStage('SUCCESS');
      setParseResult(null);
      setDraftPreview(null);
      setEditingPreview(false);
      setSavedBanner({
        id: converseRes.saved_result.id,
        spoken_message: converseRes.saved_result.spoken_message,
        subtext: converseRes.saved_result.subtext,
      });
      appendMessage('assistant', converseRes.assistant_message, { tag: 'Saved' });
      if (converseRes.spoken_text) setLastSpokenText(converseRes.spoken_text);
      if (!skipSpeak) speakResponse(converseRes.spoken_text, voiceMeta.bcp47);
      onDataChanged?.();
      return {
        nextState: 'CONTINUOUS_LISTENING',
        nextCaptureMode: 'command',
        spoken: converseRes.spoken_text,
        assistantText: converseRes.assistant_message,
      };
    }

    if (converseRes?.stage === 'CANCELLED') {
      pendingPreviewRef.current = null;
      setFlowStage('IDLE');
      setParseResult(null);
      setDraftPreview(null);
      setEditingPreview(false);
      appendMessage('assistant', converseRes.assistant_message, { tag: 'Cancelled' });
      if (converseRes.spoken_text) setLastSpokenText(converseRes.spoken_text);
      if (!skipSpeak) speakResponse(converseRes.spoken_text, voiceMeta.bcp47);
      return {
        nextState: 'CONTINUOUS_LISTENING',
        nextCaptureMode: 'command',
        spoken: converseRes.spoken_text,
        assistantText: converseRes.assistant_message,
      };
    }

    setParseResult(parsed);
    let nextDraft = null;
    if (parsed?.preview && parsed.status === 'preview') {
      setFlowStage('CONFIRMATION');
      nextDraft = {
        action_type: parsed.preview.action_type || 'TRANSACTION',
        transaction_type: parsed.preview.transaction_type || 'CREDIT',
        payment_mode: parsed.preview.payment_mode || 'CASH',
        amount: parsed.preview.amount ?? '',
        customer_id: parsed.preview.customer_id ?? '',
        customer_name: parsed.preview.customer_name ?? '',
        supplier_id: parsed.preview.supplier_id ?? '',
        supplier_name: parsed.preview.supplier_name ?? '',
        product_id: parsed.preview.product_id ?? '',
        product_name: parsed.preview.product_name ?? '',
        quantity: parsed.preview.quantity ?? '',
        unit: parsed.preview.unit || 'kg',
        expense_category: parsed.preview.expense_category || 'Other',
        description: parsed.preview.description ?? userUtterance,
        idempotency_key: parsed.preview.idempotency_key || generateIdempotencyKey('voice'),
      };
      setDraftPreview(nextDraft);
      pendingPreviewRef.current = parsed.preview;
    } else {
      setDraftPreview(null);
      pendingPreviewRef.current = null;
      setFlowStage(parsed?.status === 'error' ? 'IDLE' : 'RESPONSE');
    }

    const assistantText = converseRes?.assistant_message || parsed?.message || '';
    if (assistantText) {
      appendMessage('assistant', assistantText, {
        contextName: converseRes?.resolved_customer_name || undefined,
      });
    }
    const spoken = converseRes?.spoken_text || parsed?.spoken_text;
    if (spoken) {
      setLastSpokenText(spoken);
      if (!skipSpeak) speakResponse(spoken, voiceMeta.bcp47);
    }

    return {
      nextState: nextDraft ? 'LISTENING_CONFIRMATION' : 'CONTINUOUS_LISTENING',
      nextCaptureMode: nextDraft ? 'confirmation' : 'command',
      spoken,
      assistantText,
    };
  }

  async function handleAnalyzeCommand(rawText, providerLabel = 'Manual Input') {
    const text = (rawText ?? transcript).trim();
    if (!text) {
      setActionError('Please speak a command or type one in the input box first.');
      return;
    }

    setProcessing(true);
    setFlowStage('UNDERSTANDING');
    if (handsFreeModeRef.current) setConversationState('PROCESSING');
    setActionError('');
    setDuplicateWarning('');
    setSavedBanner(null);
    setEditingPreview(false);
    appendMessage('user', text, { provider: providerLabel });

    try {
      const pendingPayload =
        draftPreview && parseResult?.status === 'preview'
          ? buildPendingPreviewPayload(draftPreview, text)
          : pendingPreviewRef.current;

      const res = await api.convertVoice({
        transcript: text,
        language: voiceMeta.bcp47,
        conversationId,
        pendingPreview: pendingPayload,
      });
      const outcome = applyConverseResult(res, text, providerLabel, {
        skipSpeak: handsFreeModeRef.current,
      });
      if (handsFreeModeRef.current && continuousCtrlRef.current) {
        if (outcome.nextCaptureMode === 'confirmation') {
          setConversationState('AWAITING_CONFIRMATION');
        } else if (res?.stage === 'SUCCESS') {
          setConversationState('SAVING');
        }
        speakAndContinue({
          text: outcome.spoken || outcome.assistantText,
          language: voiceMetaRef.current.bcp47,
          nextState: outcome.nextState,
          nextCaptureMode: outcome.nextCaptureMode,
        });
      }
    } catch (err) {
      setFlowStage('IDLE');
      const errMsg = err.message || 'Unable to process command.';
      setActionError(errMsg);
      appendMessage('assistant', errMsg, { tag: 'Error' });
      if (handsFreeModeRef.current) setConversationState('ERROR');
    } finally {
      setProcessing(false);
    }
  }

  async function uploadAndTranscribe(audioBlob) {
    setCapturePhase('transcribing');
    setFlowStage('UNDERSTANDING');
    setProcessing(true);
    setSpeechError('');
    setActionError('');
    setRecognizedBeforeProcess(null);
    pushDiagnosticEvent(
      'Whisper',
      'transcribing',
      `Uploading ${(audioBlob.size / 1024).toFixed(1)} KB audio (${voiceMeta.bcp47})`,
    );
    try {
      const res = await api.transcribeVoiceAudio({
        audioBlob,
        filename: `hisaro-voice.${audioMimeRef.current.ext}`,
        language: voiceMeta.bcp47,
        conversationId,
        transcribeOnly: true,
      });
      const providerLabel =
        res.provider === 'openai'
          ? 'OpenAI Speech-to-Text'
          : res.provider === 'groq'
            ? 'Groq Whisper'
            : 'HISARO Local Whisper';
      setTranscript(res.transcript);
      setLastRecognizedSpeech(res.transcript);
      setLastProvider(providerLabel);
      setRecognizedBeforeProcess({
        transcript: res.transcript,
        raw_transcript: res.raw_transcript || res.transcript,
        duration_seconds: res.duration_seconds,
        provider: providerLabel,
      });
      pushDiagnosticEvent('Whisper', 'transcribed', `"${res.transcript}" (${providerLabel})`);
      setCapturePhase('idle');
      // Allow UI to paint recognized transcript cleanly before converting to structured transaction
      await new Promise((resolve) => setTimeout(resolve, 150));
      await handleAnalyzeCommand(res.transcript, providerLabel);
    } catch (err) {
      setFlowStage('IDLE');
      const errMsg =
        err.message || 'Could not transcribe audio. You can type your command below.';
      setSpeechError(errMsg);
      pushDiagnosticEvent('Whisper', 'error', errMsg);
    } finally {
      setProcessing(false);
      setCapturePhase('idle');
    }
  }

  function startAudioLevelMeter(stream) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        if (!audioCtxRef.current) return;
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i += 1) {
          sum += dataArray[i];
        }
        const avg = sum / dataArray.length;
        setAudioLevel(Math.min(100, Math.round((avg / 90) * 100)));
        const bars = Array.from({ length: 12 }, (_, idx) => {
          const bin = dataArray[Math.min(dataArray.length - 1, idx * 4)] || 0;
          return Math.max(15, Math.min(100, Math.round((bin / 220) * 100)));
        });
        setWaveformBars(bars);
        meterFrameRef.current = requestAnimationFrame(updateMeter);
      };
      updateMeter();
    } catch {
      // ignore AudioContext visualization errors
    }
  }

  async function startListening() {
    if (handsFreeModeRef.current || continuousCtrlRef.current) {
      stopHandsFreeSession('Switched to manual microphone fallback');
    }
    setSpeechError('');
    setActionError('');
    setSavedBanner(null);
    setDuplicateWarning('');
    setLastProvider('');
    ttsService.stop();
    setIsSpeaking(false);

    if (wakeListenerRef.current) {
      wakeListenerRef.current.stop();
      wakeListenerRef.current = null;
    }

    if (!voiceSttAvailable) {
      setSpeechError(
        t('voice.unsupportedVoiceBanner', {
          language: `${voiceMeta.nativeName} (${voiceMeta.name})`,
        }),
      );
      return;
    }

    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    const useNative =
      engineMode === 'auto' &&
      !browserSpeechUnavailable.unavailable &&
      Boolean(SpeechRecognitionCtor) &&
      voiceMeta.browserSttSupported;

    if (!recorderSupported && !SpeechRecognitionCtor) {
      setSpeechError(
        'Neither microphone recording nor browser speech recognition is available in this browser. Please type your command below.',
      );
      return;
    }

    let stream = null;
    if (recorderSupported) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        setMicPermission('granted');
      } catch (err) {
        const perm =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? 'denied'
            : 'error';
        setMicPermission(perm);
        const mapped = mapMicPermissionError(err);
        setSpeechError(mapped);
        setLastRecognitionError(mapped);
        pushDiagnosticEvent('Command', 'mic-denied', mapped);
        return;
      }
    }

    finalTranscriptRef.current = '';
    nativeFailedRef.current = !useNative;
    userStoppedRef.current = false;
    skipBackendUploadRef.current = false;
    audioChunksRef.current = [];
    setInterimTranscript('');
    setTranscript('');
    setRecognizedBeforeProcess(null);
    setRecordingSeconds(0);
    setListening(true);
    setFlowStage('LISTENING');
    setCapturePhase(useNative ? 'browser_live' : 'backend_recording');
    pushDiagnosticEvent(
      'TapToTalk',
      'recording-start',
      useNative ? 'MediaRecorder + Browser SpeechRecognition' : 'MediaRecorder -> HISARO Local Whisper',
    );

    timerIntervalRef.current = setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);

    if (stream) {
      startAudioLevelMeter(stream);
      try {
        const picked = pickSupportedAudioMimeType();
        audioMimeRef.current = picked;
        const recorder = picked.mimeType
          ? new MediaRecorder(stream, { mimeType: picked.mimeType })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = () => {
          const chunks = audioChunksRef.current;
          const shouldSkip = skipBackendUploadRef.current;
          cleanupAudioResources();
          setListening(false);
          setInterimTranscript('');

          if (shouldSkip) {
            setCapturePhase('idle');
            return;
          }
          if (!chunks.length) {
            setCapturePhase('idle');
            setFlowStage('IDLE');
            setSpeechError('No audio was captured. Please check your microphone and try again.');
            return;
          }
          const blob = new Blob(chunks, {
            type: audioMimeRef.current.mimeType || 'audio/webm',
          });
          if (blob.size < 600) {
            setCapturePhase('idle');
            setFlowStage('IDLE');
            setSpeechError(
              'Recorded audio was empty or too short. Please speak clearly for at least 1 second.',
            );
            return;
          }
          uploadAndTranscribe(blob);
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
      } catch (err) {
        mediaRecorderRef.current = null;
        if (!useNative) {
          cleanupAudioResources();
          setListening(false);
          setCapturePhase('idle');
          setFlowStage('IDLE');
          const mimeMsg =
            err?.message ||
            'Audio recording MIME format is not supported in this browser. Please type your command below.';
          setSpeechError(mimeMsg);
          pushDiagnosticEvent('TapToTalk', 'recorder-error', mimeMsg);
        }
      }
    }

    if (useNative && SpeechRecognitionCtor) {
      try {
        const recognition = new SpeechRecognitionCtor();
        recognition.lang = voiceMeta.bcp47;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        const logCmdEvent = (evName, detail = '') => {
          const ts = new Date().toISOString();
          const line = detail
            ? `[HISARO CmdSTT ${ts}] ${evName}: ${detail}`
            : `[HISARO CmdSTT ${ts}] ${evName}`;
          if (evName === 'onerror') {
            console.warn(line);
          } else {
            console.info(line);
          }
          pushDiagnosticEvent('Command', evName, detail, ts);
        };

        recognition.onstart = () => {
          setRecognitionStarted(true);
          logCmdEvent('onstart', `lang=${recognition.lang}, continuous=${recognition.continuous}`);
        };

        recognition.onaudiostart = () => logCmdEvent('onaudiostart');
        recognition.onspeechstart = () => logCmdEvent('onspeechstart');
        recognition.onspeechend = () => logCmdEvent('onspeechend');
        recognition.onaudioend = () => logCmdEvent('onaudioend');

        recognition.onresult = (event) => {
          let interim = '';
          let finalStr = '';
          for (let i = 0; i < event.results.length; i += 1) {
            const piece = event.results[i][0]?.transcript || '';
            if (event.results[i].isFinal) {
              finalStr = `${finalStr} ${piece}`.trim();
            } else {
              interim += piece;
            }
          }
          finalTranscriptRef.current = finalStr;
          const combined = `${finalStr} ${interim}`.trim();
          setTranscript(combined);
          setInterimTranscript(interim);
          if (combined) {
            setLastRecognizedSpeech(combined);
            logCmdEvent('onresult', combined);
          }
        };

        recognition.onerror = (event) => {
          logCmdEvent('onerror', `code=${event.error || 'unknown'}`);
          const errDetail = `${event.error || 'unknown'}: ${mapSpeechError(event.error)}`;
          setLastRecognitionError(errDetail);
          if (event.error === 'network' || event.error === 'service-not-allowed') {
            setBrowserSpeechUnavailable({
              unavailable: true,
              code: event.error,
              reason: mapSpeechError(event.error),
            });
            setWakeStatus((prev) => (prev === 'error' || prev === 'unsupported' ? prev : 'unavailable'));
          }
          if (
            (event.error === 'network' ||
              event.error === 'service-not-allowed' ||
              event.error === 'language-not-supported') &&
            mediaRecorderRef.current &&
            mediaRecorderRef.current.state === 'recording'
          ) {
            nativeFailedRef.current = true;
            setRecognitionStarted(false);
            setCapturePhase('backend_recording');
            setInterimTranscript('');
            return;
          }

          if (event.error === 'not-allowed' || event.error === 'audio-capture') {
            setRecognitionStarted(false);
            skipBackendUploadRef.current = true;
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              mediaRecorderRef.current.stop();
            } else {
              cleanupAudioResources();
              setListening(false);
              setCapturePhase('idle');
              setFlowStage('IDLE');
            }
            setSpeechError(mapSpeechError(event.error));
          }
        };

        recognition.onend = () => {
          setRecognitionStarted(false);
          const captured = (finalTranscriptRef.current || '').trim();
          logCmdEvent('onend', captured ? `captured="${captured}"` : 'no final transcript');
          const hasSufficient =
            captured &&
            captured.split(/\s+/).length >= 2 &&
            (Boolean(captured.match(/\d+/)) ||
              Boolean(captured.match(/(rupaye|rupees|udhaar|likh|paid|jama|sale|stock|appu|baki|khata|batao|kitna)/i)));

          if (userStoppedRef.current && hasSufficient && !nativeFailedRef.current && engineMode === 'auto') {
            skipBackendUploadRef.current = true;
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              mediaRecorderRef.current.stop();
            } else {
              cleanupAudioResources();
              setListening(false);
              setCapturePhase('idle');
            }
            setTranscript(captured);
            handleAnalyzeCommand(captured, 'Browser SpeechRecognition');
          } else if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
            // Browser speech was incomplete or ambiguous; delegate to high-accuracy Whisper
            skipBackendUploadRef.current = false;
            mediaRecorderRef.current.stop();
          } else if (
            !userStoppedRef.current &&
            !nativeFailedRef.current &&
            !mediaRecorderRef.current &&
            captured
          ) {
            cleanupAudioResources();
            setListening(false);
            setCapturePhase('idle');
            setTranscript(captured);
            handleAnalyzeCommand(captured, 'Browser SpeechRecognition');
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
      } catch (err) {
        nativeFailedRef.current = true;
        setRecognitionStarted(false);
        setLastRecognitionError(err?.message || 'Could not start speech recognition.');
        pushDiagnosticEvent('Command', 'onerror', err?.message || 'start() failed');
        if (mediaRecorderRef.current) {
          setCapturePhase('backend_recording');
        } else {
          cleanupAudioResources();
          setListening(false);
          setCapturePhase('idle');
          setFlowStage('IDLE');
          setSpeechError('Could not start speech recognition.');
        }
      }
    }
  }

  function stopListening() {
    userStoppedRef.current = true;
    const capturedBrowserText = (finalTranscriptRef.current || transcript || '').trim();
    const hasSufficientBrowserText =
      capturedBrowserText &&
      capturedBrowserText.split(/\s+/).length >= 2 &&
      (Boolean(capturedBrowserText.match(/\d+/)) ||
        Boolean(capturedBrowserText.match(/(rupaye|rupees|udhaar|likh|paid|jama|sale|stock|appu|baki|khata|batao|kitna)/i)));

    if (!nativeFailedRef.current && hasSufficientBrowserText && engineMode === 'auto') {
      skipBackendUploadRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      } else {
        cleanupAudioResources();
        setListening(false);
        setCapturePhase('idle');
      }
      setTranscript(capturedBrowserText);
      setRecognizedBeforeProcess({
        transcript: capturedBrowserText,
        provider: 'Browser SpeechRecognition',
      });
      handleAnalyzeCommand(capturedBrowserText, 'Browser SpeechRecognition');
      return;
    }

    // High-accuracy fallback: process recorded audio with backend Whisper STT
    skipBackendUploadRef.current = false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      setCapturePhase('backend_recording');
      mediaRecorderRef.current.stop();
    } else {
      cleanupAudioResources();
      setListening(false);
      setCapturePhase('idle');
      setFlowStage('IDLE');
      setSpeechError('No speech was captured. Please speak closer to the microphone and try again.');
    }
  }

  function cancelListening() {
    userStoppedRef.current = true;
    skipBackendUploadRef.current = true;
    finalTranscriptRef.current = '';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupAudioResources();
      setListening(false);
      setCapturePhase('idle');
    }
    setFlowStage(parseResult?.status === 'preview' ? 'CONFIRMATION' : 'IDLE');
    setInterimTranscript('');
    setSpeechError('');
    ttsService.stop();
    setIsSpeaking(false);
  }

  function handleResetVoice() {
    cancelListening();
    setTranscript('');
    setRecognizedBeforeProcess(null);
    setParseResult(null);
    setDraftPreview(null);
    pendingPreviewRef.current = null;
    setEditingPreview(false);
    setSavedBanner(null);
    setActionError('');
    setDuplicateWarning('');
    setSpeechError('');
    setLastProvider('');
    setFlowStage('IDLE');
    api.clearVoiceContext(conversationId);
  }

  async function confirmAndSave(allowDuplicate = false) {
    if (!draftPreview) return;
    setActionError('');
    setDuplicateWarning('');
    setSaving(true);
    setFlowStage('SAVING');

    try {
      let banner = null;

      if (draftPreview.action_type === 'STOCK_ADD') {
        const qty = Number(draftPreview.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
          setActionError('Quantity must be greater than 0.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        if (!draftPreview.product_id) {
          setActionError('Please select a product.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        const updatedProd = await api.adjustStock(draftPreview.product_id, {
          delta_quantity: qty,
          reason: draftPreview.description || 'Voice stock addition',
          source: 'VOICE',
        });
        const isHi = voiceMeta.code === 'hi';
        const spoken = isHi
          ? `${updatedProd.name} mein ${qty} ${updatedProd.unit} stock add ho gaya. Ab total stock ${updatedProd.quantity} ${updatedProd.unit} hai.`
          : `Added ${qty} ${updatedProd.unit} to ${updatedProd.name}. Total stock is now ${updatedProd.quantity} ${updatedProd.unit}.`;
        banner = {
          id: `STOCK-${updatedProd.id}`,
          spoken_message: spoken,
          subtext: `${updatedProd.quantity} ${updatedProd.unit}`,
        };
      } else if (draftPreview.action_type === 'SUPPLIER_PAYMENT') {
        const amt = Number(draftPreview.amount);
        if (!Number.isFinite(amt) || amt <= 0) {
          setActionError('Payment amount must be greater than ₹0.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        if (!draftPreview.supplier_id) {
          setActionError('Please select a supplier before confirming.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        const savedSup = await api.createSupplierTransaction(draftPreview.supplier_id, {
          txn_type: 'PAYMENT',
          amount: Math.round(amt * 100) / 100,
          description: draftPreview.description || transcript,
          idempotency_key: allowDuplicate
            ? generateIdempotencyKey('voice-sup-dup')
            : draftPreview.idempotency_key,
        });
        const isHi = voiceMeta.code === 'hi';
        const spoken = isHi
          ? `${savedSup.supplier_name} ko ${formatINR(savedSup.amount)} supplier payment record ho gaya.`
          : `Supplier payment of ${formatINR(savedSup.amount)} to ${savedSup.supplier_name} has been saved.`;
        banner = {
          id: savedSup.id,
          spoken_message: spoken,
          subtext: `ID: ${savedSup.id} · Supplier: ${savedSup.supplier_name}`,
        };
      } else if (draftPreview.action_type === 'EXPENSE') {
        const amt = Number(draftPreview.amount);
        if (!Number.isFinite(amt) || amt <= 0) {
          setActionError('Expense amount must be greater than ₹0.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        const savedExp = await api.createExpense({
          category: draftPreview.expense_category || 'Other',
          amount: Math.round(amt * 100) / 100,
          description: draftPreview.description || transcript,
          payment_mode: 'CASH',
          idempotency_key: allowDuplicate
            ? generateIdempotencyKey('voice-exp-dup')
            : draftPreview.idempotency_key,
          source: 'VOICE',
        });
        const isHi = voiceMeta.code === 'hi';
        const spoken = isHi
          ? `${savedExp.category} ka ${formatINR(savedExp.amount)} kharch successfully save ho gaya.`
          : `Recorded ${formatINR(savedExp.amount)} expense under ${savedExp.category}.`;
        banner = {
          id: savedExp.id,
          spoken_message: spoken,
          subtext: `ID: ${savedExp.id} · Category: ${savedExp.category}`,
        };
      } else {
        const numericAmount = Number(draftPreview.amount);
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
          setActionError('Amount must be a valid positive number greater than ₹0.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        const needsCustomer =
          draftPreview.transaction_type === 'CREDIT' || draftPreview.transaction_type === 'PAYMENT';
        if (needsCustomer && !draftPreview.customer_id) {
          setActionError('Please select a customer before confirming.');
          setFlowStage('CONFIRMATION');
          setSaving(false);
          return;
        }
        const saved = await api.createTransaction(
          {
            transaction_type: draftPreview.transaction_type,
            payment_mode:
              draftPreview.transaction_type === 'CREDIT'
                ? 'CREDIT'
                : draftPreview.payment_mode || 'CASH',
            amount: Math.round(numericAmount * 100) / 100,
            customer_id: draftPreview.customer_id ? Number(draftPreview.customer_id) : null,
            description: draftPreview.description || transcript,
            idempotency_key: allowDuplicate
              ? generateIdempotencyKey('voice-dup')
              : draftPreview.idempotency_key,
            source: 'VOICE',
            allow_duplicate: allowDuplicate,
          },
          { language: voiceMeta.bcp47 },
        );
        banner = {
          id: saved.id,
          spoken_message: saved.spoken_message,
          subtext:
            saved.customer_balance !== null && saved.customer_balance !== undefined
              ? `ID: ${saved.id} · ${t('customers.outstandingBalance')}: ${formatINR(saved.customer_balance)}`
              : `ID: ${saved.id}`,
        };
      }

      setSavedBanner(banner);
      setParseResult(null);
      setDraftPreview(null);
      pendingPreviewRef.current = null;
      setEditingPreview(false);
      setFlowStage('SUCCESS');
      api.clearVoiceContext(conversationId);
      appendMessage('assistant', banner.spoken_message, { tag: 'Saved' });
      setLastSpokenText(banner.spoken_message);

      if (handsFreeModeRef.current && continuousCtrlRef.current) {
        setConversationState('SAVING');
        speakAndContinue({
          text: banner.spoken_message,
          language: voiceMetaRef.current.bcp47,
          nextState: 'CONTINUOUS_LISTENING',
          nextCaptureMode: 'command',
        });
      } else {
        speakResponse(banner.spoken_message, voiceMeta.bcp47);
      }

      await onDataChanged?.();
    } catch (err) {
      setFlowStage('CONFIRMATION');
      if (err.code === 'POTENTIAL_DUPLICATE') {
        setDuplicateWarning(err.message);
      } else {
        setActionError(err.message || 'Failed to save to database.');
      }
    } finally {
      setSaving(false);
    }
  }

  function handleCancelPreview() {
    setParseResult(null);
    setDraftPreview(null);
    pendingPreviewRef.current = null;
    setEditingPreview(false);
    setActionError('');
    setDuplicateWarning('');
    setFlowStage('IDLE');
    api.clearVoiceContext(conversationId);
    const cancelText = 'Cancelled. Nothing was saved.';
    appendMessage('assistant', cancelText, { tag: 'Cancelled' });
    setLastSpokenText(cancelText);
    ttsService.stop();
    setIsSpeaking(false);
    if (handsFreeModeRef.current && continuousCtrlRef.current) {
      speakAndContinue({
        text: cancelText,
        language: voiceMetaRef.current.bcp47,
        nextState: 'CONTINUOUS_LISTENING',
        nextCaptureMode: 'command',
      });
    }
  }

  const formatTimer = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header, Language & Wake-Word Controls */}
      <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs sm:p-6 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-xl font-extrabold">{t('voice.title')}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
              {t('voice.subtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenVoiceValidation && (
              <button
                type="button"
                onClick={onOpenVoiceValidation}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border dark:border-emerald-800 transition"
                title="Open Human Voice Validation Studio"
              >
                <Award className="h-3.5 w-3.5 text-emerald-600" />
                Human QA Studio
              </button>
            )}

            <select
              value={engineMode}
              onChange={(e) => setEngineMode(e.target.value)}
              disabled={listening}
              aria-label="Speech recognition mode"
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
            >
              <option value="auto">Auto (Browser Live + Backend STT)</option>
              <option value="backend">Backend Audio STT</option>
            </select>

            {isSpeaking && (
              <button
                type="button"
                onClick={() => {
                  ttsService.stop();
                  setIsSpeaking(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-700"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop Speaking
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (autoSpeak) {
                  ttsService.stop();
                  setIsSpeaking(false);
                }
                onToggleAutoSpeak();
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                autoSpeak
                  ? 'border-emerald-200 bg-[#E8F7F0] text-[#14532D] dark:border-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
                  : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-emerald-800 dark:bg-emerald-950'
              }`}
            >
              {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              {autoSpeak ? t('voice.voiceOutputOn') : 'Muted'}
            </button>
          </div>
        </div>

        {/* Language Selector */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-center">
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              {t('voice.voiceInputLang')}
            </label>
            <LanguageSelect
              value={voiceMeta.bcp47}
              onChange={onChangeLanguage}
              disabled={listening}
              ariaLabel={t('voice.voiceInputLang')}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 sm:col-span-7 sm:pt-5">
            {['hi-IN', 'te-IN', 'en-IN']
              .map((code) => ALL_LANGUAGES.find((l) => l.bcp47 === code))
              .filter(Boolean)
              .map((lang) => (
                <button
                  key={lang.bcp47}
                  type="button"
                  disabled={listening}
                  onClick={() => onChangeLanguage(lang.bcp47)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    voiceMeta.bcp47 === lang.bcp47
                      ? 'bg-[#14532D] text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                  }`}
                >
                  {lang.nativeName} ({lang.name})
                </button>
              ))}
            <span className="inline-flex items-center rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#14532D] dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              + Hinglish & Mixed-Language Active
            </span>
          </div>
        </div>

        {/* Opt-in Wake Phrase Bar ("Hey Hisaro") */}
        <div className="mt-4 rounded-xl border border-emerald-100 bg-[#F8FAF8] p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/40">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex items-start gap-2.5">
              <Radio
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  wakeStatus === 'active' && recognitionStarted
                    ? 'animate-pulse text-[#16A34A]'
                    : wakeStatus === 'paused'
                      ? 'text-emerald-600'
                      : wakeStatus === 'unavailable' ||
                          wakeStatus === 'error' ||
                          wakeStatus === 'unsupported'
                        ? 'text-amber-600'
                        : 'text-[#14532D] dark:text-emerald-300'
                }`}
              />
              <div>
                <p className="text-xs font-bold text-slate-800 dark:text-emerald-100">
                  Hands-Free Wake Phrase (
                  {wakeStatus === 'active' && recognitionStarted
                    ? `Listening for "${wakePhrase}"...`
                    : wakeStatus === 'paused'
                      ? 'Paused (Command Active)'
                      : wakeStatus === 'starting' || wakeStatus === 'restarting'
                        ? 'Starting wake engine...'
                        : wakeStatus === 'unavailable'
                          ? 'Unavailable'
                          : wakeStatus === 'error'
                            ? 'Error'
                            : wakeStatus === 'unsupported'
                              ? 'Unsupported'
                              : 'Optional · Off'}
                  )
                </p>
                <p className="text-[11px] text-slate-500 dark:text-emerald-200/70">
                  {wakeCapability.reason}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={wakeEngine}
                onChange={(e) => {
                  if (wakeEnabled) handleToggleWakePhrase();
                  setWakeEngine(e.target.value);
                  setWakeStatus('off');
                  setWakeError('');
                }}
                disabled={listening}
                aria-label="Wake-word engine"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
              >
                <option value={WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER}>
                  Local VAD + HISARO Whisper
                </option>
                <option value={WAKE_ENGINE_OPTIONS.BROWSER_SPEECH}>
                  Browser SpeechRecognition
                </option>
                <option value={WAKE_ENGINE_OPTIONS.PORCUPINE_WEB}>
                  Picovoice Porcupine (Key Req.)
                </option>
              </select>
              <input
                type="text"
                value={wakePhrase}
                onChange={(e) => setWakePhrase(e.target.value)}
                disabled={wakeEnabled}
                aria-label="Wake phrase"
                className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold dark:border-emerald-800 dark:bg-emerald-950"
              />
              <button
                type="button"
                disabled={(!wakeCapability.supported && !wakeEnabled) || (listening && !wakeEnabled)}
                onClick={handleToggleWakePhrase}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition disabled:opacity-40 ${
                  wakeEnabled && wakeStatus === 'active' && recognitionStarted
                    ? 'bg-[#16A34A] text-white hover:bg-[#14532D]'
                    : wakeEnabled
                      ? 'bg-amber-600 text-white hover:bg-amber-700'
                      : wakeStatus === 'unavailable'
                        ? 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : wakeStatus === 'error'
                          ? 'border border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                }`}
              >
                {wakeEnabled
                  ? 'Stop Hands-Free'
                  : wakeStatus === 'unavailable'
                    ? 'Wake Unavailable'
                    : wakeStatus === 'error'
                      ? 'Retry Wake Phrase'
                      : 'Start Hands-Free ("Hey Hisaro")'}
              </button>
            </div>
          </div>

          {wakeStatus === 'active' && recognitionStarted && wakeEngine === WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER && (
            <div className="mt-2.5 flex items-center gap-3 rounded-lg border border-emerald-200/80 bg-white px-3 py-2 text-xs dark:border-emerald-800 dark:bg-emerald-950/70">
              <span className="shrink-0 font-semibold text-[#14532D] dark:text-emerald-300">
                Local VAD Mic:
              </span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-emerald-900">
                <div
                  className="h-full rounded-full bg-[#16A34A] transition-all duration-75"
                  style={{ width: `${Math.max(4, wakeAudioLevel)}%` }}
                />
              </div>
              <span className="shrink-0 text-[11px] text-slate-500">
                {wakeLiveTranscript ? `Heard: "${wakeLiveTranscript}"` : 'Waiting for "Hey Hisaro"...'}
              </span>
            </div>
          )}

          {wakeEngine === WAKE_ENGINE_OPTIONS.BROWSER_SPEECH && (wakeStatus === 'active' || wakeLiveTranscript) && (
            <div className="mt-2.5 rounded-lg border border-emerald-200/80 bg-white px-3 py-2 text-xs dark:border-emerald-800 dark:bg-emerald-950/70">
              <span className="font-semibold text-[#14532D] dark:text-emerald-300">
                Live Wake Transcript:{' '}
              </span>
              <span className="text-slate-700 dark:text-emerald-100">
                {wakeLiveTranscript || 'Waiting for speech... say "Hey Hisaro"'}
              </span>
            </div>
          )}

          {wakeError && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>{wakeError}</span>
            </div>
          )}
        </div>

        {/* Live Speech & Wake Diagnostics Panel */}
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-emerald-200/80">
              Speech &amp; Wake Diagnostics
            </span>
            <button
              type="button"
              onClick={() => setShowDiagnostics((prev) => !prev)}
              className="text-[11px] font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
            >
              {showDiagnostics ? 'Hide Details' : 'Show Details'}
            </button>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
            <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-emerald-950/60">
              <span className="block text-[10px] text-slate-400">Mic Permission</span>
              <span
                className={`font-bold ${
                  micPermission === 'granted'
                    ? 'text-emerald-700'
                    : micPermission === 'denied'
                      ? 'text-red-600'
                      : 'text-slate-700 dark:text-emerald-100'
                }`}
              >
                {micPermission}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-emerald-950/60">
              <span className="block text-[10px] text-slate-400">Wake / Speech Engine</span>
              <span className="font-bold text-slate-700 dark:text-emerald-100">
                {wakeEngine === WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER
                  ? `Local VAD + Whisper (${wakeStatus})`
                  : wakeEngine === WAKE_ENGINE_OPTIONS.PORCUPINE_WEB
                    ? `Porcupine Web (${wakeStatus})`
                    : wakeCapability.hasSpeechRecognition
                      ? `WebSpeech (${wakeStatus}${wakeCapability.supportsContinuous ? ', continuous' : ''})`
                      : 'Unsupported in browser'}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-emerald-950/60">
              <span className="block text-[10px] text-slate-400">Wake Listener Active</span>
              <span
                className={`font-bold ${recognitionStarted ? 'text-emerald-700' : 'text-slate-600'}`}
              >
                {recognitionStarted
                  ? 'Yes (listening)'
                  : wakeStatus === 'paused'
                    ? 'Paused (command active)'
                    : 'No'}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-emerald-950/60">
              <span className="block text-[10px] text-slate-400">Wake Phrase Detected</span>
              <span
                className={`font-bold ${
                  wakeDetectedInfo.detected ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {wakeDetectedInfo.detected
                  ? `Yes ("${wakeDetectedInfo.phrase}" @ ${wakeDetectedInfo.timestamp})`
                  : 'No'}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-emerald-950/60">
              <span className="block text-[10px] text-slate-400">Last Recognized Speech</span>
              <span className="block truncate font-semibold text-slate-700 dark:text-emerald-100">
                {wakeLiveTranscript || interimTranscript || lastRecognizedSpeech || 'None yet'}
              </span>
            </div>
            <div className="rounded-lg bg-white px-2.5 py-1.5 dark:bg-emerald-950/60">
              <span className="block text-[10px] text-slate-400">Last Recognition Error</span>
              <span
                className={`block truncate font-semibold ${
                  lastRecognitionError ? 'text-red-600' : 'text-slate-500'
                }`}
              >
                {lastRecognitionError || 'None'}
              </span>
            </div>
          </div>

          {showDiagnostics && diagnosticEvents.length > 0 && (
            <div className="mt-2 max-h-28 overflow-y-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[10px] text-slate-600 dark:border-emerald-900/60 dark:bg-emerald-950/80 dark:text-emerald-200/80">
              {diagnosticEvents.map((item) => (
                <div key={item.id} className="truncate">
                  [{item.timestamp.slice(11, 23)}] [{item.source}] {item.event}
                  {item.detail ? `: ${item.detail}` : ''}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Status Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2 text-xs text-slate-600 dark:bg-emerald-950/50 dark:text-emerald-200/80">
          <span>
            {voiceMeta.nativeName} ({voiceMeta.name} · {voiceMeta.script})
            {lastProvider && ` · ${lastProvider}`}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 font-semibold ${
              voiceSttAvailable ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                voiceSttAvailable ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {voiceSttAvailable
              ? `${sttStatus.available ? sttStatus.label : 'Browser STT Ready'}`
              : 'Text Entry Only for this language'}
          </span>
        </div>

        {autoSpeak && ttsSupported && !ttsVoiceAvailable && (
          <p className="mt-2 text-[11px] text-slate-500 dark:text-emerald-200/60">
            {t('voice.noTtsVoiceNotice', { language: voiceMeta.name })}
          </p>
        )}
      </div>

          {isOffline && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Internet connection is offline. Voice cloud services are paused; manual entry will
                resume once connected.
              </span>
            </div>
          )}

          {/* Main Conversational Grid: Siri-like Orb & Controls + Conversation History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Orb, Flow Pipeline & Transcript Input */}
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            {/* 10-State Hands-Free Conversation Machine + Mic Connection Status */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-[#F8FAF8] px-3.5 py-2.5 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/40">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-500 uppercase text-[10px]">State:</span>
                <span
                  data-testid="conversation-state"
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide ${
                    convState === 'ERROR'
                      ? 'bg-red-100 text-red-700'
                      : convState === 'LISTENING_COMMAND' ||
                          convState === 'LISTENING_CONFIRMATION' ||
                          convState === 'CONTINUOUS_LISTENING'
                        ? 'bg-[#16A34A] text-white'
                        : convState === 'SPEAKING' || convState === 'WAKE_DETECTED'
                          ? 'bg-emerald-100 text-[#14532D]'
                          : convState === 'PROCESSING' || convState === 'SAVING'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200/80 text-slate-700 dark:bg-emerald-900 dark:text-emerald-200'
                  }`}
                >
                  {(convState === 'LISTENING_COMMAND' ||
                    convState === 'LISTENING_CONFIRMATION' ||
                    convState === 'CONTINUOUS_LISTENING') && (
                    <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                  )}
                  {convState}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-400 font-semibold uppercase text-[10px]">Mic Stream:</span>
                <span
                  data-testid="mic-connection-status"
                  className={`font-bold ${
                    micConnStatus === 'connected'
                      ? 'text-emerald-700'
                      : micConnStatus === 'denied' || micConnStatus === 'error'
                        ? 'text-red-600'
                        : 'text-slate-600 dark:text-emerald-200/80'
                  }`}
                >
                  {handsFreeMode ? micConnStatus : micPermission === 'granted' ? 'standby' : micPermission}
                </span>
              </div>
            </div>

            {/* 6-Stage Conversation Pipeline Indicator */}
            <div className="mb-6 flex flex-wrap items-center justify-center gap-1.5">
              {FLOW_STAGES.map((st, idx) => {
                const active = flowStage === st.id;
                return (
                  <React.Fragment key={st.id}>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide transition ${
                        active
                          ? 'bg-[#14532D] text-white shadow-xs'
                          : 'bg-slate-100 text-slate-400 dark:bg-emerald-950/60 dark:text-emerald-200/40'
                      }`}
                    >
                      {st.label}
                    </span>
                    {idx < FLOW_STAGES.length - 1 && (
                      <span className="text-[10px] text-slate-300">→</span>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Siri-inspired HISARO Continuous Voice Orb */}
            <div className="flex flex-col items-center text-center">
              <div className="relative flex items-center justify-center">
                {(listening ||
                  processing ||
                  isSpeaking ||
                  (handsFreeMode &&
                    (convState === 'LISTENING_COMMAND' ||
                      convState === 'LISTENING_CONFIRMATION' ||
                      convState === 'CONTINUOUS_LISTENING' ||
                      convState === 'IDLE'))) && (
                  <span
                    className={`absolute h-36 w-36 rounded-full opacity-35 blur-md transition ${
                      listening ||
                      convState === 'LISTENING_COMMAND' ||
                      convState === 'LISTENING_CONFIRMATION' ||
                      convState === 'CONTINUOUS_LISTENING'
                        ? 'animate-ping bg-[#16A34A]'
                        : processing
                          ? 'animate-pulse bg-amber-400'
                          : 'animate-pulse bg-emerald-400'
                    }`}
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (handsFreeMode) {
                      stopHandsFreeSession('User stopped hands-free orb');
                    } else if (wakeEngine === WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER && wakeCapability.supported && !listening) {
                      handleToggleWakePhrase();
                    } else if (listening) {
                      stopListening();
                    } else {
                      startListening();
                    }
                  }}
                  disabled={
                    !handsFreeMode &&
                    (processing || saving || capturePhase === 'transcribing' || !voiceSttAvailable)
                  }
                  className={`relative flex h-28 w-28 items-center justify-center rounded-full text-white shadow-xl transition focus:outline-none focus:ring-4 focus:ring-emerald-200 disabled:cursor-not-allowed disabled:opacity-50 ${
                    listening ||
                    convState === 'LISTENING_COMMAND' ||
                    convState === 'LISTENING_CONFIRMATION' ||
                    convState === 'CONTINUOUS_LISTENING'
                      ? 'animate-mic-pulse bg-[#16A34A] hover:bg-[#14532D]'
                      : handsFreeMode
                        ? 'bg-[#14532D] hover:bg-red-700'
                        : 'bg-gradient-to-br from-[#14532D] to-[#16A34A] hover:scale-[1.03]'
                  }`}
                  aria-label={
                    handsFreeMode
                      ? 'Stop Hands-Free Listening'
                      : listening
                        ? t('voice.listening')
                        : 'Start Hands-Free ("Hey Hisaro")'
                  }
                >
                  {capturePhase === 'transcribing' || processing || convState === 'PROCESSING' ? (
                    <Loader2 className="h-10 w-10 animate-spin" />
                  ) : handsFreeMode && convState === 'IDLE' ? (
                    <Radio className="h-10 w-10 animate-pulse" />
                  ) : listening ? (
                    <MicOff className="h-10 w-10" />
                  ) : (
                    <Mic className="h-10 w-10" />
                  )}
                </button>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {isSpeaking && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#14532D]">
                    <Volume2 className="h-3 w-3 animate-pulse" /> Speaking (Mic Paused)
                  </span>
                )}
                {(processing || convState === 'PROCESSING') && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                    Understanding...
                  </span>
                )}
                <p className="text-base font-bold">
                  {handsFreeMode
                    ? convState === 'IDLE'
                      ? `Waiting for "${wakePhrase}"...`
                      : convState === 'WAKE_DETECTED'
                        ? 'Wake phrase detected!'
                        : convState === 'LISTENING_COMMAND'
                          ? 'Hands-Free Listening — Speak your command...'
                          : convState === 'LISTENING_CONFIRMATION'
                            ? 'Say "Yes / Haan" to confirm or "No / Cancel"...'
                            : convState === 'CONTINUOUS_LISTENING'
                              ? 'Continuous Listening — Ask or record next...'
                              : convState === 'PROCESSING'
                                ? t('voice.processing')
                                : convState === 'SPEAKING'
                                  ? 'Hisaro is speaking...'
                                  : convState === 'SAVING'
                                    ? 'Saving transaction...'
                                    : convState === 'AWAITING_CONFIRMATION'
                                      ? 'Confirm transaction below or by voice'
                                      : 'Hands-Free Error — Ready to retry'
                    : capturePhase === 'transcribing'
                      ? t('voice.transcribing')
                      : capturePhase === 'backend_recording'
                        ? `${t('voice.recordingBackend')} (${formatTimer(recordingSeconds)})`
                        : listening
                          ? `${t('voice.listening')} (${formatTimer(recordingSeconds)})`
                          : processing
                            ? t('voice.processing')
                            : flowStage === 'CONFIRMATION'
                              ? 'Say "Haan" to confirm or "Nahi" to cancel'
                              : 'Tap orb for Hands-Free Continuous Mode'}
                </p>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={listening ? stopListening : startListening}
                  disabled={processing || saving || capturePhase === 'transcribing' || !voiceSttAvailable}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                >
                  <Mic className="h-3.5 w-3.5 text-[#14532D] dark:text-emerald-300" />
                  {listening ? 'Stop Manual Mic' : 'Manual Mic (Emergency Fallback)'}
                </button>
              </div>

              <p className="mt-1.5 text-xs text-slate-500 dark:text-emerald-200/70">
                Single-Stream Continuous VAD + HISARO Local Whisper · {t('voice.neverAutoSaved')}
              </p>

              {lastSpokenText && (
                <div className="mt-3 w-full max-w-md rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2 text-left text-xs dark:border-emerald-800 dark:bg-emerald-950/50">
                  <span className="font-bold text-[#14532D] dark:text-emerald-300">
                    Hisaro Response:{' '}
                  </span>
                  <span className="text-slate-700 dark:text-emerald-100">{lastSpokenText}</span>
                </div>
              )}

              {recognizedBeforeProcess && (
                <div className="mt-2.5 w-full max-w-md rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-left text-xs dark:border-emerald-800 dark:bg-emerald-950/60">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#14532D] dark:text-emerald-300">
                      Recognized Transcript ({recognizedBeforeProcess.provider})
                    </span>
                    {processing && (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                        <Loader2 className="h-3 w-3 animate-spin" /> Converting...
                      </span>
                    )}
                  </div>
                  <p className="mt-1 font-medium text-slate-800 dark:text-emerald-100">
                    “{recognizedBeforeProcess.transcript}”
                  </p>
                </div>
              )}

              {handsFreeMode &&
                (convState === 'LISTENING_COMMAND' ||
                  convState === 'LISTENING_CONFIRMATION' ||
                  convState === 'CONTINUOUS_LISTENING') && (
                  <div className="mt-3 w-full max-w-md space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 dark:border-emerald-800 dark:bg-emerald-950/60">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#14532D] dark:text-emerald-300">
                      <span>
                        {convState === 'LISTENING_CONFIRMATION'
                          ? 'Listening for Yes / Haan / No...'
                          : 'Listening automatically (pause to finish)...'}
                      </span>
                      <span>Mic Level: {audioLevel}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-white dark:bg-emerald-900">
                      <div
                        className="h-full rounded-full bg-[#16A34A] transition-all duration-75"
                        style={{ width: `${Math.max(8, audioLevel)}%` }}
                      />
                    </div>
                  </div>
                )}

              {listening && (
                <div className="mt-4 w-full max-w-md space-y-3">
                  <div className="flex h-12 items-end justify-center gap-1.5 rounded-xl bg-emerald-50/70 px-4 py-2 dark:bg-emerald-950/60">
                    {waveformBars.map((bar, idx) => (
                      <span
                        key={idx}
                        className="w-2 rounded-full bg-[#14532D] transition-all duration-75 dark:bg-emerald-400"
                        style={{
                          height: `${Math.max(15, Math.round((bar + audioLevel * 0.25) * 0.9))}%`,
                        }}
                      />
                    ))}
                  </div>
                  <p className="text-xs font-medium text-slate-600 dark:text-emerald-200/80">
                    {interimTranscript || transcript || t('voice.listening')}
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={stopListening}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-red-700"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                      Stop & Process
                    </button>
                    <button
                      type="button"
                      onClick={cancelListening}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            {speechError && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <span>{speechError}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={startListening}
                    disabled={!voiceSttAvailable || listening}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#14532D] px-3 py-1.5 font-bold text-white hover:bg-[#0f3f22] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry Voice
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpeechError('')}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-semibold text-amber-900"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAnalyzeCommand(transcript, 'Manual Input');
              }}
              className="mt-6"
            >
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                {t('voice.manualLabel')}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder={voiceMeta.sampleCommand || t('voice.manualPlaceholder')}
                  className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm focus:border-[#14532D] focus:outline-none dark:border-emerald-800 dark:bg-emerald-950"
                />
                {(transcript || parseResult || savedBanner) && (
                  <button
                    type="button"
                    onClick={handleResetVoice}
                    disabled={processing || listening}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  >
                    <XCircle className="h-4 w-4" />
                    Clear
                  </button>
                )}
                <button
                  type="submit"
                  disabled={processing || listening || !transcript.trim()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#14532D] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0f3f22] disabled:opacity-50"
                >
                  {processing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {processing ? t('voice.processing') : t('voice.processCommand')}
                </button>
              </div>
            </form>

            <div className="mt-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {t('voice.sampleCommands')}
              </p>
              <div className="flex flex-wrap gap-2">
                {PROMPT_EXAMPLES.map((cmd) => (
                  <button
                    key={cmd.text}
                    type="button"
                    onClick={() => {
                      setTranscript(cmd.text);
                      handleAnalyzeCommand(cmd.text, 'Quick Sample');
                    }}
                    className="rounded-xl border border-emerald-100 bg-emerald-50/80 px-3 py-1.5 text-xs font-medium text-[#14532D] transition hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-900/70 dark:text-emerald-100 dark:hover:bg-emerald-900"
                  >
                    <span className="font-semibold">{cmd.label}:</span> {cmd.text}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {actionError && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {savedBanner && (
            <div className="rounded-2xl border border-emerald-200 bg-[#E8F7F0] p-6 shadow-xs dark:border-emerald-800 dark:bg-emerald-950/60">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-[#14532D] dark:text-emerald-300">
                      {t('voice.confirmedSaved')}
                    </p>
                    <p className="mt-1 text-base font-bold">{savedBanner.spoken_message}</p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-emerald-200/70">
                      {savedBanner.subtext}
                    </p>
                  </div>
                </div>
                {ttsSupported && (
                  <button
                    type="button"
                    onClick={() => speakResponse(savedBanner.spoken_message, voiceMeta.bcp47)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#14532D] dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  >
                    <Volume2 className="h-4 w-4" />
                    {t('voice.replayVoice')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Confirmation Preview Card */}
          {parseResult && parseResult.status === 'preview' && draftPreview && (
            <div className="rounded-2xl border-2 border-[#14532D] bg-white p-6 shadow-md dark:bg-[#0F1F18]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 dark:border-emerald-900">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-[#14532D] dark:text-emerald-300" />
                  <div>
                    <h3 className="text-base font-bold">{t('voice.confirmTitle')}</h3>
                    <p className="text-xs text-slate-500 dark:text-emerald-200/70">
                      {parseResult.message}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingPreview((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-emerald-800"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {editingPreview ? t('voice.doneEditing') : t('voice.editDetails')}
                </button>
              </div>

              {draftPreview.action_type === 'SUPPLIER_PAYMENT' ? (
                !editingPreview ? (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-[#F6FAF7] p-4 sm:grid-cols-4 dark:bg-emerald-950/40">
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Transaction</p>
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-1 text-xs font-bold text-orange-800 dark:bg-orange-950 dark:text-orange-200">
                        <Truck className="h-3.5 w-3.5" /> Supplier Payment
                      </span>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Supplier</p>
                      <p className="mt-1 text-sm font-bold">
                        {suppliers.find((s) => s.id === Number(draftPreview.supplier_id))?.name ||
                          draftPreview.supplier_name}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">{t('common.amount')}</p>
                      <p className="tabular-nums mt-1 text-xl font-extrabold text-[#14532D] dark:text-emerald-300">
                        {formatINR(draftPreview.amount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Date</p>
                      <p className="mt-1 text-sm font-semibold">{new Date().toLocaleDateString('en-IN')}</p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 dark:bg-emerald-950/40">
                    <select
                      value={draftPreview.supplier_id}
                      onChange={(e) => setDraftPreview((p) => ({ ...p, supplier_id: e.target.value }))}
                      className="w-full rounded-xl border px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
                    >
                      <option value="">Select supplier...</option>
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} (Pending: {formatINR(s.pending_balance)})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={draftPreview.amount}
                      onChange={(e) => setDraftPreview((p) => ({ ...p, amount: e.target.value }))}
                      className="w-full rounded-xl border px-3 py-2 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
                    />
                  </div>
                )
              ) : draftPreview.action_type === 'STOCK_ADD' ? (
                !editingPreview ? (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-[#F6FAF7] p-4 sm:grid-cols-4 dark:bg-emerald-950/40">
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Action</p>
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#E8F7F0] px-2.5 py-1 text-xs font-bold text-[#14532D]">
                        <PackagePlus className="h-3.5 w-3.5" /> {t('inventory.updateStock')}
                      </span>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Product</p>
                      <p className="mt-1 text-sm font-bold">
                        {products.find((p) => p.id === Number(draftPreview.product_id))?.name ||
                          draftPreview.product_name}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Quantity</p>
                      <p className="mt-1 text-xl font-extrabold text-[#14532D] dark:text-emerald-300">
                        +{draftPreview.quantity} {draftPreview.unit}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Date</p>
                      <p className="mt-1 text-sm font-semibold">{new Date().toLocaleDateString('en-IN')}</p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 dark:bg-emerald-950/40">
                    <select
                      value={draftPreview.product_id}
                      onChange={(e) => setDraftPreview((p) => ({ ...p, product_id: e.target.value }))}
                      className="w-full rounded-xl border px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
                    >
                      <option value="">Select product...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.quantity} {p.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={draftPreview.quantity}
                      onChange={(e) => setDraftPreview((p) => ({ ...p, quantity: e.target.value }))}
                      className="w-full rounded-xl border px-3 py-2 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
                    />
                  </div>
                )
              ) : draftPreview.action_type === 'EXPENSE' ? (
                !editingPreview ? (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-[#F6FAF7] p-4 sm:grid-cols-4 dark:bg-emerald-950/40">
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Transaction</p>
                      <span className="mt-1 inline-flex rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700">
                        {t('nav.expenses')}
                      </span>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Category</p>
                      <p className="mt-1 text-sm font-bold">{draftPreview.expense_category}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">{t('common.amount')}</p>
                      <p className="tabular-nums mt-1 text-xl font-extrabold text-rose-700">
                        {formatINR(draftPreview.amount)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase text-slate-400">Date</p>
                      <p className="mt-1 text-sm font-semibold">{new Date().toLocaleDateString('en-IN')}</p>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 dark:bg-emerald-950/40">
                    <select
                      value={draftPreview.expense_category}
                      onChange={(e) =>
                        setDraftPreview((p) => ({ ...p, expense_category: e.target.value }))
                      }
                      className="w-full rounded-xl border px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
                    >
                      {[
                        'Transport',
                        'Electricity & Utilities',
                        'Rent',
                        'Packaging',
                        'Staff Salary',
                        'Other',
                      ].map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={draftPreview.amount}
                      onChange={(e) => setDraftPreview((p) => ({ ...p, amount: e.target.value }))}
                      className="w-full rounded-xl border px-3 py-2 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
                    />
                  </div>
                )
              ) : !editingPreview ? (
                <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-[#F6FAF7] p-4 sm:grid-cols-4 dark:bg-emerald-950/40">
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-400">Transaction</p>
                    <span
                      className={`mt-1 inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${
                        (TRANSACTION_META[draftPreview.transaction_type] || TRANSACTION_META.SALE)
                          .badgeClass
                      }`}
                    >
                      {(TRANSACTION_META[draftPreview.transaction_type] || TRANSACTION_META.SALE).label}
                    </span>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-400">{t('nav.customers')}</p>
                    <p className="mt-1 text-sm font-bold">
                      {customers.find((c) => c.id === Number(draftPreview.customer_id))?.name ||
                        parseResult.preview?.customer_name ||
                        `${draftPreview.payment_mode || 'CASH'} Sale`}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-400">{t('common.amount')}</p>
                    <p className="tabular-nums mt-1 text-xl font-extrabold text-[#14532D] dark:text-emerald-300">
                      {formatINR(draftPreview.amount)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase text-slate-400">Date</p>
                    <p className="mt-1 text-sm font-semibold">{new Date().toLocaleDateString('en-IN')}</p>
                  </div>
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-3 dark:bg-emerald-950/40">
                  <select
                    value={draftPreview.transaction_type}
                    onChange={(e) =>
                      setDraftPreview((p) => ({ ...p, transaction_type: e.target.value }))
                    }
                    className="w-full rounded-xl border px-3 py-2 text-sm dark:bg-emerald-950"
                  >
                    <option value="CREDIT">Credit (Udhaar)</option>
                    <option value="PAYMENT">Payment</option>
                    <option value="SALE">Sale</option>
                  </select>
                  <select
                    value={draftPreview.customer_id}
                    onChange={(e) => setDraftPreview((p) => ({ ...p, customer_id: e.target.value }))}
                    className="w-full rounded-xl border px-3 py-2 text-sm dark:bg-emerald-950"
                  >
                    <option value="">
                      {draftPreview.transaction_type === 'SALE' ? 'Walk-in Sale' : 'Select customer...'}
                    </option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={draftPreview.amount}
                    onChange={(e) => setDraftPreview((p) => ({ ...p, amount: e.target.value }))}
                    className="w-full rounded-xl border px-3 py-2 text-sm font-semibold dark:bg-emerald-950"
                  />
                </div>
              )}

              <div className="mt-3 flex flex-col gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200/80">
                <span>
                  <strong>Recognized command:</strong> “{parseResult.transcript}”
                </span>
                {parseResult.structured_intent && (
                  <code className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-[#14532D] dark:bg-emerald-950 dark:text-emerald-300">
                    {JSON.stringify(parseResult.structured_intent)}
                  </code>
                )}
              </div>

              {duplicateWarning && (
                <div className="mt-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  <p className="font-semibold">{duplicateWarning}</p>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => confirmAndSave(true)}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white"
                  >
                    {t('common.confirmSave')}
                  </button>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={startListening}
                  disabled={!voiceSttAvailable || listening || saving}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#E8F7F0] px-3.5 py-2 text-xs font-bold text-[#14532D] hover:bg-emerald-100 disabled:opacity-50"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Speak “Haan” / “Nahi”
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCancelPreview}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-emerald-800"
                  >
                    <XCircle className="h-4 w-4 text-slate-500" />
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => confirmAndSave(false)}
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#16A34A] px-6 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#14532D] disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    {saving ? t('common.saving') : t('common.confirmSave')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Clarification Card */}
          {parseResult &&
            (parseResult.status === 'needs_clarification' || parseResult.status === 'error') && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6 dark:border-amber-900/60 dark:bg-amber-950/30">
                <div className="flex items-start gap-3">
                  <HelpCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                  <div className="flex-1">
                    <h3 className="text-sm font-bold">{t('voice.clarificationNeeded')}</h3>
                    <p className="mt-1 text-sm">{parseResult.message}</p>

                    {parseResult.missing_fields?.includes('customer') && (
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        {parseResult.preview?.matched_customer_text && (
                          <button
                            type="button"
                            onClick={() =>
                              onQuickAddCustomer?.(parseResult.preview.matched_customer_text)
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#14532D] px-3.5 py-2 text-xs font-semibold text-white"
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            {t('common.add')} “{parseResult.preview.matched_customer_text}”
                          </button>
                        )}
                        {(parseResult.suggested_customers || []).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              if (parseResult.intent === 'QUERY' || parseResult.intent === 'UNKNOWN') {
                                const q = `${c.name} ${transcript}`;
                                setTranscript(q);
                                handleAnalyzeCommand(q, 'Clarified Customer');
                              } else if (parseResult.preview) {
                                setParseResult({
                                  ...parseResult,
                                  status: 'preview',
                                  message: `${c.name}`,
                                  preview: {
                                    ...parseResult.preview,
                                    customer_id: c.id,
                                    customer_name: c.name,
                                  },
                                });
                                setFlowStage('CONFIRMATION');
                                setDraftPreview((prev) => ({
                                  ...(prev || {}),
                                  action_type: 'TRANSACTION',
                                  transaction_type: parseResult.preview.transaction_type,
                                  amount: parseResult.preview.amount ?? '',
                                  customer_id: c.id,
                                  description: parseResult.preview.description || transcript,
                                  idempotency_key:
                                    parseResult.preview.idempotency_key ||
                                    generateIdempotencyKey('voice'),
                                }));
                              }
                            }}
                            className="rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                          >
                            {c.name} ({formatINR(c.outstanding_balance)})
                          </button>
                        ))}
                      </div>
                    )}

                    {parseResult.missing_fields?.includes('amount') &&
                      parseResult.structured_intent?.ambiguous_amounts?.length > 0 && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          {parseResult.structured_intent.ambiguous_amounts.map((amt) => (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => {
                                const updated = transcript.replace(
                                  /\d+(?:,\d+)*(?:\.\d+)?\s+(?:ya|or|athva|ki)\s+\d+(?:,\d+)*(?:\.\d+)?/i,
                                  String(amt),
                                );
                                setTranscript(updated);
                                handleAnalyzeCommand(updated, 'Clarified Amount');
                              }}
                              className="rounded-xl border border-[#14532D] bg-white px-4 py-1.5 text-xs font-bold text-[#14532D] hover:bg-[#E8F7F0]"
                            >
                              {formatINR(amt)}
                            </button>
                          ))}
                        </div>
                      )}

                    {parseResult.missing_fields?.includes('supplier') &&
                      parseResult.suggested_suppliers?.length > 0 && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          {parseResult.suggested_suppliers.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                setParseResult({
                                  ...parseResult,
                                  status: 'preview',
                                  message: s.name,
                                  structured_intent: {
                                    intent: 'record_supplier_payment',
                                    supplier_name: s.name,
                                    amount: parseResult.preview?.amount ?? 0,
                                    currency: 'INR',
                                  },
                                });
                                setFlowStage('CONFIRMATION');
                                setDraftPreview({
                                  action_type: 'SUPPLIER_PAYMENT',
                                  supplier_id: s.id,
                                  supplier_name: s.name,
                                  amount: parseResult.preview?.amount ?? '',
                                  description: parseResult.preview?.description || transcript,
                                  idempotency_key:
                                    parseResult.preview?.idempotency_key ||
                                    generateIdempotencyKey('voice-sup'),
                                });
                              }}
                              className="rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-amber-50"
                            >
                              {s.name} (Pending: {formatINR(s.pending_balance)})
                            </button>
                          ))}
                        </div>
                      )}

                    {parseResult.missing_fields?.includes('product') &&
                      parseResult.suggested_products?.length > 0 && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          {parseResult.suggested_products.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setParseResult({
                                  ...parseResult,
                                  status: 'preview',
                                  message: p.name,
                                });
                                setFlowStage('CONFIRMATION');
                                setDraftPreview({
                                  action_type: 'STOCK_ADD',
                                  product_id: p.id,
                                  product_name: p.name,
                                  quantity: parseResult.preview?.quantity ?? 1,
                                  unit: p.unit,
                                  description: transcript,
                                  idempotency_key: generateIdempotencyKey('voice-stk'),
                                });
                              }}
                              className="rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
                            >
                              {p.name} ({p.quantity} {p.unit})
                            </button>
                          ))}
                        </div>
                      )}

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-amber-200/70 pt-3">
                      <button
                        type="button"
                        onClick={startListening}
                        disabled={!voiceSttAvailable || listening}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#14532D] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#0f3f22] disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Retry Voice
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelPreview}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-900"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

          {/* Voice Query Result */}
          {parseResult && parseResult.status === 'query_result' && parseResult.query_result && (
            <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-xs dark:border-emerald-800 dark:bg-[#0F1F18]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="inline-flex rounded-full bg-[#E8F7F0] px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-[#14532D] dark:bg-emerald-900/60 dark:text-emerald-200">
                    {t('voice.liveAnswer')}
                  </span>
                  <p className="mt-2 text-lg font-bold">{parseResult.query_result.answer_text}</p>
                </div>
                {ttsSupported && (
                  <button
                    type="button"
                    onClick={() => speakResponse(parseResult.query_result.spoken_text, voiceMeta.bcp47)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#E8F7F0] px-3 py-2 text-xs font-semibold text-[#14532D] dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  >
                    <Volume2 className="h-4 w-4" />
                    {t('voice.speakAnswer')}
                  </button>
                )}
              </div>

              {parseResult.query_result.query_type === 'OUTSTANDING_CUSTOMERS' &&
                parseResult.query_result.data?.customers?.length > 0 && (
                  <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/60 px-4 dark:divide-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30">
                    {parseResult.query_result.data.customers.map((c) => (
                      <div key={c.id} className="flex items-center justify-between py-2.5 text-sm">
                        <span className="font-semibold">{c.name}</span>
                        <span className="tabular-nums font-bold text-amber-700 dark:text-amber-300">
                          {formatINR(c.outstanding_balance)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

              {parseResult.query_result.query_type === 'LOW_STOCK' &&
                parseResult.query_result.data?.products?.length > 0 && (
                  <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/60 px-4 dark:divide-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30">
                    {parseResult.query_result.data.products.map((p) => (
                      <div key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                        <span className="font-semibold">{p.name}</span>
                        <span className="font-bold text-amber-700">
                          {p.quantity} {p.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}
        </div>

        {/* Right: Conversational Assistant Thread (Conversation History) */}
        <div className="flex h-[560px] flex-col rounded-2xl border border-emerald-100 bg-white shadow-xs lg:col-span-5 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-emerald-900">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#14532D] dark:text-emerald-300" />
              <h3 className="text-sm font-bold">Conversation History</h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setMessages([
                  {
                    id: 'reset-msg',
                    role: 'assistant',
                    text: 'Conversation cleared. Speak or type a new kirana command.',
                    time: new Date().toLocaleTimeString('en-IN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  },
                ]);
                handleResetVoice();
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              title="Clear history"
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.map((m) => {
              const isUser = m.role === 'user';
              return (
                <div key={m.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-2xs ${
                      isUser
                        ? 'rounded-ee-xs bg-[#14532D] text-white'
                        : 'rounded-es-xs border border-emerald-100 bg-[#F8FAF8] text-slate-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-100'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px] opacity-75">
                      <span className="inline-flex items-center gap-1 font-bold">
                        {isUser ? <User className="h-3 w-3" /> : <Bot className="h-3 w-3" />}
                        {isUser ? 'You' : 'Hisaro'}
                        {m.contextName && ` · Context: ${m.contextName}`}
                        {m.tag && ` · ${m.tag}`}
                      </span>
                      <span>{m.time}</span>
                    </div>
                    <p className="text-xs font-medium">{m.text}</p>
                    {!isUser && ttsSupported && (
                      <button
                        type="button"
                        onClick={() => speakResponse(m.text, voiceMeta.bcp47)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold text-[#14532D] hover:underline dark:text-emerald-300"
                      >
                        <Volume2 className="h-3 w-3" /> Speak
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>
        </div>
      </div>
    </div>
  );
}
