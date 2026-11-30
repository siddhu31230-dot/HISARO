import { ALL_LANGUAGES, getLanguageMeta } from '../i18n/languages';

export const SPEECH_LANGUAGES = ALL_LANGUAGES.map((l) => ({
  code: l.bcp47,
  shortCode: l.code,
  label: `${l.nativeName} (${l.name})`,
  shortLabel: l.nativeName,
  whisperSupported: l.whisperSupported,
  browserSttSupported: l.browserSttSupported,
  sampleCommand: l.sampleCommand,
}));

export function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported() {
  return Boolean(getSpeechRecognitionCtor());
}

export function isMediaRecorderSupported() {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function pickSupportedAudioMimeType() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) {
    return { mimeType: '', ext: 'webm' };
  }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/mp4', ext: 'mp4' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ];
  for (const item of candidates) {
    if (MediaRecorder.isTypeSupported(item.mimeType)) {
      return item;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function findTtsVoice(language = 'en-IN') {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;
  const meta = getLanguageMeta(language);
  const bcp = meta.bcp47.toLowerCase();
  const short = meta.code.toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === bcp) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(`${short}-`) || v.lang.toLowerCase() === short) ||
    null
  );
}

export function mapMicPermissionError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was denied. Please allow microphone access in your browser address bar and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device. Connect a microphone or type your command below.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is currently busy in another app. Close the other app or type your command below.';
  }
  return 'Could not access microphone. Please check browser permissions or type your command below.';
}

export function mapSpeechError(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Please allow microphone access in your browser settings or type your command below.';
    case 'no-speech':
      return 'No speech was detected. Please speak clearly into your microphone and try again.';
    case 'audio-capture':
      return 'No working microphone was detected on this device. Please use manual text input below.';
    case 'network':
      return 'Browser speech service was unreachable; switched to HISARO server audio transcription.';
    case 'language-not-supported':
      return 'Selected language is not supported natively by this browser; using HISARO server audio transcription.';
    case 'aborted':
      return 'Listening stopped.';
    default:
      return 'Speech recognition could not capture your command. Please try again or type manually.';
  }
}

export function speakText(text, language = 'en-IN') {
  if (!isSpeechSynthesisSupported() || !text) return false;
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

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking() {
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancellation errors
    }
  }
}
