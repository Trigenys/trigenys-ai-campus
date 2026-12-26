# Engineering lessons learned

This file is the default RAIDER failure-memory location for this service.

Record meaningful failures and near misses with:

- context and impact;
- root cause;
- resolution;
- recurrence-prevention guardrail;
- generalized lesson when applicable.

Before risky work that resembles a known incident, search this file first.

## 2026-12-24 — Token age boundary (CAMPUS-03 pre-merge)

- Context: a negative signed-token fixture issued one second beyond the configured age limit was accepted by JOSE's max-age check because the configured clock tolerance also applies to that check.
- Cause: the application intended the configured maximum age to be a strict local policy; assuming library tolerance affected only clock skew was wrong.
- Resolution: keep cryptographic verification with JOSE; explicitly enforce the local age and strict expiry after verification.
- Guardrail: retain the signed boundary fixture and future-iat/expired/missing-claims tests; never use raw decoded claims for authorization.
- Scope: found in local testing before exposure; no live endpoint or credential affected.
