# GMatrixMint backend contract

Base URL: `VITE_BACKEND_URL` (for example, the Cloud Run service URL).

All authenticated routes require:

```http
Authorization: Bearer <Firebase ID token>
```

The server verifies the token with Firebase Admin and derives the owner UID from the verified token. The client does not submit a UID to select the data scope.

## `GET /api/health`

Returns process and configuration information. It does not prove that Gemini IAM permissions have been tested by a live generation request.

Example:

```json
{
  "ok": true,
  "service": "gmm-cloud-run-api",
  "apiReachable": true,
  "firebaseAdminConfigured": true,
  "authenticatedWorkflowsReady": true,
  "geminiEnterpriseConfigured": true,
  "model": "gemini-3.8-flash",
  "location": "global"
}
```

## `POST /api/copilot`

Request:

```json
{ "question": "Who still owes me money?" }
```

The server reads up to 500 of the signed-in user's newest `users/{uid}/transactions` documents, computes income, paid expenses, receivables and payables in `backend/src/finance.js`, and returns a grounded response.

Response fields:

- `answer`: natural-language answer
- `source`: `gemini-enterprise-agent-platform`, `deterministic-server` or `deterministic-fallback`
- `trace`: visible workflow events; not model chain-of-thought

If Gemini is not configured or a Gemini request fails, the route returns a deterministic server answer from the ledger data.

## `POST /api/ingest/document`

Multipart form field: `file`.

Accepted file types: JPG, PNG, WEBP, HEIC, PDF and CSV. Maximum size: 15 MiB. The route requires a Firebase ID token. Gemini returns structured candidate rows; the API validates fields and numeric ranges before returning them. The API does **not** save the transaction. The merchant must review and approve candidates in the UI before they are written to Firestore.

## Status semantics

- `sale` with status `received` contributes to recorded income.
- `sale` with status `due` contributes to customer receivables, not recorded income.
- `purchase`/`expense` with status `paid` contributes to paid outflow.
- `purchase` with status `payable` contributes to supplier payables, not paid outflow.

This deliberately separates cash movement from outstanding balances.
