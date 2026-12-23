# School master operations

School grouping uses `schoolId`, and the exact original entry is retained in `originalSchoolName`. Existing student profiles, fingerprints, credentials and payment fields are preserved. State/district spellings are normalized for school lookup; a student's residential city is only a conservative hint, never proof of school branch.

## Existing-data migration

Run `node utils/migrateSchools.js --apply` from backend with the existing `MONGODB_URI` and a private `SCHOOL_BACKUP_DIR`. A replica set is required. The command first streams every collection into compressed BSON files with indexes and a SHA-256 manifest, then reads each file back to verify it. Backups contain private student information and must stay outside public uploads and Git.

The migration links exact, reviewed aliases in `config/verifiedSchools.js` to verified masters. Each registry entry records its branch and verification source. It keeps the two Aaditya schools separate and leaves generic KV, SJS and ambiguous entries pending. It performs all registration linking in one transaction and verifies full registration, student and payment digests before committing. Only `schoolId` and `originalSchoolName` may differ in registrations. Repeated runs link only remaining records. A JSON report is written into the backup directory. This bounded migration is intended for the current existing dataset; for datasets too large for a MongoDB transaction, plan an offline batched rollout.

`services/schoolBackup.js` provides backup verification and a restoration helper restricted to fresh isolated `bkg_talent_test_*` databases. Restoration is tested before rollout. For disaster recovery, restore the verified collection BSON files and indexes into a separate database first, validate totals, then switch application configuration through the normal operations process.

## Admin workflow

Admins and super admins can open School Management, filter records requiring review, find possible duplicates, select 2–20 schools, preview counts and sample registrations, choose the canonical school, and explicitly confirm that the branch is the same. A merge is transactional and supports up to 10,000 affected registrations. It changes school references only. Rename and alias edits also require CSRF protection, authorization and the current master revision.

Changes produce audit logs and merge/edit history. Undo restores assignments only while all affected masters still match the recorded revisions. Later registrations or edits block undo to protect subsequent work. Revisions remain monotonic; stale merge previews never become valid again after undo. History returns metadata without large assignment lists. Graphs refresh on focus and every 30 seconds and use canonical school IDs; Excel grouping also uses IDs so identically named separate branches remain separate.

Fuzzy suggestions never approve an alias. Reviewed exact aliases may resolve automatically within their verified district when one master is unambiguous. Generic KV names require explicit branch selection. Searchable registration suggestions show branch labels, support keyboard navigation and Other School, and preserve selected school IDs in the tab draft.

## Validation

- Backend: `npm test`
- Database: set `TEST_MONGODB_URI` to an isolated replica set and run `npm run test:integration`
- Frontend and admin: `npm run build` and `npm test`

The database tests cover backup restoration, migration idempotence, full student/payment preservation, branch separation, merge previews, stale revisions, undo, aliases and admin role restrictions. Production checks must be read-only and must never create test student registrations or payment attempts.
