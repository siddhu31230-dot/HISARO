import {
  getSpeechRecognitionCtor,
  isMediaRecorderSupported,
  mapMicPermissionError,
  mapSpeechError,
  pickSupportedAudioMimeType,
} from '../utils/speech.js';
import { getLanguageMeta } from '../i18n/languages.js';

let activeWakeController = null;

export const WAKE_ENGINE_OPTIONS = {
  LOCAL_VAD_WHISPER: 'local_vad_whisper',
  BROWSER_SPEECH: 'browser_speech',
  PORCUPINE_WEB: 'porcupine_web',
};

export function normalizeTranscriptForWake(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildWakeVariants(wakePhrase = 'Hey Hisaro') {
  const custom = normalizeTranscriptForWake(wakePhrase);
  const baseVariants = [
    custom,
    'hey hisaro',
    'hi hisaro',
    'namaste hisaro',
    'hello hisaro',
    'hey hisar',
    'hi hisar',
    'hey hissaro',
    'hey hisaaro',
    'hey hisarro',
    'hey hisarow',
    'hey isaro',
    'hey issaro',
    'hi isaro',
    'hey saro',
    'heysaro',
    'hisaro',
    'hissaro',
    'hisaaro',
    'hisarro',
    'hisarow',
    'isaro',
    'issaro',
  ].filter(Boolean);

  return Array.from(new Set(baseVariants)).sort((a, b) => b.length - a.length);
}

export function matchWakePhrase(rawText = '', customPhrase = 'Hey Hisaro') {
  const normalized = normalizeTranscriptForWake(rawText);
  if (!normalized) {
    return { matched: false, matchedPhrase: '', trailingCommand: '', normalizedText: '' };
  }

  const variants = buildWakeVariants(customPhrase);
  for (const variant of variants) {
    const regex = new RegExp(`(?:^|\\s)(${escapeRegex(variant)})(?:\\s+(.*))?$`, 'i');
    const match = normalized.match(regex);
    if (match) {
      return {
        matched: true,
        matchedPhrase: variant,
        trailingCommand: (match[2] || '').trim(),
        normalizedText: normalized,
      };
    }
  }

  return { matched: false, matchedPhrase: '', trailingCommand: '', normalizedText: normalized };
}

export async function checkMicrophonePermission() {
  if (typeof navigator === 'undefined') return 'unknown';
  if (!navigator.permissions?.query) return 'unknown';
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    return status.state || 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function requestMicrophoneAccess() {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      permission: 'unsupported',
      error: 'Microphone capture API (getUserMedia) is unavailable in this browser.',
    };
  }
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    return { ok: true, permission: 'granted', error: '' };
  } catch (err) {
    const perm =
      err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
        ? 'denied'
        : 'error';
    return { ok: false, permission: perm, error: mapMicPermissionError(err) };
  } finally {
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
    }
  }
}

export function getWakeWordCapability(
  language = 'en-IN',
  engine = WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER,
  backendWakeStatus = null,
) {
  const ctor = getSpeechRecognitionCtor();
  const meta = getLanguageMeta(language);
  const hasGetUserMedia =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  const recorderReady = isMediaRecorderSupported();

  let supportsContinuous = false;
  if (ctor) {
    try {
      supportsContinuous = 'continuous' in ctor.prototype;
    } catch {
      supportsContinuous = true;
    }
  }

  if (engine === WAKE_ENGINE_OPTIONS.PORCUPINE_WEB) {
    const porcupineConfigured = Boolean(backendWakeStatus?.porcupine_configured);
    return {
      supported: false,
      engine,
      hasSpeechRecognition: Boolean(ctor),
      supportsContinuous,
      hasGetUserMedia,
      recorderReady,
      reason: porcupineConfigured
        ? 'Picovoice Porcupine Web requires a trained custom .ppn keyword file for "Hey Hisaro" in public/models/. See docs/WAKE_WORD_SETUP.md.'
        : 'Picovoice Porcupine Web SDK is not configured: requires a user-supplied Picovoice AccessKey and custom "Hey Hisaro" .ppn model (no keys are bundled in HISARO).',
    };
  }

  if (engine === WAKE_ENGINE_OPTIONS.BROWSER_SPEECH) {
    if (!ctor) {
      return {
        supported: false,
        engine,
        hasSpeechRecognition: false,
        supportsContinuous: false,
        hasGetUserMedia,
        recorderReady,
        reason:
          'Browser SpeechRecognition is not available here. Switch to "Local VAD + HISARO Whisper" or use Tap-to-Talk.',
      };
    }
    if (!meta.browserSttSupported) {
      return {
        supported: false,
        engine,
        hasSpeechRecognition: true,
        supportsContinuous,
        hasGetUserMedia,
        recorderReady,
        reason: `Browser live wake-word is unavailable for ${meta.name}. Switch to Local VAD + Whisper or Tap-to-Talk.`,
      };
    }
    return {
      supported: true,
      engine,
      hasSpeechRecognition: true,
      supportsContinuous,
      hasGetUserMedia,
      recorderReady,
      reason:
        'Browser SpeechRecognition engine selected (requires internet connectivity to browser cloud speech service).',
    };
  }

  // Default: Local Acoustic VAD + Local Whisper Wake Engine
  if (!recorderReady || !hasGetUserMedia) {
    return {
      supported: false,
      engine,
      hasSpeechRecognition: Boolean(ctor),
      supportsContinuous,
      hasGetUserMedia,
      recorderReady,
      reason:
        'Browser MediaRecorder/getUserMedia is unavailable for local acoustic wake detection. Use manual command input.',
    };
  }

  if (backendWakeStatus && backendWakeStatus.local_wake_available === false) {
    return {
      supported: false,
      engine,
      hasSpeechRecognition: Boolean(ctor),
      supportsContinuous,
      hasGetUserMedia,
      recorderReady,
      reason:
        backendWakeStatus.label ||
        'Local faster-whisper/ffmpeg wake detector is unavailable on the HISARO backend. Use Tap-to-Talk or manual command.',
    };
  }

  return {
    supported: true,
    engine,
    hasSpeechRecognition: Boolean(ctor),
    supportsContinuous,
    hasGetUserMedia,
    recorderReady,
    reason:
      'Dedicated Local Acoustic VAD + HISARO Local Whisper wake engine: monitors microphone volume locally and checks only speech bursts against local Whisper (never cloud STT).',
  };
}

function nowStamp() {
  return new Date().toISOString();
}

/**
 * Dedicated Local Acoustic VAD + Local Whisper Wake Detector.
 * Monitors mic RMS locally in browser RAM via AudioContext/AnalyserNode;
 * only uploads short MediaRecorder speech bursts to local /api/voice/wake-check.
 */
export function createLocalVadWakeListener({
  wakePhrase = 'Hey Hisaro',
  language = 'en-IN',
  checkWakeAudio,
  onWake,
  onStatusChange,
  onTranscript,
  onAudioLevel,
  onDiagnosticEvent,
  onError,
}) {
  if (activeWakeController) {
    activeWakeController.stop();
    activeWakeController = null;
  }

  if (!isMediaRecorderSupported()) {
    const msg = 'MediaRecorder/getUserMedia is unavailable in this browser.';
    onStatusChange?.('unavailable');
    onError?.(msg, 'MEDIA_RECORDER_UNSUPPORTED');
    return { stop: () => {} };
  }

  if (typeof checkWakeAudio !== 'function') {
    const msg = 'Wake check backend callback is missing.';
    onStatusChange?.('unavailable');
    onError?.(msg, 'WAKE_HANDLER_MISSING');
    return { stop: () => {} };
  }

  let stopped = false;
  let triggered = false;
  let mediaStream = null;
  let audioCtx = null;
  let monitorInterval = null;
  let activeRecorder = null;
  let burstChunks = [];
  let burstStartedAt = 0;
  let lastSpeechAt = 0;
  let isChecking = false;
  let consecutiveBackendErrors = 0;
  let lastTriggerTime = 0;
  let speechBurstCount = 0;
  let pickedMime = pickSupportedAudioMimeType();

  const logEvent = (eventName, detail = '') => {
    const timestamp = nowStamp();
    const msg = detail
      ? `[HISARO LocalWake ${timestamp}] ${eventName}: ${detail}`
      : `[HISARO LocalWake ${timestamp}] ${eventName}`;
    if (eventName === 'onerror') {
      console.warn(msg);
    } else {
      console.info(msg);
    }
    onDiagnosticEvent?.({ event: eventName, timestamp, detail });
  };

  function cleanup() {
    if (monitorInterval) {
      clearInterval(monitorInterval);
      monitorInterval = null;
    }
    if (activeRecorder && activeRecorder.state === 'recording') {
      try {
        activeRecorder.ondataavailable = null;
        activeRecorder.onstop = null;
        activeRecorder.stop();
      } catch {
        // ignore
      }
    }
    activeRecorder = null;
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch {
        // ignore
      }
      audioCtx = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      mediaStream = null;
    }
    onAudioLevel?.(0);
  }

  async function evaluateBurst(blob) {
    if (stopped || triggered) return;
    if (!blob || blob.size < 800) {
      logEvent('vad-skip', `burst too small (${blob?.size || 0} bytes)`);
      return;
    }
    isChecking = true;
    const burstNo = ++speechBurstCount;
    logEvent('wake-check-sent', `burst #${burstNo}, ${(blob.size / 1024).toFixed(1)} KB -> local Whisper`);
    try {
      const res = await checkWakeAudio({
        audioBlob: blob,
        filename: `wake.${pickedMime.ext || 'webm'}`,
        wakePhrase,
        language,
      });
      consecutiveBackendErrors = 0;
      if (stopped || triggered) return;

      if (res?.transcript) {
        onTranscript?.({
          transcript: res.transcript,
          isFinal: true,
          wakeMatched: Boolean(res.wake_detected),
          matchedPhrase: res.matched_phrase || '',
        });
      }

      logEvent(
        'wake-check-result',
        res?.wake_detected
          ? `DETECTED "${res.matched_phrase}" in "${res.transcript}"`
          : `reason=${res?.reason || 'no_match'}${res?.transcript ? `, heard="${res.transcript}"` : ''}`,
      );

      const now = Date.now();
      if (res?.wake_detected && now - lastTriggerTime >= 2500) {
        lastTriggerTime = now;
        triggered = true;
        stopped = true;
        cleanup();
        if (activeWakeController === controller) {
          activeWakeController = null;
        }
        onStatusChange?.('off');
        onWake?.({
          wakePhrase: res.matched_phrase || wakePhrase,
          rawTranscript: res.transcript || wakePhrase,
          trailingCommand: res.trailing_command || '',
          engine: res.engine || 'local_whisper_vad',
        });
      }
    } catch (err) {
      consecutiveBackendErrors += 1;
      const errMsg = err?.message || 'Local wake engine failed.';
      logEvent('onerror', `${err?.code || 'WAKE_ERR'}: ${errMsg}`);
      if (consecutiveBackendErrors >= 2 || err?.code === 'WAKE_ENGINE_UNAVAILABLE') {
        stopped = true;
        cleanup();
        if (activeWakeController === controller) activeWakeController = null;
        onStatusChange?.('unavailable');
        onError?.(errMsg, err?.code || 'WAKE_CHECK_ERROR');
      }
    } finally {
      isChecking = false;
    }
  }

  function startSpeechBurstRecorder() {
    if (stopped || triggered || !mediaStream || activeRecorder || isChecking) return;
    try {
      burstChunks = [];
      pickedMime = pickSupportedAudioMimeType();
      const recorder = pickedMime.mimeType
        ? new MediaRecorder(mediaStream, { mimeType: pickedMime.mimeType })
        : new MediaRecorder(mediaStream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          burstChunks.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const chunks = burstChunks;
        burstChunks = [];
        activeRecorder = null;
        if (stopped || triggered || !chunks.length) return;
        const blob = new Blob(chunks, {
          type: pickedMime.mimeType || 'audio/webm',
        });
        evaluateBurst(blob);
      };

      activeRecorder = recorder;
      burstStartedAt = Date.now();
      lastSpeechAt = Date.now();
      recorder.start(200);
      logEvent('vad-speech-start', `recording speech burst (${pickedMime.mimeType || 'default'})`);
    } catch (err) {
      logEvent('onerror', `MediaRecorder failed: ${err?.message || 'unsupported MIME'}`);
      stopped = true;
      cleanup();
      if (activeWakeController === controller) activeWakeController = null;
      onStatusChange?.('unavailable');
      onError?.(
        'Audio recording failed for wake detection. Check microphone or browser MIME support.',
        'RECORDER_ERROR',
      );
    }
  }

  async function init() {
    onStatusChange?.('starting');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (stopped || triggered) {
        cleanup();
        return;
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('Web Audio API (AudioContext) is unavailable in this browser.');
      }
      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const timeData = new Float32Array(analyser.fftSize);
      const SPEECH_RMS_THRESHOLD = 0.016;
      const SILENCE_TAIL_MS = 500;
      const MAX_BURST_MS = 2300;
      const MIN_BURST_MS = 750;

      logEvent('onstart', 'Local Acoustic VAD + HISARO Whisper wake detector active');
      onStatusChange?.('active');

      monitorInterval = setInterval(() => {
        if (stopped || triggered || !audioCtx) return;
        analyser.getFloatTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          sumSq += timeData[i] * timeData[i];
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const levelPct = Math.min(100, Math.round((rms / 0.12) * 100));
        onAudioLevel?.(levelPct);

        const now = Date.now();
        if (rms >= SPEECH_RMS_THRESHOLD) {
          lastSpeechAt = now;
          if (!activeRecorder && !isChecking) {
            startSpeechBurstRecorder();
          }
        }

        if (activeRecorder && activeRecorder.state === 'recording') {
          const elapsed = now - burstStartedAt;
          const silenceFor = now - lastSpeechAt;
          if ((silenceFor >= SILENCE_TAIL_MS && elapsed >= MIN_BURST_MS) || elapsed >= MAX_BURST_MS) {
            try {
              activeRecorder.stop();
            } catch {
              activeRecorder = null;
            }
          }
        }
      }, 80);
    } catch (err) {
      const msg = mapMicPermissionError(err);
      logEvent('onerror', msg);
      stopped = true;
      cleanup();
      if (activeWakeController === controller) activeWakeController = null;
      onStatusChange?.('error');
      onError?.(msg, err?.name || 'MIC_ERROR');
    }
  }

  const controller = {
    stop() {
      if (stopped) return;
      stopped = true;
      cleanup();
      if (activeWakeController === controller) {
        activeWakeController = null;
      }
      logEvent('onend', 'Local VAD wake detector stopped');
      onStatusChange?.((prev) => (prev === 'error' || prev === 'unavailable' ? prev : 'off'));
    },
  };

  activeWakeController = controller;
  init();
  return controller;
}

export function createWakeWordListener({
  wakePhrase = 'Hey Hisaro',
  language = 'en-IN',
  engine = WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER,
  checkWakeAudio,
  onWake,
  onStatusChange,
  onTranscript,
  onAudioLevel,
  onDiagnosticEvent,
  onError,
}) {
  if (engine === WAKE_ENGINE_OPTIONS.LOCAL_VAD_WHISPER) {
    return createLocalVadWakeListener({
      wakePhrase,
      language,
      checkWakeAudio,
      onWake,
      onStatusChange,
      onTranscript,
      onAudioLevel,
      onDiagnosticEvent,
      onError,
    });
  }

  if (engine === WAKE_ENGINE_OPTIONS.PORCUPINE_WEB) {
    const msg =
      'Picovoice Porcupine Web requires a user AccessKey and custom .ppn keyword file (not configured). Switch to "Local VAD + HISARO Whisper".';
    onDiagnosticEvent?.({ event: 'unavailable', timestamp: nowStamp(), detail: msg });
    onStatusChange?.('unavailable');
    onError?.(msg, 'PORCUPINE_UNCONFIGURED');
    return { stop: () => {} };
  }

  if (activeWakeController) {
    activeWakeController.stop();
    activeWakeController = null;
  }

  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    const msg = 'Browser SpeechRecognition is not available for wake-word detection.';
    onDiagnosticEvent?.({ event: 'unsupported', timestamp: nowStamp(), detail: msg });
    onStatusChange?.('unsupported');
    onError?.(msg);
    return { stop: () => {} };
  }

  let stopped = false;
  let triggered = false;
  let recognition = null;
  let restartTimer = null;
  let sessionCounter = 0;
  let lastTriggerTime = 0;
  let lastErrorCode = '';

  const logEvent = (eventName, detail = '') => {
    const timestamp = nowStamp();
    const message = detail
      ? `[HISARO WakeSTT ${timestamp}] ${eventName}: ${detail}`
      : `[HISARO WakeSTT ${timestamp}] ${eventName}`;
    if (eventName === 'onerror') {
      console.warn(message);
    } else {
      console.info(message);
    }
    onDiagnosticEvent?.({ event: eventName, timestamp, detail });
  };

  function clearRestartTimer() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  }

  function cleanupCurrentRecognition() {
    if (!recognition) return;
    const old = recognition;
    recognition = null;
    old.onstart = null;
    old.onaudiostart = null;
    old.onspeechstart = null;
    old.onresult = null;
    old.onspeechend = null;
    old.onaudioend = null;
    old.onerror = null;
    old.onend = null;
    try {
      old.abort();
    } catch {
      // ignore
    }
  }

  function startSession() {
    if (stopped || triggered) return;
    clearRestartTimer();
    cleanupCurrentRecognition();

    sessionCounter += 1;
    const currentSession = sessionCounter;
    lastErrorCode = '';
    onStatusChange?.('starting');

    try {
      const instance = new Ctor();
      recognition = instance;
      instance.lang = getLanguageMeta(language).bcp47;
      instance.continuous = true;
      instance.interimResults = true;
      instance.maxAlternatives = 3;

      instance.onstart = () => {
        if (stopped || triggered || recognition !== instance) return;
        logEvent('onstart', `session #${currentSession} (${instance.lang}, continuous=${instance.continuous})`);
        onStatusChange?.('active');
      };

      instance.onaudiostart = () => {
        if (stopped || recognition !== instance) return;
        logEvent('onaudiostart', `session #${currentSession}`);
      };

      instance.onspeechstart = () => {
        if (stopped || recognition !== instance) return;
        logEvent('onspeechstart', `session #${currentSession}`);
      };

      instance.onresult = (event) => {
        if (stopped || triggered || recognition !== instance) return;
        const now = Date.now();
        if (now - lastTriggerTime < 2000) return;

        let latestTranscript = '';
        let latestIsFinal = false;

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const primaryText = (res[0]?.transcript || '').trim();
          if (primaryText) {
            latestTranscript = primaryText;
            latestIsFinal = Boolean(res.isFinal);
          }

          for (let altIdx = 0; altIdx < res.length; altIdx += 1) {
            const altText = (res[altIdx]?.transcript || '').trim();
            if (!altText) continue;
            const wakeCheck = matchWakePhrase(altText, wakePhrase);
            if (wakeCheck.matched) {
              if (!res.isFinal && wakeCheck.trailingCommand.length > 0 && wakeCheck.trailingCommand.length < 12) {
                continue;
              }
              logEvent(
                'onresult',
                `WAKE MATCHED ("${wakeCheck.matchedPhrase}") in "${altText}"${
                  wakeCheck.trailingCommand ? ` | trailing: "${wakeCheck.trailingCommand}"` : ''
                }`,
              );
              onTranscript?.({
                transcript: altText,
                isFinal: Boolean(res.isFinal),
                wakeMatched: true,
                matchedPhrase: wakeCheck.matchedPhrase,
              });
              triggered = true;
              stopped = true;
              lastTriggerTime = now;
              clearRestartTimer();
              cleanupCurrentRecognition();
              if (activeWakeController === controller) {
                activeWakeController = null;
              }
              onStatusChange?.('off');
              onWake?.({
                wakePhrase: wakeCheck.matchedPhrase,
                rawTranscript: altText,
                trailingCommand: wakeCheck.trailingCommand,
                engine: 'browser_speech',
              });
              return;
            }
          }
        }

        if (latestTranscript) {
          logEvent('onresult', `${latestIsFinal ? 'final' : 'interim'}: "${latestTranscript}"`);
          onTranscript?.({
            transcript: latestTranscript,
            isFinal: latestIsFinal,
            wakeMatched: false,
            matchedPhrase: '',
          });
        }
      };

      instance.onspeechend = () => {
        if (stopped || recognition !== instance) return;
        logEvent('onspeechend', `session #${currentSession}`);
      };

      instance.onaudioend = () => {
        if (stopped || recognition !== instance) return;
        logEvent('onaudioend', `session #${currentSession}`);
      };

      instance.onerror = (event) => {
        if (stopped || recognition !== instance) return;
        const code = event?.error || 'unknown';
        lastErrorCode = code;
        logEvent('onerror', `code=${code}${event?.message ? ` (${event.message})` : ''}`);

        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
          stopped = true;
          clearRestartTimer();
          cleanupCurrentRecognition();
          if (activeWakeController === controller) activeWakeController = null;
          onStatusChange?.(code === 'service-not-allowed' ? 'unavailable' : 'error');
          onError?.(mapSpeechError(code), code);
          return;
        }

        if (code === 'network') {
          stopped = true;
          clearRestartTimer();
          cleanupCurrentRecognition();
          if (activeWakeController === controller) activeWakeController = null;
          onStatusChange?.('unavailable');
          onError?.(
            'Browser SpeechRecognition network error: speech service is unreachable. Switch Wake Engine to "Local VAD + HISARO Whisper" or use Tap-to-Talk.',
            code,
          );
          return;
        }

        if (code !== 'no-speech' && code !== 'aborted') {
          stopped = true;
          clearRestartTimer();
          cleanupCurrentRecognition();
          if (activeWakeController === controller) activeWakeController = null;
          onStatusChange?.('error');
          onError?.(mapSpeechError(code), code);
        }
      };

      instance.onend = () => {
        if (recognition !== instance) return;
        logEvent(
          'onend',
          `session #${currentSession}, stopped=${stopped}, triggered=${triggered}, lastError=${lastErrorCode || 'none'}`,
        );
        recognition = null;
        if (!stopped && !triggered) {
          onStatusChange?.('restarting');
          const delay = lastErrorCode === 'no-speech' ? 350 : 600;
          restartTimer = setTimeout(() => {
            if (!stopped && !triggered) {
              startSession();
            }
          }, delay);
        } else if (stopped) {
          onStatusChange?.((prev) => (prev === 'error' || prev === 'unavailable' ? prev : 'off'));
        }
      };

      instance.start();
    } catch (err) {
      const msg = err?.message || 'Could not start wake-phrase microphone listener.';
      logEvent('onerror', `start() threw: ${msg}`);
      stopped = true;
      if (activeWakeController === controller) activeWakeController = null;
      onStatusChange?.('error');
      onError?.(msg, 'start-failed');
    }
  }

  const controller = {
    stop() {
      if (stopped) return;
      stopped = true;
      clearRestartTimer();
      cleanupCurrentRecognition();
      if (activeWakeController === controller) {
        activeWakeController = null;
      }
      onStatusChange?.('off');
    },
  };

  activeWakeController = controller;
  startSession();

  return controller;
}
