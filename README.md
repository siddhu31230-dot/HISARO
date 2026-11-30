# HISARO — Your Business. Your Voice.

**HISARO** is a voice-first AI bookkeeping assistant built for Indian kirana shop owners to manage customer credit (*udhaar*), payments, and daily sales effortlessly.

> Developed for **Scaler × Wispr Flow Round 2**.

---

## Key Features

- **Voice-First Bookkeeping**: Speak naturally in **English, Hinglish, Hindi, or Telugu** (via Browser Web Speech API with instant manual text input fallback) to record transactions or query balances.
- **Preview Before Save**: HISARO parses speech into a structured transaction preview (`CREDIT`, `PAYMENT`, or `SALE`), validates customer & amount, and saves to SQLite **only after explicit confirmation**.
- **Spoken Responses**: Uses Browser Text-to-Speech (`speechSynthesis`) to read confirmations and live balance answers aloud.
- **Database-Backed Dashboard**: Real-time KPIs (*Today's Sales*, *Total Outstanding Udhaar*, *Payments Collected*, *Total Customers*), 6-month overview chart, and recent transactions—with clean empty states and zero fabricated numbers.
- **Customer & Khata Management**: Add, edit, search, and delete customers (with two-step safeguards when ledger history exists) plus individual customer ledger views showing *Total Credit*, *Total Payments*, and *Outstanding Balance* calculated directly from SQLite records.
- **Financial Reports & CSV Export**: Daily (14-day), weekly (8-week), and monthly (6-month) reports alongside customer-wise balance breakdowns and CSV export.
- **Data Integrity & Reliability**: Parameterized SQLite queries, integer-paise balance precision, idempotency-key & 30-second duplicate transaction protection, and zero mandatory paid API keys.

---

## Technical Architecture

| Layer | Technology |
| --- | --- |
| **Frontend** | React 18, Vite 6, Tailwind CSS v4, Lucide Icons |
| **Backend** | Python FastAPI, Pydantic v2, Uvicorn |
| **Database** | SQLite (WAL mode, foreign keys enforced, parameterized queries) |
| **Voice I/O** | Browser Web Speech API (`SpeechRecognition` / `speechSynthesis`) + deterministic multilingual NLU parser |
| **Containerisation** | Docker & Docker Compose (Nginx reverse-proxying `/api` to FastAPI) |

### Project Structure

```text
HISARO/
├── backend/
│   ├── app/
│   │   ├── main.py                # FastAPI entrypoint, CORS, healthcheck, error handlers
│   │   ├── database.py            # SQLite connection manager & schema initialization
│   │   ├── schemas.py             # Pydantic v2 validation schemas
│   │   ├── routers/               # REST endpoints (dashboard, customers, transactions, voice, reports, settings)
│   │   └── services/
│   │       ├── ledger.py          # Ledger calculations, duplicate guards, reports
│   │       └── voice_parser.py    # Multilingual NLU parser & live query engine
│   ├── tests/
│   │   └── test_api.py            # Automated pytest integration & voice-parser suite
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/client.js          # REST client & structured error handling
│   │   ├── components/            # Charts & TransactionModal
│   │   ├── pages/                 # Dashboard, VoiceAssistant, Customers, Transactions, Reports, Settings
│   │   └── utils/                 # INR formatters, CSV export, Web Speech wrappers
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
├── docker-compose.yml
├── .env.example
└── .gitignore
```

---

## Quick Start

### Option 1: One-Command Startup with Docker Compose

No paid API keys are required.

```bash
docker compose up --build
```

- **App UI**: http://localhost:3000
- **Backend API & Docs**: http://localhost:8000/docs
- **Persistent SQLite Volume**: `hisaro_data` mounted at `/app/data` inside `hisaro-backend`

To stop:

```bash
docker compose down
```

### Option 2: Local Development Setup

#### 1. Start the Backend (FastAPI + SQLite)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

#### 2. Start the Frontend (React + Vite)

In a new terminal:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 in Chrome or Edge (for full Browser Web Speech API microphone support) or any modern browser using the manual command input.

---

## Demonstration Walkthrough

1. Open **HISARO** and navigate to **Customers** → add customer **Ramesh**.
2. Open **Voice Assistant** and speak (or type):
   > `"Ramesh ko 200 rupaye ka udhaar likh do."`
3. HISARO identifies **Ramesh**, extracts **₹200**, sets type **Credit (Udhaar)**, and displays a confirmation preview.
4. Click **Confirm & Save** → HISARO persists the transaction to SQLite and speaks:
   > `"Ramesh ka ₹200 udhaar successfully add ho gaya."`
5. Ask:
   > `"Ramesh ka total udhaar kitna hai?"`
   HISARO queries the live database and responds with **₹200**.
6. Speak or record a **₹50 payment** from Ramesh (`"Ramesh ne 50 rupaye de diye."`) and confirm.
7. Verify Ramesh's **Outstanding Balance** is **₹150**.
8. Refresh the browser page — all data remains persisted in SQLite.

---

## REST API Documentation

Interactive OpenAPI/Swagger docs are available at `http://localhost:8000/docs` when the backend is running.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Backend and SQLite health check |
| `GET` | `/api/dashboard` | Live dashboard KPIs, 6-month chart, and recent transactions |
| `GET` | `/api/customers` | List customers with DB-computed credit, payment, and balance totals |
| `POST` | `/api/customers` | Add a new customer (duplicate-name protected) |
| `GET` | `/api/customers/{id}` | Customer profile and complete transaction ledger |
| `PUT` | `/api/customers/{id}` | Update customer details |
| `DELETE` | `/api/customers/{id}?force=false` | Delete customer (blocks if ledger exists unless `force=true`) |
| `GET` | `/api/transactions` | Query transactions with type, customer, search, and date filters |
| `POST` | `/api/transactions` | Save validated `CREDIT`, `PAYMENT`, or `SALE` transaction with duplicate protection |
| `POST` | `/api/voice/parse` | Parse transcript into a transaction preview or live database query response |
| `GET` | `/api/reports` | Daily, weekly, monthly reports and customer-wise balance summary |
| `GET` | `/api/settings` | Read persisted shop and voice preferences |
| `PUT` | `/api/settings` | Update shop name, speech language (`en-IN`, `hi-IN`, `te-IN`), and auto-speak toggle |

---

## Running Tests

### Backend Integration & Voice Parser Tests

```bash
cd backend
.venv/bin/pytest -v
```

### Frontend Production Build Check

```bash
cd frontend
npm run build
```

---

## Language & Browser Notes

- Browser speech-to-text uses the standard Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`), which works best in Chromium-based browsers (Google Chrome, Microsoft Edge).
- When speech recognition is unavailable, denied microphone permission, or offline, HISARO clearly indicates the status and provides a full manual command input box so every workflow remains usable.
