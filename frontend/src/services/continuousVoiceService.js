import {
  isMediaRecorderSupported,
  mapMicPermissionError,
  pickSupportedAudioMimeType,
} from '../utils/speech.js';

/**
 * Single-stream Continuous Voice Capture Manager.
 * Acquires ONE getUserMedia stream and ONE AudioContext/AnalyserNode, switching cleanly between:
 *  - 'wake'         : local RMS VAD; uploads only short speech bursts to checkWakeAudio
 *  - 'command'      : auto-captures full command with pause tolerance (~1100ms trailing silence)
 *  - 'confirmation' : auto-captures short yes/no/edit reply (~850ms trailing silence)
 *  - 'paused'       : suspends recording/VAD cleanly during TTS playback, processing, or saving
 */
export function createContinuousVoiceController({
  wakePhrase = 'Hey Hisaro',
  language = 'en-IN',
  checkWakeAudio,
  onWakeDetected,
  onSpeechCaptured,
  onNoSpeech,
  onAudioLevel,
  onMicStateChange,
  onDiagnosticEvent,
  onError,
}) {
  let destroyed = false;
  let currentMode = 'paused'; // 'wake' | 'command' | 'confirmation' | 'paused'
  let mediaStream = null;
  let audioCtx = null;
  let analyser = null;
  let monitorTimer = null;
  let activeRecorder = null;
  let recorderMode = null;
  let discardNextStop = false;
  let chunks = [];
  let recorderStartedAt = 0;
  let speechFrames = 0;
  let hasSpoken = false;
  let lastSpeechAt = 0;
  let isCheckingWake = false;
  let wakeCooldownUntil = 0;
  let consecutiveWakeFailures = 0;
  let pickedMime = pickSupportedAudioMimeType();
  let adaptiveThreshold = 0.014;
  let activeLanguage = language;
  let activeWakePhrase = wakePhrase;

  const log = (ev, detail = '') => {
    const ts = new Date().toISOString();
    const prefix = `[HISARO ContinuousVoice ${ts}] ${ev}`;
    if (ev === 'onerror') {
      console.warn(detail ? `${prefix}: ${detail}` : prefix);
    } else {
      console.info(detail ? `${prefix}: ${detail}` : prefix);
    }
    onDiagnosticEvent?.({ event: ev, timestamp: ts, detail });
  };

  function stopCurrentRecorder({ discard = true } = {}) {
    const rec = activeRecorder;
    if (!rec) return;
    discardNextStop = discard;
    activeRecorder = null;
    recorderMode = null;
    if (rec.state === 'recording') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
  }

  function startRecorderForMode(targetMode) {
    if (destroyed || !mediaStream || activeRecorder) return;
    if (targetMode !== 'wake' && targetMode !== 'command' && targetMode !== 'confirmation') return;

    try {
      chunks = [];
      discardNextStop = false;
      speechFrames = targetMode === 'wake' ? 1 : 0;
      hasSpoken = targetMode === 'wake';
      recorderStartedAt = Date.now();
      lastSpeechAt = Date.now();
      pickedMime = pickSupportedAudioMimeType();

      const rec = pickedMime.mimeType
        ? new MediaRecorder(mediaStream, { mimeType: pickedMime.mimeType })
        : new MediaRecorder(mediaStream);

      const capturedMode = targetMode;
      recorderMode = capturedMode;
      activeRecorder = rec;

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      rec.onstop = () => {
        const recordedChunks = chunks;
        const shouldDiscard = discardNextStop || destroyed;
        const spokeDuringCapture = hasSpoken;
        chunks = [];
        if (activeRecorder === rec) {
          activeRecorder = null;
          recorderMode = null;
        }
        discardNextStop = false;

        if (shouldDiscard) return;
        if (!recordedChunks.length || !spokeDuringCapture) {
          if (capturedMode === 'command' || capturedMode === 'confirmation') {
            onNoSpeech?.({ mode: capturedMode });
          }
          return;
        }

        const blob = new Blob(recordedChunks, {
          type: pickedMime.mimeType || 'audio/webm',
        });

        if (blob.size < 700) {
          if (capturedMode === 'command' || capturedMode === 'confirmation') {
            onNoSpeech?.({ mode: capturedMode });
          }
          return;
        }

        if (capturedMode === 'wake') {
          evaluateWakeBlob(blob);
        } else {
          // Automatically pause while parent processes/transcribes/speaks
          currentMode = 'paused';
          log('capture-complete', `mode=${capturedMode}, ${(blob.size / 1024).toFixed(1)} KB`);
          onSpeechCaptured?.({
            mode: capturedMode,
            audioBlob: blob,
            filename: `hisaro-${capturedMode}.${pickedMime.ext || 'webm'}`,
          });
        }
      };

      rec.start(180);
    } catch (err) {
      const msg =
        err?.message || 'Audio recording format is unsupported in this browser.';
      log('onerror', msg);
      onError?.({ code: 'RECORDER_ERROR', message: msg });
    }
  }

  async function evaluateWakeBlob(blob) {
    if (destroyed || currentMode !== 'wake' || Date.now() < wakeCooldownUntil) return;
    if (typeof checkWakeAudio !== 'function') return;

    isCheckingWake = true;
    log('wake-check-sent', `${(blob.size / 1024).toFixed(1)} KB burst`);
    try {
      const res = await checkWakeAudio({
        audioBlob: blob,
        filename: `wake.${pickedMime.ext || 'webm'}`,
        wakePhrase: activeWakePhrase,
        language: activeLanguage,
      });
      consecutiveWakeFailures = 0;
      if (destroyed || currentMode !== 'wake') return;

      log(
        'wake-check-result',
        res?.wake_detected
          ? `DETECTED "${res.matched_phrase}" ("${res.transcript}")`
          : `${res?.reason || 'no_match'}${res?.transcript ? `: "${res.transcript}"` : ''}`,
      );

      if (res?.wake_detected && Date.now() >= wakeCooldownUntil) {
        wakeCooldownUntil = Date.now() + 2500;
        currentMode = 'paused';
        stopCurrentRecorder({ discard: true });
        onAudioLevel?.(0);
        onWakeDetected?.({
          wakePhrase: res.matched_phrase || activeWakePhrase,
          rawTranscript: res.transcript || activeWakePhrase,
          trailingCommand: res.trailing_command || '',
          engine: res.engine || 'local_whisper_vad',
        });
      }
    } catch (err) {
      consecutiveWakeFailures += 1;
      const msg = err?.message || 'Wake-word service failure.';
      log('onerror', msg);
      if (consecutiveWakeFailures >= 2 || err?.code === 'WAKE_ENGINE_UNAVAILABLE') {
        currentMode = 'paused';
        stopCurrentRecorder({ discard: true });
        onError?.({ code: err?.code || 'WAKE_CHECK_ERROR', message: msg });
      }
    } finally {
      isCheckingWake = false;
    }
  }

  function startMonitorLoop() {
    if (monitorTimer || !analyser) return;
    const timeData = new Float32Array(analyser.fftSize);
    const POLL_MS = 80;

    monitorTimer = setInterval(() => {
      if (destroyed || !analyser) return;
      if (document?.hidden && currentMode !== 'paused') {
        return;
      }

      if (currentMode === 'paused') {
        onAudioLevel?.(0);
        return;
      }

      analyser.getFloatTimeDomainData(timeData);
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        sumSq += timeData[i] * timeData[i];
      }
      const rms = Math.sqrt(sumSq / timeData.length);
      const levelPct = Math.min(100, Math.round((rms / 0.11) * 100));
      onAudioLevel?.(levelPct);

      const now = Date.now();
      const isSpeechFrame = rms >= adaptiveThreshold;

      if (currentMode === 'wake') {
        if (Date.now() < wakeCooldownUntil || isCheckingWake) return;
        if (isSpeechFrame) {
          lastSpeechAt = now;
          if (!activeRecorder) {
            startRecorderForMode('wake');
          }
        }
        if (activeRecorder && recorderMode === 'wake' && activeRecorder.state === 'recording') {
          const elapsed = now - recorderStartedAt;
          const silenceFor = now - lastSpeechAt;
          if ((silenceFor >= 450 && elapsed >= 700) || elapsed >= 2200) {
            try {
              activeRecorder.stop();
            } catch {
              activeRecorder = null;
            }
          }
        }
        return;
      }

      // Continuous command or confirmation capture mode
      if (activeRecorder && recorderMode === currentMode && activeRecorder.state === 'recording') {
        if (isSpeechFrame) {
          speechFrames += 1;
          lastSpeechAt = now;
          if (!hasSpoken && speechFrames >= 2) {
            hasSpoken = true;
            log('vad-speech-onset', `mode=${currentMode}`);
          }
        } else if (!hasSpoken) {
          speechFrames = Math.max(0, speechFrames - 1);
        }

        const elapsed = now - recorderStartedAt;
        const silenceFor = now - lastSpeechAt;
        const silenceTailMs = currentMode === 'confirmation' ? 850 : 1150;
        const maxUtteranceMs = currentMode === 'confirmation' ? 6000 : 9500;
        const noSpeechTimeoutMs = currentMode === 'confirmation' ? 9500 : 13000;

        if (hasSpoken) {
          if ((silenceFor >= silenceTailMs && elapsed >= 650) || elapsed >= maxUtteranceMs) {
            try {
              activeRecorder.stop();
            } catch {
              activeRecorder = null;
            }
          }
        } else if (elapsed >= noSpeechTimeoutMs) {
          log('no-speech-timeout', `mode=${currentMode}`);
          stopCurrentRecorder({ discard: true });
          const timedOutMode = currentMode;
          currentMode = 'paused';
          onNoSpeech?.({ mode: timedOutMode });
        }
      }
    }, POLL_MS);
  }

  function handleVisibilityChange() {
    if (document.hidden && activeRecorder) {
      log('tab-suspended', 'Pausing active recording while tab is hidden');
      stopCurrentRecorder({ discard: true });
    } else if (!document.hidden && !destroyed && (currentMode === 'command' || currentMode === 'confirmation')) {
      log('tab-resumed', `Resuming ${currentMode} capture`);
      startRecorderForMode(currentMode);
    }
  }

  async function init(initialMode = 'wake') {
    if (!isMediaRecorderSupported()) {
      const msg = 'Microphone capture (MediaRecorder/getUserMedia) is unavailable in this browser.';
      onMicStateChange?.('error');
      onError?.({ code: 'MEDIA_UNSUPPORTED', message: msg });
      return false;
    }

    onMicStateChange?.('connecting');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (destroyed) {
        mediaStream.getTracks().forEach((t) => t.stop());
        return false;
      }

      const track = mediaStream.getAudioTracks()[0];
      if (track) {
        track.onended = () => {
          if (!destroyed) {
            log('onerror', 'Microphone track disconnected');
            onMicStateChange?.('disconnected');
            onError?.({
              code: 'MIC_DISCONNECTED',
              message: 'Microphone was disconnected. Please reconnect and retry.',
            });
          }
        };
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('Web Audio API (AudioContext) is unavailable in this browser.');
      }
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      // Brief 200ms ambient noise floor calibration
      const sampleBuf = new Float32Array(analyser.fftSize);
      await new Promise((r) => setTimeout(r, 180));
      if (analyser && !destroyed) {
        analyser.getFloatTimeDomainData(sampleBuf);
        let sq = 0;
        for (let i = 0; i < sampleBuf.length; i += 1) sq += sampleBuf[i] * sampleBuf[i];
        const ambientRms = Math.sqrt(sq / sampleBuf.length);
        adaptiveThreshold = Math.max(0.013, Math.min(0.028, ambientRms * 2.2));
      }

      document?.addEventListener('visibilitychange', handleVisibilityChange);
      onMicStateChange?.('connected');
      log('mic-connected', `Single stream ready (VAD threshold=${adaptiveThreshold.toFixed(4)})`);
      startMonitorLoop();
      controller.setMode(initialMode);
      return true;
    } catch (err) {
      const msg = mapMicPermissionError(err);
      log('onerror', msg);
      onMicStateChange?.(err?.name === 'NotAllowedError' ? 'denied' : 'error');
      onError?.({ code: err?.name || 'MIC_ERROR', message: msg });
      return false;
    }
  }

  const controller = {
    init,
    setConfig({ language: nextLang, wakePhrase: nextPhrase } = {}) {
      if (nextLang) activeLanguage = nextLang;
      if (nextPhrase) activeWakePhrase = nextPhrase;
    },
    setMode(nextMode) {
      if (destroyed) return;
      if (currentMode === nextMode && (nextMode === 'paused' || nextMode === 'wake' || activeRecorder)) {
        return;
      }
      log('mode-transition', `${currentMode} -> ${nextMode}`);
      stopCurrentRecorder({ discard: true });
      currentMode = nextMode;
      if (nextMode === 'paused') {
        onAudioLevel?.(0);
      } else if (nextMode === 'command' || nextMode === 'confirmation') {
        startRecorderForMode(nextMode);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      currentMode = 'paused';
      document?.removeEventListener('visibilitychange', handleVisibilityChange);
      if (monitorTimer) {
        clearInterval(monitorTimer);
        monitorTimer = null;
      }
      stopCurrentRecorder({ discard: true });
      if (audioCtx) {
        try {
          audioCtx.close();
        } catch {
          // ignore
        }
        audioCtx = null;
      }
      analyser = null;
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
      onMicStateChange?.('disconnected');
      log('destroyed', 'Continuous voice stream closed cleanly');
    },
  };

  return controller;
}
