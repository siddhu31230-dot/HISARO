import { findTtsVoice, isSpeechSynthesisSupported } from '../utils/speech.js';
import { getLanguageMeta } from '../i18n/languages.js';

let activeSpeechToken = 0;
let activeFallbackTimer = null;

function clearFallbackTimer() {
  if (activeFallbackTimer) {
    clearTimeout(activeFallbackTimer);
    activeFallbackTimer = null;
  }
}

export const ttsService = {
  isSupported() {
    return isSpeechSynthesisSupported();
  },

  hasVoiceFor(language = 'en-IN') {
    return Boolean(findTtsVoice(language));
  },

  stop() {
    activeSpeechToken += 1;
    clearFallbackTimer();
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore synthesis cancellation errors
      }
    }
  },

  speak({ text, language = 'en-IN', onStart, onEnd, onError } = {}) {
    clearFallbackTimer();
    if (!isSpeechSynthesisSupported() || !text) {
      onEnd?.();
      return false;
    }

    const token = ++activeSpeechToken;
    let finished = false;
    const finish = (errored = false) => {
      if (finished || token !== activeSpeechToken) return;
      finished = true;
      clearFallbackTimer();
      if (errored) onError?.();
      onEnd?.();
    };

    try {
      window.speechSynthesis.cancel();
      const meta = getLanguageMeta(language);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = meta.bcp47;
      utterance.rate = 0.98;
      utterance.pitch = 1.0;

      const matchedVoice = findTtsVoice(meta.bcp47);
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }

      onStart?.();
      utterance.onstart = () => {
        if (token === activeSpeechToken) onStart?.();
      };
      utterance.onend = () => finish(false);
      utterance.onerror = () => finish(true);

      window.speechSynthesis.speak(utterance);

      // Guard against headless/muted Chromium builds where speechSynthesis.onend never fires
      const estimatedMs = Math.max(1100, Math.min(8500, text.length * 70));
      activeFallbackTimer = setTimeout(() => finish(false), estimatedMs);
      return true;
    } catch {
      finish(true);
      return false;
    }
  },
};
