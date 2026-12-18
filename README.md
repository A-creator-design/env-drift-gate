# env-drift-gate

## 1. Project name and overview

**env-drift-gate** detects configuration drift between deployment environments (dev, staging, production) *before* broken or insecure settings reach production. Teams register a project, paste `.env` content per environment, inspect diffs, acknowledge intentional differences, roll back to earlier versions, download a clean `.env.example`, and run a CI-style gate that answers **200 PASS** or **422 BLOCKED**.

## 2. Core features and functionality

* Append-only, versioned snapshots per environment (v1, v2, ...), with non-destructive rollback (rollback appends a new version).
* Diff any two references: `dev@latest`, `production@3`, etc. Reports changed values, `MISSING` keys, `EMPTY_VALUE` (distinct from missing), extra keys, suspected typos/renames with confidence, and secrets reused across environments.
* Acknowledge intentional drift per (project, environment, key) with a reason.
* Policy gate: evaluates the latest snapshot against project rules (`MISSING`, `EMPTY_VALUE`, `MUST_BE_SECRET`, `NO_SNAPSHOT`), excluding acknowledged keys.
* `.env.example` template download. Idempotent seed script with a demo project.

## 3. Technologies used

MongoDB (Mongoose), Express.js 5, React 18 (Vite), Node.js >= 20 (ES modules, built-in `node:test`). Plain JavaScript.

## 4. Architecture and secret-fingerprinting flow

```
React (Vite) --HTTP--> Express routes --> controller --> Mongoose --> MongoDB
                                             |
                                       utils/envParser.js (parse, classify, HMAC, diff)
```

Submitting a snapshot:

1. Raw `.env` text is parsed in memory; it is never stored or logged.
2. A key matching `SECRET|KEY|TOKEN|PASSWORD|PASS|URI|CREDENTIAL|DSN` (case-insensitive) is a secret.
3. Every non-empty value is hashed: `HMAC-SHA256(key = "${HMAC_PEPPER}:${projectId}")`, truncated to 24 hex chars. Only the digest (plus a preview for non-secret keys) is stored.
4. Digests are compared in constant time (`timingSafeEqual`, after a length check).
5. API responses are built from a whitelist, so `valueHash` never reaches the client.

Typo detection uses an optimal-string-alignment distance (Levenshtein plus adjacent transposition). Plain Levenshtein scores `REDIS_URL` vs `REIDS_URL` at 0.778, just under the 0.78 threshold; counting a transposition as one edit gives 0.889.

## 5. Setup and installation

Requirements: Node.js >= 20, a running MongoDB.

```bash
cd server && npm install && cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # paste into HMAC_PEPPER in server/.env
cd ../client && npm install && cp .env.example .env
```

The server refuses to start if `HMAC_PEPPER` is missing or shorter than 32 characters.

## 6. Running

```bash
cd server && npm run seed      # demo project "checkout-api" (safe to re-run)
cd server && npm start         # API on :5000
cd server && npm test          # unit + API tests (no database required)
cd client && npm run dev       # UI on :5173
cd client && npm run build
```

Demo: select `checkout-api`, run the production gate (expect 422 BLOCKED because `REDIS_URL` is missing), then compare `dev@latest` with `production@latest`.

## 7. Screenshots / demonstration

### Gate blocked (422)

![Gate blocked](https://raw.githubusercontent.com/A-creator-design/env-drift-gate/main/docs/gate-blocked.png)



### Diff view (typo, reused secret, drift items)

![Diff view](https://raw.githubusercontent.com/A-creator-design/env-drift-gate/main/docs/diff.png)



### Acknowledged drift and version history

![Acknowledged and history](https://raw.githubusercontent.com/A-creator-design/env-drift-gate/main/docs/acknowledged-history.png)



### Gate passing after acknowledgement (200)

![Gate pass](https://raw.githubusercontent.com/A-creator-design/env-drift-gate/main/docs/gate-pass.png)

## 8. AI Development Experience (Code0 / frigga.code0)

I used the Code0 VS Code extension to understand, review and test the code. For each task I checked the output against the real code myself.



1. **Project structure overview**

   - Code0 helped: listed the folders and described the main flow.

   - I verified: read the files and found mistakes. It said the middleware handles authentication (there is none), listed only one model (there are three), and used the wrong route names.

   - Outcome: I understood the structure and corrected its errors.



2. **Explaining `envParser.js`**

   - Code0 helped: explained each function and how `REDIS_URL` vs `REIDS_URL` is detected (shared last word, a swapped pair counted as one edit, 0.78 threshold).

   - I verified: compared it with the code. The typo explanation was right. It wrongly said secrets get a preview (they don't), and it described typo checks as running on keys present in both snapshots (they only run on missing vs extra keys).

   - Outcome: I can explain the parsing, hashing and diff logic.



3. **Adding a unit test for `parseEnv`**

   - Code0 helped: wrote a test for quoted values, inline comments and `export` lines. Its first run failed on a missing import, which it fixed.

   - I verified: read the test and ran `npm test` myself. All 12 tests passed.

   - Outcome: test coverage for the parser increased from 11 to 12 tests.



4. **Bug review of `projectController.js`**

   - Code0 helped: listed possible bugs and validation gaps (read-only).

   - I verified: checked its main claims in `listSnapshots`, `Project.js` and `errorHandler.js`. Most were false, because it had not read the schema defaults or the error middleware. A few small issues were real.

   - Outcome: no change for the false alarms; I picked one real issue to fix.



5. **Making `deleteProject` safer**

   - Code0 helped: the review pointed at the delete order.

   - I verified: I changed the order myself so snapshots and acknowledgements are deleted before the project, ran `npm test` (12 passing), restarted the server and deleted a test project in the UI.

   - Outcome: a failed child delete no longer leaves orphaned data.

## 9. Security design trade-offs and known limitations

* HMAC-SHA256 is a keyed digest, not encryption: values cannot be recovered from storage, but they also cannot be decrypted later.
* Digest equality within a project intentionally reveals that a secret is reused across environments. Scoping by `projectId` prevents cross-project correlation.
* Secret detection is regex-on-key-name. A secret stored under an innocuous name (e.g. `AUTH_HEADER`) is treated as non-secret, and its truncated preview is stored.
* Low-entropy secrets could be brute-forced by someone who has both the database and the pepper.
* Rule `type` (port/url/boolean) is stored and used in templates but is not validated by the gate, since secret values are not retained.
* v1 has no authentication or RBAC.

