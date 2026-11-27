# GMatrixMint (GMM) — General Money Manager

**Speak it. Scan it. Structure it. Understand your money.**

GMatrixMint (GMM) is an AI-powered financial management and bookkeeping platform designed to help anyone organise, track and understand their money in one place.

Whether you're a student managing monthly expenses, a salaried individual tracking income and savings, a freelancer handling payments, or a shop owner maintaining financial records, GMM provides a simple way to bring your financial information together.

Users can add transactions through voice notes, upload financial documents or enter records manually. GMM helps structure this information into a digital financial ledger, making it easier to understand income, expenses, balances and overall cash flow.

The platform follows a simple approach: **one platform for everyone, without requiring users to select a financial profile during signup.**

The product name is **GMatrixMint**. **GMM** is the short name and also stands for **General Money Manager**.

---

## What is included

| Area | Included behaviour |
|---|---|
| Financial dashboard | Overview of recorded income, expenses, recent entries, activity and financial-record readiness |
| Hinglish voice capture | Browser speech-to-text with a lightweight parser; transactions are staged for review before saving |
| Financial document upload | Image/PDF/CSV upload, Firebase Storage metadata and Gemini structured extraction when Cloud Run is configured |
| Review queue | Edit, approve or remove staged entries before they reach the ledger |
| Financial ledger | Search and manage recorded transactions, view incoming and outgoing amounts, and export records as CSV |
| Payment and reminder tools | WhatsApp reminder drafts and UPI payment-intent links where applicable |
| Cash flow | Deterministic income/outflow summary and date-based chart |
| Financial readiness pack | Downloadable JSON information pack and a clearly labelled illustrative record-completeness index |
| GMM Copilot | Answers grounded in the signed-in user's financial records; deterministic financial totals are computed in server code |
| Agent activity | User-visible service/workflow events (not hidden model reasoning) |

GMM is designed around a single, straightforward financial workspace. Users do not need to select whether they are students, salaried employees, freelancers or business owners during signup.

The same core features can be used by different people according to the financial records they choose to maintain.

---

## Architecture

```text
React + Vite web app
 ├─ Firebase Authentication (Google sign-in)
 ├─ Cloud Firestore (users/{uid}/transactions and documents metadata)
 ├─ Firebase Storage (users/{uid}/documents/*)
 └─ Optional VITE_BACKEND_URL
      └─ Google Cloud Run / Express API
           ├─ Firebase Admin verifies ID tokens
           ├─ Firestore reads the authenticated user's records
           ├─ Deterministic finance functions calculate totals and balances
           └─ Gemini Enterprise Agent Platform (optional, via @google/genai)
                ├─ Natural-language explanation for the Copilot
                └─ Structured candidate extraction from image/PDF/CSV uploads
```

**Financial arithmetic stays in deterministic JavaScript functions.** Gemini receives pre-computed totals for explanation and may extract candidate fields from a document. The user reviews extracted fields before saving them.

The browser never receives a Gemini key or service-account credential.

---

## Run the demo locally

Requirements: Node.js 22 or later and npm.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`). Leave the Firebase values blank to use the browser-only demo workspace. Demo entries/settings persist in that browser's local storage.

Open **Settings → Reset sample demo data** to restore the original judging dataset.

The browser-only mode is deliberately useful as a reliable fallback:

- The **Sample** button loads a Hinglish sample transaction without needing microphone permissions.
- The voice parser creates draft rows; approve them to add them to the local ledger.
- Document upload displays clearly labelled sample extraction rows. **This is not OCR.**
- Copilot answers are local rule-based demo answers, not Gemini responses.
- No bank, UPI or Account Aggregator connection is made.

For microphone capture, use localhost or HTTPS and grant browser microphone permission. Browser speech recognition support varies; the Sample button is the guaranteed fallback.

---

## Configure Firebase

Follow [FIREBASE_SETUP.md](./FIREBASE_SETUP.md) for the current project-specific setup, including Google sign-in, Firestore, Storage, security rules and Firebase Hosting.

---

## Configure the Google Cloud Run API

The API is in `backend/`. It requires Node.js 22+, Firebase Admin Application Default Credentials and a Google Cloud project with Gemini access configured.

For using Gemini CLI as a local coding assistant, see [GEMINI_CLI_GUIDE.md](./GEMINI_CLI_GUIDE.md). This does not change the model used by the running app.

### Local API

```bash
cd backend
npm install
cp .env.example .env
```

Set `GOOGLE_CLOUD_PROJECT`, then authenticate with Application Default Credentials:

```bash
gcloud auth application-default login
npm run dev
```

The local API listens on `http://localhost:8080`. From the project root, set `VITE_BACKEND_URL=http://localhost:8080` in `.env.local` and restart Vite.

For authenticated routes, the browser must also be signed in through Firebase and the Firebase project must match the API's project.

### Deploy to Cloud Run

Set your project and region, enable the required services, and create/choose a runtime service account:

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="asia-south1"
export SERVICE_ACCOUNT="gmm-runtime@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com aiplatform.googleapis.com
```

Grant the Cloud Run runtime service account access to Firestore and Vertex AI/Gemini:

```bash
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SERVICE_ACCOUNT}" --role="roles/datastore.user"

gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SERVICE_ACCOUNT}" --role="roles/aiplatform.user"
```

Create `backend/cloudrun.env.yaml` from the example and set the actual project and frontend origins. Then deploy:

```bash
cp backend/cloudrun.env.yaml.example backend/cloudrun.env.yaml
# Edit backend/cloudrun.env.yaml before deployment.

gcloud run deploy gmm-api \
  --source backend \
  --region "$REGION" \
  --service-account "$SERVICE_ACCOUNT" \
  --allow-unauthenticated \
  --env-vars-file backend/cloudrun.env.yaml
```

The health routes are public; `/api/copilot` and `/api/ingest/document` require a valid Firebase ID token and verify it server-side. The Cloud Run runtime identity must have the IAM permissions above. The app itself does not contain any service-account key.

After deployment, copy the Cloud Run service URL into root `.env.local`:

```dotenv
VITE_BACKEND_URL=https://YOUR-CLOUD-RUN-SERVICE-URL
```

Build and deploy the frontend to Firebase Hosting:

```bash
# From the project root; Vite embeds VITE_* values at build time.
npm run build
firebase deploy --only hosting
```

For production, update `GMM_WEB_ORIGINS` in `backend/cloudrun.env.yaml` to the exact HTTPS Firebase Hosting domain(s) you use. Re-deploy the API after changing it. Do not use a wildcard CORS origin.

### API endpoints

| Method | Route | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | No | Basic process health |
| GET | `/api/health` | No | API, Firebase Admin and Gemini configuration status |
| POST | `/api/copilot` | Firebase ID token | Loads the signed-in user's latest financial records and returns a grounded answer |
| POST | `/api/ingest/document` | Firebase ID token | Accepts one image/PDF/CSV file (max 15 MB) and returns candidate transaction rows |

See [backend-contract.md](./backend-contract.md) for request and response details.

---

## Important product boundaries (say these accurately in the demo)

These are intentional prototype boundaries, not features to imply are already production integrations:

- **No real bank or UPI statement connection.** The reconciliation button runs a built-in sample scenario. It does not fetch a statement or match bank transactions.
- **Readiness index is illustrative.** The `680 → 715` transition is a demonstration of record-completeness UX, not a credit-bureau score, loan approval prediction or lending decision.
- **No OCEN or Account Aggregator connection.** The downloaded JSON is a GMM financial information pack, not a signed OCEN application or AA data payload. Real AA data sharing requires supported participants and explicit consent flows.
- **No automated WhatsApp sending.** The app opens a pre-filled draft for the user to review and send.
- **No payment execution.** The UPI deep link opens a compatible payment app; GMM does not initiate or confirm a payment.
- **No BigQuery integration yet.** The Copilot reads Firestore records. BigQuery is deliberately marked as a future integration in the UI.
- **No tax engine.** The assistant can organise records for review, but does not calculate GST liability or provide tax advice.
- **Browser-only document fallback is mock data, not OCR.** Real extraction requires the configured Cloud Run + Gemini service. All candidates still need user approval.
- **No mandatory financial profile selection.** GMM does not require users to identify themselves as students, salaried employees, freelancers or business owners to access the platform.

These distinctions make the live demo credible and prevent a judge from mistaking a prototype interaction for a live financial integration.

---

## Tests and build

From the project root:

```bash
npm test                 # Frontend finance/parser tests
npm run test:api         # Backend deterministic finance tests
npm run test:all         # Both suites
npm run build            # Production Vite build
```

The backend can also be syntax checked with:

```bash
node --check backend/src/server.js
node --check backend/src/finance.js
```

---

## Future enhancements

GMM is designed to grow into a more complete financial intelligence platform. Potential future additions include:

- AI-powered transaction categorisation and anomaly detection.
- Cash-flow forecasting and spending insights.
- Savings goals and emergency-fund planning.
- Personalised financial health reports.
- Tax and compliance assistance based on applicable user circumstances.
- Multilingual voice-based transaction entry.
- Advanced financial analytics and what-if simulations.
- Optional integrations with supported financial data providers, subject to consent and availability.

## Vision

**GMatrixMint aims to make financial management simple and accessible for everyone.**

Instead of maintaining scattered records and manually calculating finances, users can bring their financial information into one place, understand where their money goes and make more informed financial decisions.

**One platform. Every kind of user. Better financial clarity.**
