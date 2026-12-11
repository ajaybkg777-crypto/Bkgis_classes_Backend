# Hostinger backend migration

The Express backend runs on Node.js 24. Keep frontend and admin on Vercel.
Confirm Node.js Web App availability in hPanel before deployment; a PHP/static upload is insufficient.

## Managed Node.js Web App

- Import Bkgis_classes_Backend, branch deployment/vercel-render, root directory `/`.
- Select Express, Node.js 24, install `npm ci`, entry `server.js`, start `npm start`.
- No compiled output directory is required. Keep the platform-provided PORT; HOST=0.0.0.0.
- Set NODE_ENV=production and exact HTTPS CLIENT_ORIGINS for the public website and canonical admin.
- Copy existing secrets privately into hosting environment variables. Preserve MONGODB_URI, JWT_SECRET and especially FILE_ENCRYPTION_KEY. Never commit an actual environment file.
- Configure TRUST_PROXY_HOPS to the verified proxy count; do not use an unrestricted trust-proxy setting.
- Set UPLOADS_DIR to verified persistent PRIVATE storage outside public_html and the release directory. Copy existing uploaded files before switching. Verify persistence across a redeploy.
- Keep PUBLIC_SITE_URL=https://bkgclasses.in and the current Razorpay/Brevo settings.
- Run `node utils/checkProduction.js`, `node utils/checkTalentStorage.js`, and check `/api/v1/ready` returns ready.

The app retains its in-process notification and payment reconciliation timers. Managed hosting restarts can interrupt timers. Configure a hosting scheduler to run `node utils/runTalentJobs.js` every minute with the same environment and working directory; prevent overlapping scheduler invocations. This performs one pass and exits. Do not add a public cron endpoint. Confirm scheduler availability on the chosen plan before migration. A VPS can run the existing long-lived server under a process manager instead.

## Cutover after the Hostinger URL is known

1. Add Hostinger outbound addresses to MongoDB Atlas and Brevo allowed IPs. Keep TLS verification enabled.
2. Verify HTTPS, readiness, admin login, CORS, private student access and storage on the new backend.
3. Update BOTH Vercel projects' API environment variables if configured, API/media rewrites and CSP connect-src to the actual new HTTPS origin. Deploy frontend and admin together. Same-origin proxies may still require a verified proxy-hop configuration for secure cookies and rate limits.
4. Change Razorpay webhook destination to `https://NEW-BACKEND/api/v1/talent/webhook`; preserve the matching signing secret. Verify actual delivery and captured-payment reconciliation.
5. Verify Brevo sender/authentication and a controlled email delivery. Verify registration, payment confirmation, login, password change and admit-card access before retiring Render.
6. Stop Render workers only after cutover verification. Keep rollback configuration and backups; do not run migrations that renumber existing students.

No live URLs or hosting settings are changed by this preparation. The final backend origin and hosting type are required to complete routing and deployment.

References: https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/ and https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/
