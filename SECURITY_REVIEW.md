# Security review ? 7 December 2026

## Changes

- Backend Mongoose updated to patched 9.13.2. ExcelJS archive/UUID dependency overrides remove the audit advisories; Excel read/write, financial exports and payment flows are regression-tested.
- Reference-option endpoints restrict managers to their assigned modules and references required by those modules.
- API error responses, including rejected origins and malformed bodies, use private/no-store caching. Temporary outages disclose no infrastructure details.
- Frontend/admin CSP blocks inline/eval scripts, object embedding and third-party framing. Razorpay, Google Fonts and the public contact map have scoped allowances. Referrer-Policy is no-referrer; HTTPS HSTS and camera/microphone/geolocation restrictions are configured.
- Registration drafts use an allowlist, never retain passwords or consent, retain only the request token/idempotency pair needed to recover submission, and delete expired data. No admin session token is stored in browser storage.
- New CI checks run lockfile installation, npm audit, regression tests and SPA builds. Actions use immutable revisions, read-only permissions and non-persisted checkout credentials.

## Verified controls

Existing tests cover server-side roles, HttpOnly/Secure/SameSite cookies, session revocation, CSRF/trusted origins, student-private access, bcrypt passwords, authenticated encryption of saved credentials/documents, exact Razorpay HMAC validation, server-owned fees, captured-payment verification, duplicate webhooks and refunds. All three current lockfiles have zero reported npm vulnerabilities. Tracked-file scans found no credential files or embedded secrets. This is a code/configuration review, not a full penetration test or an assurance of zero vulnerabilities.

## Required account-level follow-up

MongoDB credentials and Razorpay test credentials were previously pasted in chat. Treat those values as exposed: rotate the database password and exposed gateway keys in their provider dashboards, update the matching Render secrets, redeploy, then verify connectivity. Never rotate FILE_ENCRYPTION_KEY without a planned re-encryption migration, because existing encrypted records depend on it.

Atlas network allowlists, database-user privileges, hosting-account MFA, backups/restores, provider access logs and the actual live Razorpay checkout were not independently audited in provider dashboards. Restrict Atlas access to the required Render outbound ranges and the needed admin environment; do not disable TLS verification. CI checks report failures; configure branch protection if checks must block merging.

## Deployment

Browser policies take effect only after the matching Vercel production deployment. Backend fixes require the new Render deployment. Staging payment tests use synthetic gateway responses and do not charge money.


Payment-first credential delivery: new registration responses contain no password. The authenticated original checkout session can read its encrypted display password only after verified payment and within 30 minutes of capture. Background expiry cleanup and password changes remove this display copy. Email delivery is blocked before confirmed payment and provider acceptance purges the independent email ciphertext. No plaintext password is stored in browser storage, URLs or router state. Existing issued accounts are preserved.
