# HISARO Wake-Word Engine Setup & Compatibility Guide

HISARO implements an independent dual-mode voice system:

1. **Tap-to-Talk (Primary Voice Input)**: Uses `MediaRecorder` + `getUserMedia` -> `POST /api/voice/transcribe` (HISARO Local `faster-whisper`, or user-configured OpenAI/Groq) -> displays the recognized transcript -> sends it to `POST /api/voice/convert` -> requires explicit confirmation (`Confirm & Save` or spoken `"Haan"`).
2. **Hands-Free `"Hey Hisaro"` Wake Word (Optional, Independent Mode)**: Supports three engines without storing private API keys in frontend code.

---

## 1. Default Engine: Local Acoustic VAD + HISARO Local Whisper (`local_whisper_vad`)

- **How it works**:
  1. Requests microphone permission explicitly via `navigator.mediaDevices.getUserMedia({ audio: true })`.
  2. Monitors microphone RMS volume locally in the browser using `AudioContext` + `AnalyserNode`.
  3. Sends **zero audio** during room silence.
  4. When speech energy crosses the VAD threshold, records a short standalone speech burst (`0.75s–2.3s`) and evaluates it locally via `POST /api/voice/wake-check` on `faster-whisper` (`127.0.0.1:8000`) — **never** sending background audio to cloud STT APIs.
  5. On `"Hey Hisaro"` detection, pauses wake detection, greets the user, opens Tap-to-Talk recording, and automatically resumes wake listening once the command/TTS response completes.
- **API Keys Required**: None (runs locally using `faster-whisper` + `ffmpeg` on the HISARO backend).
- **Offline note**: Works without external internet when running against the local HISARO Python backend (`127.0.0.1:8000`) and cached local Whisper weights. Browser-only offline wake detection without a running local backend requires Porcupine Web + a custom `.ppn` keyword file.

---

## 2. Alternative Engine: Picovoice Porcupine Web SDK (`porcupine_web`)

For pure client-side WASM/WebWorker wake detection in production cloud deployments:

1. Create a Picovoice Console account (`https://console.picovoice.ai/`) and generate a **Picovoice AccessKey**.
2. Train a custom Porcupine keyword for `"Hey Hisaro"` for **Web (WASM)** and download `hey_hisaro_wasm.ppn`.
3. Install the Web SDK packages in `frontend/`:
   ```bash
   cd frontend
   npm install @picovoice/porcupine-web @picovoice/web-voice-processor
   ```
4. Place the model files in `frontend/public/models/`:
   - `frontend/public/models/hey_hisaro_wasm.ppn`
   - `frontend/public/models/porcupine_params.pv`
5. Provide the AccessKey securely via backend environment or user runtime configuration (`PICOVOICE_ACCESS_KEY` — **never hardcode private keys in `frontend/src/`**).

---

## 3. Optional Fallback Engine: Browser `SpeechRecognition` (`browser_speech`)

- Available in standard Google Chrome / Edge with active connectivity to Google's cloud speech endpoint.
- Embedded Chromium / headless browsers without Google Speech API access return `onerror: network`; HISARO immediately marks this engine `Unavailable` without infinite restart loops while leaving **Tap-to-Talk** and **Local VAD + HISARO Whisper** ready.
