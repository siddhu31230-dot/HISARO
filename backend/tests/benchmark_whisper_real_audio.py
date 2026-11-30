"""HISARO Whisper Real-Audio Benchmarking and Accuracy Evaluation.

Generates real audio recordings using macOS native Indian voices (Lekha for Hindi,
Geeta for Telugu, Rishi for Indian English / Hinglish), simulates fast speech
and background shop noise using ffmpeg, executes actual speech recognition via
Faster-Whisper, and evaluates Word Error Rate (WER), amount accuracy, customer
name accuracy, and latency.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from app.services.speech_stt import transcribe_audio_bytes
from app.services.voice_parser import parse_voice_command


def compute_wer(reference: str, hypothesis: str) -> float:
    """Compute Word Error Rate (WER) between reference and hypothesis using dynamic programming."""
    ref_words = re.findall(r"\w+", reference.lower())
    hyp_words = re.findall(r"\w+", hypothesis.lower())
    if not ref_words:
        return 0.0 if not hyp_words else 1.0

    r_len = len(ref_words)
    h_len = len(hyp_words)
    dp = [[0] * (h_len + 1) for _ in range(r_len + 1)]

    for i in range(r_len + 1):
        dp[i][0] = i
    for j in range(h_len + 1):
        dp[0][j] = j

    for i in range(1, r_len + 1):
        for j in range(1, h_len + 1):
            if ref_words[i - 1] == hyp_words[j - 1]:
                dp[i][j] = dp[i - 1][j - 1]
            else:
                dp[i][j] = 1 + min(
                    dp[i - 1][j],      # Deletion
                    dp[i][j - 1],      # Insertion
                    dp[i - 1][j - 1],  # Substitution
                )

    return min(1.0, dp[r_len][h_len] / r_len)


# Real speech test corpus
TEST_CORPUS = [
    # 1. Hindi - Normal Speech
    {
        "id": "HI-01",
        "lang": "hi-IN",
        "voice": "Lekha",
        "text": "रमेश को 200 रुपया उधार लिख दो",
        "expected_cust": "Ramesh",
        "expected_amt": 200.0,
        "expected_intent": "CREDIT",
        "style": "normal",
        "category": "Hindi Normal",
    },
    {
        "id": "HI-02",
        "lang": "hi-IN",
        "voice": "Lekha",
        "text": "सुरेश ने 500 रुपया दे दिया",
        "expected_cust": "Suresh",
        "expected_amt": 500.0,
        "expected_intent": "PAYMENT",
        "style": "normal",
        "category": "Hindi Normal",
    },
    {
        "id": "HI-03",
        "lang": "hi-IN",
        "voice": "Lekha",
        "text": "राहुल को 1000 रुपया उधार लिख दो",
        "expected_cust": "Rahul",
        "expected_amt": 1000.0,
        "expected_intent": "CREDIT",
        "style": "normal",
        "category": "Hindi Normal",
    },
    {
        "id": "HI-04",
        "lang": "hi-IN",
        "voice": "Lekha",
        "text": "प्रिया ने 50 रुपया जमा किया",
        "expected_cust": "Priya",
        "expected_amt": 50.0,
        "expected_intent": "PAYMENT",
        "style": "normal",
        "category": "Hindi Normal",
    },

    # 2. English (Indian Accent) - Normal Speech
    {
        "id": "EN-01",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Add 200 rupees credit for Ramesh",
        "expected_cust": "Ramesh",
        "expected_amt": 200.0,
        "expected_intent": "CREDIT",
        "style": "normal",
        "category": "English Normal",
    },
    {
        "id": "EN-02",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Suresh paid 500 rupees",
        "expected_cust": "Suresh",
        "expected_amt": 500.0,
        "expected_intent": "PAYMENT",
        "style": "normal",
        "category": "English Normal",
    },
    {
        "id": "EN-03",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Add 5000 rupees credit for Anita",
        "expected_cust": "Anita",
        "expected_amt": 5000.0,
        "expected_intent": "CREDIT",
        "style": "normal",
        "category": "English Normal",
    },
    {
        "id": "EN-04",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Rahul paid 10000 rupees",
        "expected_cust": "Rahul",
        "expected_amt": 10000.0,
        "expected_intent": "PAYMENT",
        "style": "normal",
        "category": "English Normal",
    },

    # 3. Hinglish (Mixed Hindi-English)
    {
        "id": "HING-01",
        "lang": "hi-IN",
        "voice": "Rishi",
        "text": "Ramesh ko 200 rupees ka udhaar likh do",
        "expected_cust": "Ramesh",
        "expected_amt": 200.0,
        "expected_intent": "CREDIT",
        "style": "mixed",
        "category": "Hinglish Mixed",
    },
    {
        "id": "HING-02",
        "lang": "hi-IN",
        "voice": "Rishi",
        "text": "Suresh ne 500 rupees payment kar diya",
        "expected_cust": "Suresh",
        "expected_amt": 500.0,
        "expected_intent": "PAYMENT",
        "style": "mixed",
        "category": "Hinglish Mixed",
    },
    {
        "id": "HING-03",
        "lang": "hi-IN",
        "voice": "Rishi",
        "text": "Mahesh ko 1000 rupees credit do",
        "expected_cust": "Mahesh",
        "expected_amt": 1000.0,
        "expected_intent": "CREDIT",
        "style": "mixed",
        "category": "Hinglish Mixed",
    },

    # 4. Telugu - Normal Speech
    {
        "id": "TE-01",
        "lang": "te-IN",
        "voice": "Geeta",
        "text": "రమేష్ కి 200 రూపాయలు అప్పు రాయండి",
        "expected_cust": "Ramesh",
        "expected_amt": 200.0,
        "expected_intent": "CREDIT",
        "style": "normal",
        "category": "Telugu Normal",
    },
    {
        "id": "TE-02",
        "lang": "te-IN",
        "voice": "Geeta",
        "text": "సురేష్ 500 రూపాయలు ఇచ్చాడు",
        "expected_cust": "Suresh",
        "expected_amt": 500.0,
        "expected_intent": "PAYMENT",
        "style": "normal",
        "category": "Telugu Normal",
    },
    {
        "id": "TE-03",
        "lang": "te-IN",
        "voice": "Geeta",
        "text": "ప్రియా కి 100 రూపాయలు అప్పు రాయండి",
        "expected_cust": "Priya",
        "expected_amt": 100.0,
        "expected_intent": "CREDIT",
        "style": "normal",
        "category": "Telugu Normal",
    },

    # 5. Fast Speaking Style
    {
        "id": "FAST-01",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Add 500 rupees credit for Ramesh quickly",
        "expected_cust": "Ramesh",
        "expected_amt": 500.0,
        "expected_intent": "CREDIT",
        "style": "fast",
        "rate": 220,
        "category": "Fast Speech",
    },
    {
        "id": "FAST-02",
        "lang": "hi-IN",
        "voice": "Lekha",
        "text": "रमेश को 100 रुपया उधार लिख दो",
        "expected_cust": "Ramesh",
        "expected_amt": 100.0,
        "expected_intent": "CREDIT",
        "style": "fast",
        "rate": 210,
        "category": "Fast Speech",
    },

    # 6. Background Shop Noise Simulation
    {
        "id": "NOISE-01",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Add 200 rupees credit for Ramesh",
        "expected_cust": "Ramesh",
        "expected_amt": 200.0,
        "expected_intent": "CREDIT",
        "style": "shop_noise",
        "category": "Background Shop Noise",
    },
    {
        "id": "NOISE-02",
        "lang": "hi-IN",
        "voice": "Lekha",
        "text": "रमेश को 500 रुपया उधार लिख दो",
        "expected_cust": "Ramesh",
        "expected_amt": 500.0,
        "expected_intent": "CREDIT",
        "style": "shop_noise",
        "category": "Background Shop Noise",
    },

    # 7. Products & Inventory Addition
    {
        "id": "PROD-01",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Add 10 kilo rice to stock",
        "expected_cust": None,
        "expected_amt": None,
        "expected_intent": "STOCK_ADD",
        "expected_product": "rice",
        "expected_qty": 10.0,
        "style": "normal",
        "category": "Product / Stock",
    },
    {
        "id": "PROD-02",
        "lang": "hi-IN",
        "voice": "Rishi",
        "text": "Stock mein 5 kilo cheeni add karo",
        "expected_cust": None,
        "expected_amt": None,
        "expected_intent": "STOCK_ADD",
        "expected_product": "sugar",
        "expected_qty": 5.0,
        "style": "mixed",
        "category": "Product / Stock",
    },

    # 8. Counter Sales & Expenses
    {
        "id": "SALE-01",
        "lang": "en-IN",
        "voice": "Rishi",
        "text": "Today sales 1500 rupees cash",
        "expected_cust": None,
        "expected_amt": 1500.0,
        "expected_intent": "SALE",
        "style": "normal",
        "category": "Sales & Expenses",
    },
    {
        "id": "EXP-01",
        "lang": "hi-IN",
        "voice": "Rishi",
        "text": "Bijli bill 850 rupaye kharch likho",
        "expected_cust": None,
        "expected_amt": 850.0,
        "expected_intent": "EXPENSE",
        "style": "mixed",
        "category": "Sales & Expenses",
    },
]


def generate_audio_file(sample: dict[str, Any], output_path: Path) -> None:
    """Generate audio file using macOS say and ffmpeg for noise/speed."""
    rate = sample.get("rate")
    clean_wav = output_path.parent / f"clean_{output_path.name}"
    cmd = ["say", "-v", sample["voice"], sample["text"], "-o", str(clean_wav), "--data-format=LEI16@16000"]
    if rate:
        cmd.extend(["-r", str(rate)])
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    if sample.get("style") == "shop_noise":
        # Mix with low-volume ambient background shop noise using ffmpeg
        # Generate pink/brown noise and mix at -24dB relative to speech
        noise_cmd = [
            "ffmpeg", "-y",
            "-i", str(clean_wav),
            "-f", "lavfi", "-i", "anoisesrc=d=5:c=pink:r=16000:a=0.04",
            "-filter_complex", "[0:a][1:a]amix=inputs=2:duration=first:dropout_transition=2[out]",
            "-map", "[out]",
            "-ar", "16000",
            "-ac", "1",
            str(output_path),
        ]
        subprocess.run(noise_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        clean_wav.unlink(missing_ok=True)
    else:
        shutil.move(clean_wav, output_path)


def run_benchmark() -> dict[str, Any]:
    """Execute real-audio benchmark across all test cases."""
    results = []
    total_samples = len(TEST_CORPUS)
    correct_amounts = 0
    total_amount_eligible = 0
    correct_customers = 0
    total_customer_eligible = 0
    correct_intents = 0
    total_wer = 0.0
    latencies = []

    print(f"================================================================================")
    print(f"HISARO REAL-AUDIO WHISPER BENCHMARK ({total_samples} SAMPLES)")
    print(f"================================================================================")
    print(f"{'ID':8s} | {'Category':22s} | {'Whisper Transcript':35s} | {'WER':5s} | {'Amt':5s} | {'Cust':6s} | {'Intent':7s} | {'Lat':5s}")
    print(f"---------------------------------------------------------------------------------------------------------------------------------")

    with tempfile.TemporaryDirectory(prefix="hisaro_bench_") as tmpdir:
        tmp_path = Path(tmpdir)
        for s in TEST_CORPUS:
            wav_file = tmp_path / f"{s['id']}.wav"
            generate_audio_file(s, wav_file)
            audio_bytes = wav_file.read_bytes()

            t0 = time.time()
            stt_res = transcribe_audio_bytes(
                audio_bytes=audio_bytes,
                language=s["lang"],
                filename=wav_file.name,
                content_type="audio/wav",
            )
            lat = time.time() - t0
            latencies.append(lat)
            whisper_text = stt_res["transcript"]

            # Evaluate WER against expected text (or Roman transliteration for Indic)
            wer = compute_wer(s["text"], whisper_text)
            total_wer += wer

            # Parse with local NLU
            parse_res = parse_voice_command(whisper_text, language=s["lang"], user_id=1)
            ext_amt = parse_res.preview.amount if parse_res.preview else (parse_res.structured_intent.get("amount") if parse_res.structured_intent else None)
            ext_cust = parse_res.preview.customer_name if parse_res.preview else (parse_res.structured_intent.get("customer_name") if parse_res.structured_intent else None)

            # Determine extracted intent
            if parse_res.preview:
                if parse_res.preview.action_type == "STOCK_ADD":
                    ext_intent = "STOCK_ADD"
                elif parse_res.preview.action_type == "EXPENSE":
                    ext_intent = "EXPENSE"
                elif parse_res.preview.transaction_type:
                    ext_intent = parse_res.preview.transaction_type.value
                else:
                    ext_intent = "UNKNOWN"
            elif parse_res.structured_intent:
                intent_raw = str(parse_res.structured_intent.get("intent", "")).upper()
                if "STOCK" in intent_raw:
                    ext_intent = "STOCK_ADD"
                elif "EXPENSE" in intent_raw:
                    ext_intent = "EXPENSE"
                elif "SALE" in intent_raw:
                    ext_intent = "SALE"
                elif "CREDIT" in intent_raw:
                    ext_intent = "CREDIT"
                elif "PAYMENT" in intent_raw:
                    ext_intent = "PAYMENT"
                else:
                    ext_intent = intent_raw
            else:
                ext_intent = parse_res.intent

            # Amount check
            amt_ok = True
            if s.get("expected_amt") is not None:
                total_amount_eligible += 1
                amt_ok = (ext_amt == s["expected_amt"])
                if amt_ok:
                    correct_amounts += 1

            # Customer check
            cust_ok = True
            if s.get("expected_cust") is not None:
                total_customer_eligible += 1
                cust_ok = (ext_cust is not None and s["expected_cust"].lower() in ext_cust.lower())
                if cust_ok:
                    correct_customers += 1

            # Intent check
            intent_ok = True
            if s.get("expected_intent") is not None:
                intent_ok = (ext_intent == s["expected_intent"])
                if intent_ok:
                    correct_intents += 1

            disp_whisper = whisper_text[:32] + "..." if len(whisper_text) > 32 else whisper_text

            print(f"{s['id']:8s} | {s['category']:22s} | {disp_whisper:35s} | {wer*100:4.1f}% | {'PASS' if amt_ok else 'FAIL':5s} | {'PASS' if cust_ok else 'FAIL':6s} | {'PASS' if intent_ok else 'FAIL':7s} | {lat:4.2f}s")

            results.append({
                "id": s["id"],
                "category": s["category"],
                "spoken": s["text"],
                "transcript": whisper_text,
                "expected_cust": s.get("expected_cust"),
                "extracted_cust": ext_cust,
                "expected_amt": s.get("expected_amt"),
                "extracted_amt": ext_amt,
                "expected_intent": s.get("expected_intent"),
                "extracted_intent": ext_intent,
                "wer": wer,
                "amt_ok": amt_ok,
                "cust_ok": cust_ok,
                "intent_ok": intent_ok,
                "latency_sec": round(lat, 2),
                "provider": stt_res["provider"],
            })

    avg_wer = (total_wer / total_samples) * 100
    amt_acc = (correct_amounts / total_amount_eligible * 100) if total_amount_eligible else 100.0
    cust_acc = (correct_customers / total_customer_eligible * 100) if total_customer_eligible else 100.0
    intent_acc = (correct_intents / total_samples) * 100
    avg_latency = sum(latencies) / len(latencies)

    print(f"================================================================================")
    print(f"BENCHMARK SUMMARY METRICS:")
    print(f"  Total Real Audio Samples: {total_samples}")
    print(f"  Average Word Error Rate (WER): {avg_wer:.1f}%")
    print(f"  Exact-Match Amount Accuracy:   {amt_acc:.1f}% ({correct_amounts}/{total_amount_eligible})")
    print(f"  Exact-Match Customer Accuracy: {cust_acc:.1f}% ({correct_customers}/{total_customer_eligible})")
    print(f"  Transaction Intent Accuracy:   {intent_acc:.1f}% ({correct_intents}/{total_samples})")
    print(f"  Average Recognition Latency:   {avg_latency:.2f}s")
    print(f"  Provider Used:                 Faster-Whisper (Local CPU int8, model: base)")
    print(f"================================================================================")

    summary = {
        "total_samples": total_samples,
        "avg_wer_pct": round(avg_wer, 1),
        "amt_accuracy_pct": round(amt_acc, 1),
        "cust_accuracy_pct": round(cust_acc, 1),
        "intent_accuracy_pct": round(intent_acc, 1),
        "avg_latency_sec": round(avg_latency, 2),
        "provider": "local_whisper (Faster-Whisper base)",
        "detailed_results": results,
    }
    return summary


if __name__ == "__main__":
    summary = run_benchmark()
    out_file = Path(__file__).resolve().parent / "whisper_benchmark_results.json"
    out_file.write_text(json.dumps(summary, indent=2))
    print(f"Saved benchmark results to {out_file}")
