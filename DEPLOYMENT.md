# Deploy BKG Classes: Vercel + Render

The three application repositories are prepared for two Vercel projects (public website and admin) plus one Render Node web service. No deployment or DNS change has been performed by preparing these files.

## Target layout

| Address | Service | Repository root directory |
| --- | --- | --- |
| `https://bkgclasses.in` (+ `www`) | Vercel public website | `Bkgis_classes_Frontend` / `.` |
| `https://admin.bkgclasses.in` | Vercel admin | `Bkgis_classes_Admin` / `.` |
| `https://api.bkgclasses.in` | Render backend | `Bkgis_classes_Backend` / `.` |

Repositories:
- https://github.com/ajaybkg777-crypto/Bkgis_classes_Frontend
- https://github.com/ajaybkg777-crypto/Bkgis_classes_Backend
- https://github.com/ajaybkg777-crypto/Bkgis_classes_Admin

Use branch `deployment/vercel-render` during hosting setup. Each repository contains its application directly at root. Leave the dashboard Root Directory empty (or `.`). The backend repository includes its own root `render.yaml`. The local combined-workspace `render.yaml` remains a monorepo alternative and must not replace the backend repository version.

Both Vercel projects proxy `/api/*` and `/media/*` to `https://api.bkgclasses.in` through their checked-in `vercel.json`. All other client routes serve the SPA entry. Keep Axios URLs relative (`/api/v1`); do not set VITE_API_URL or VITE_API_BASE_URL to localhost or the Render address. The browser keeps admin cookies on its own HTTPS origin. Never place database, Razorpay secret, file key or email credentials into any `VITE_*` variable.

## 1. Prepare the GitHub repositories

Push application source, package/lock files, `render.yaml`, both `vercel.json` files and backend font/license assets. Exclude `.env`, `.admin-credentials.txt`, `node_modules`, `dist`, `.vercel`, `.test-artifacts` and `uploads` in the backend repository (already ignored). Export a database backup and copy current uploads separately over an authenticated channel. Preserve the existing `FILE_ENCRYPTION_KEY`; replacing it makes previously encrypted documents and pending login tokens unreadable. Do not add these backups to GitHub.

## 2. Create the Render backend

Connect `Bkgis_classes_Backend` (branch `deployment/vercel-render`) with a Render **Blueprint** using `render.yaml`, or create a **Web Service** manually with:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Node version | 24.x |
| Root directory | Leave empty (repository root) |
| Build command | `npm ci --omit=dev` |
| Start command | `node utils/checkProduction.js && node server.js` |
| Health-check path | `/api/v1/ready` |
| Persistent disk mount | `/var/data` |

The Blueprint specifies the paid Starter plan and a 1 GB disk. Review Render's displayed cost before creating it. A persistent disk is required for CMS images and existing private documents; ephemeral storage loses them on redeploy. A sleeping free instance is unsuitable for the continuously running registration/payment reconciliation and email workers in this implementation. Keep one backend instance while using the attached disk.

Set these Render environment variables (never copy the development `.env` wholesale):

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `PORT` | Let Render supply it |
| `CLIENT_ORIGINS` | `https://bkgclasses.in,https://www.bkgclasses.in,https://admin.bkgclasses.in` |
| `PUBLIC_SITE_URL` | `https://bkgclasses.in` |
| `TRUST_PROXY_HOPS` | `1` for Render's trusted edge; re-evaluate if additional proxies are introduced |
| `UPLOADS_DIR` | `/var/data/uploads` |
| `MONGODB_URI` | Production Atlas connection secret |
| `JWT_SECRET` | Newly generated random secret, at least 32 bytes; Blueprint generates one |
| `FILE_ENCRYPTION_KEY` | Existing 64-character hexadecimal key if migrating encrypted data |
| `EMAIL_PROVIDER` | `brevo` |
| `EMAIL_LOGIN_MODE` | `setup` |
| `BREVO_SMTP_HOST` | `smtp-relay.brevo.com` |
| `BREVO_SMTP_PORT` | `587` |
| `BREVO_SMTP_USER`, `BREVO_SMTP_KEY` | Values from verified Brevo account; empty until configured |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | Verified sender / `BKG Classes` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Live key pair; leave both empty until ready |
| `RAZORPAY_WEBHOOK_SECRET` | Distinct secret matching the live webhook; empty if payments disabled |

The preflight rejects test Razorpay keys and live keys without a webhook secret. It permits registration-only deployment with missing payments/email but reports notices. Do not advertise those services as available until configured and verified. No test keys belong in the public production environment. Disable `paymentHold` only after the real exam information is approved and live verification is complete; keep it enabled during launch preparation. Existing local test payment records must not be reported as live revenue: use a separate production database or explicitly reviewed migration of genuine records.

In Atlas Network Access, allow Render's documented outbound IP addresses/ranges shown in the service's **Connect / Outbound** information. Do not use the laptop IP or a worldwide allowlist. This removes dependence on the laptop's changing mobile-network address. Verify `/api/v1/ready` returns JSON status `ready` and HTTP 200 on the actual `onrender.com` URL.

Add `api.bkgclasses.in` under Render **Custom Domains**. In GoDaddy add the exact CNAME target Render displays for host `api`. Wait for Render DNS verification and TLS. Verify `https://api.bkgclasses.in/api/v1/ready` before publishing Vercel proxy routes.

Migrate public files to `/var/data/uploads/public` and private files to `/var/data/uploads/private/talent`, preserving filenames. Do not expose private directories as static URLs. Back up the disk and Atlas database separately; keep the encryption key in a separate secret backup. Test restoration before depending on it.

## 3. Deploy the two Vercel projects

Import the frontend and admin repositories separately, selecting branch `deployment/vercel-render` for the initial deployment:

| Project | Framework | Root | Build | Output |
| --- | --- | --- | --- | --- |
| BKG website (`Bkgis_classes_Frontend`) | Vite | `.` | `npm run build` | `dist` |
| BKG admin (`Bkgis_classes_Admin`) | Vite | `.` | `npm run build` | `dist` |

Use Node 24.x and `npm ci`. For the admin Vercel project set `VITE_PUBLIC_SITE_URL=https://bkgclasses.in` before building. No secrets are required in Vercel. The checked-in configs handle API, uploaded media, deep links and no-cache HTML. Add production domains in Vercel and enter the exact DNS values Vercel gives you in GoDaddy. Keep the old public website deployment available for rollback. Switch the existing apex domain only after the new deployment and API are checked.

For a preview rehearsal, temporarily add the exact Vercel deployment origins to Render `CLIENT_ORIGINS`; remove rehearsal origins after launch. Never use wildcard origins with authenticated requests. Staging must use its own API config, database, secrets and email recipients if payment tests continue. Secure production cookies require HTTPS; cookies are not shared between the two Vercel applications.

## 4. Verify payments and email

Set Razorpay **live** auto-capture, enable approved methods, and register `https://api.bkgclasses.in/api/v1/talent/webhook` for captured/authorized/failed payments and relevant refund events. Configure the identical webhook secret on Render. Never treat a checkout popup as payment confirmation; the backend verifies signatures and captured payments. Test keys cannot accept real money. Keep test-mode experiments on a staging deployment.

In Brevo verify the sender and authenticate `bkgclasses.in` using the exact DNS records Brevo provides. Run `node utils/checkEmail.js` in Render's shell to verify connection/authentication without sending. Confirm a real email to an explicitly selected school-controlled address and verify the password-setup link opens the deployed website. Provider acceptance alone does not prove inbox delivery.

Create a real staff admin through `npm run create:admin` in Render's interactive shell (or use an approved account migration). The utility never overwrites an existing password. Do not use the shared local development account/password for production. Review admin roles and audit records.

## 5. Go-live verification and rollback

Verify public website, `/talent-search`, `/talent-search/login` and direct page reloads. Both Vercel `/api/v1/public/site` URLs must return JSON rather than index HTML. Verify uploaded `/media` images, secure admin sign-in/refresh/logout, CSRF rejection, student private access, registration idempotency, a school-approved live payment, signed webhook, receipt, filtered Excel, admit-card release and email setup. Confirm no private document/password appears in public responses or bundles.

The existing `scripts/smoke.cjs` is a local-development check; it is not a remote production deploy verifier. Use the Vercel/Render URLs for remote checks. Monitor Render errors, Atlas availability, Razorpay webhook retries and Brevo logs. If launch fails, restore the old Vercel deployment/domain routing; keep the current database and disk intact. Do not roll back by deleting registrations or payment events. Changes to environment variables require a Render redeploy and Vercel build-time variables require rebuilding.

Current completion limit: configuration and code are prepared locally. GitHub repository access, Render service, Vercel projects, DNS, production secrets and actual live verification are still needed. No hosted deployment or billing action has been performed.

Provider references: [Render Blueprint specification](https://render.com/docs/blueprint-spec), [Vercel external rewrites](https://vercel.com/docs/routing/rewrites).

## Registration fee

Talent Search settings store `feePaise` as integer paise, with a default of 100 (INR 1). Admin > Talent Search > Exam settings > Registration fee edits the fee for new registrations. Each registration stores its fee at submission; existing registrations/orders/payments/refunds and receipts retain that saved amount. The minimum fee is INR 1, maximum INR 100,000. Payment signatures, gateway amount checks, receipts and notification amounts use the registration snapshot, never a browser-provided fee.

## Organisation branding

The organisation brand is BKG CLASSES across public pages, the admin portal, transactional email, payment checkout, receipts and admit cards. The historical settings API field `schoolName` remains for compatibility and now holds the organisation brand. Student `profile.schoolName` continues to record the actual student school and is not rebranded.

## Eligible classes

Talent Search supports Classes 4 through 12. Public registration choices use the saved exam settings; backend profile/schema validation, admin eligible-class choices, filters and class-wise exports support all nine eligible classes. Existing student registrations and payment amounts are preserved.

### Scheduled Render health checks

`.github/workflows/render-health.yml` requests the public `/api/v1/health` endpoint every ten minutes, at minutes 7, 17, 27, 37, 47 and 57 UTC. It also runs when its file is pushed and supports Run workflow in GitHub Actions. No credentials or database writes are involved. Scheduled workflows run only from the repository default branch; keep this file on that branch and enable Actions.

This is best-effort monitoring, not an uptime guarantee: GitHub can delay scheduled jobs or disable inactive public-repository schedules, and Render still applies its free instance-hour limits. Use a paid Render service instance when guaranteed removal of idle spin-down is required.

### Contact and responsive release

All public contact numbers use 9203171375; WhatsApp uses https://wa.me/919203171375. Live CMS settings are updated separately from frontend defaults. Student/parent phone records are preserved. Public registration, review, login, test checkout cancellation, receipts and admit-card downloads were checked at 320, 390, 768, 1024, 1440 and 1920 pixels with synthetic data, plus the production CSP. Small phone date fields, review/Edit buttons and submission actions fit inside their containers.

See SECURITY_REVIEW.md for security changes and required credential rotation.

### Student credential release

New registrations receive a 12-character readable random ID (`BKG-` plus eight characters) and a cryptographically generated 10-character password. Old `BKG-TSE-` IDs remain valid. Database uniqueness and bounded retries protect short-ID collisions.

After successful payment, the confirmation/login email includes the generated password in a responsive, escaped credential card. Provider acceptance removes the email credential ciphertext; a separate encrypted checkout display copy expires after 30 minutes. The original password hash remains valid until changed. Subsequent admin email retries use a single-use reset link. `EMAIL_LOGIN_MODE` is obsolete and is no longer needed, including installations that previously used `setup`.

Password change requires the current password plus the authenticated private registration session and trusted origin. Successful changes atomically replace the bcrypt hash, remove old encrypted/setup credentials, invalidate older sessions/private tokens, cancel pending initial-credential mail and enqueue a password-change notice. The chosen new password is never stored as plaintext or included in that notice. Failed changes leave the existing password intact.


### Live payments with an unpublished examination schedule

The owner approved collecting the registration fee while exam dates, syllabus and paper pattern remain to be announced. These publication fields are optional and can be updated through Admin > Talent Search > Exam settings while payments stay active. Supplied dates must still be internally consistent.

Switching payments from hold to enabled validates Razorpay keys and encrypted storage, requires a webhook secret in live mode, and authenticates a read-only Razorpay Orders API call. The administrator can also use Check Razorpay connection; it does not create an order or charge money. Ordinary content saves do not re-run payment activation prerequisites, and pausing payments remains available. Role permissions, trusted origins, CSRF, optimistic version checks and audit logs remain enforced.

The public page shows To be announced for unpublished exam details. Confirmation still requires server-verified captured payment with the saved registration amount and valid signature. Existing registrations retain their saved fees; test records are not deleted or relabelled as real payments. Live dashboard webhook registration and a real captured payment must be checked separately by the owner.


### Eligible classes: 4 to 12

New Talent Search registrations and admin eligibility settings accept Classes 4 through 12. Public class badges, selection lists, defaults and copy use this range. Saved exam settings and CMS text are updated through the authenticated admin API. Historical Class 1, 2 and 3 registrations retain their actual class, authentication, payment and admit-card records. Admin can edit those records while retaining their historical class. Reports include historical classes when those records are present; an empty class-wise report lists only the nine currently eligible classes.


### Payment-first registration and confirmation

Submitting a form saves a private pending registration and navigates to checkout with a one-time startPayment intent. The payment modal opens once; cancellation leaves a compact payment/retry screen without displayed login credentials. Only server-verified captured payment enables the clean confirmation screen. The registration response never returns a password and no password is placed in router state or browser storage.

New records use credentialsAfterPayment. Password hashes and encrypted initial material are reserved at form submission, but login is disabled until a verified capture establishes confirmedAt. Capture queues one confirmation/login email. The notification worker and admin resend endpoint refuse initial login email before payment. Older issued accounts retain their existing passwords.

The original private checkout session may retrieve the initial password through the protected, origin-checked POST credentials endpoint after successful payment. A separate encrypted display copy expires 30 minutes after capture; background cleanup removes expired copies. Email provider acceptance still removes the email credential ciphertext. Password reset/change removes both encrypted copies and invalidates older sessions. Ordinary student JWT sessions cannot retrieve the original checkout password.

Confirmation provides Student login, receipt/admit-card downloads and a separate view=change-password link. Password edits remain authenticated and require the current password; no payment is inferred from a browser callback alone. Existing saved fees, verified payments and private links are preserved.


### Class 11/12 examination subject

New Class 11 and 12 registrations require an Exam subject selection: Biology, Mathematics or Commerce. The public form uses the same native select UI as Gender, retains the choice between Classes 11 and 12, clears it when switching to a lower class, shows it in review and preserves it in the two-hour session draft. Backend validation independently rejects missing/invalid senior-class subjects and clears stale subjects for junior classes.

The subject is saved in profile.subject. Admin registration and offline-exam tables expose it, provide exact subject filters and allow it to be corrected through the existing versioned/audited profile editor. Student exports append Exam Subject in column AE, preserving all existing financial/date columns. Receipts and offline printable/admit-card documents include the subject when present. Existing records are not assigned a guessed subject; missing historical senior subjects are marked Subject not provided in admin and can be entered after contacting the student. Existing payment and credential flows remain usable.
