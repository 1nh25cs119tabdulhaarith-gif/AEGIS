import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

async function isServerReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

describe('VERITAS Backend API Integration & Firestore Rules Regression', () => {
  it('verifies /api/health, /api/veritas/analyze, /api/veritas/parse-text, and input validation', async (t) => {
    const up = await isServerReachable();
    if (!up) {
      t.skip(`Express server not reachable at ${BASE_URL}; start server before running live API tests.`);
      return;
    }

    const healthRes = await fetch(`${BASE_URL}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; service: string };
    assert.equal(health.ok, true);
    assert.equal(health.service, 'aegis-onevoice');

    // Case A + Case B combined analysis
    const analyzeRes = await fetch(`${BASE_URL}/api/veritas/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileLocation: 'Karnataka',
        documentLocation: 'Maharashtra',
        profileSource: 'Business Profile',
        documentSource: 'Commercial Lease Agreement',
        uploadDate: '24 December 2026',
        expiryDate: '30 November 2025',
        referenceDate: '24 December 2026',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const analyze = (await analyzeRes.json()) as {
      location: { hasMismatch: boolean; neutralFinding: string };
      expiry: { validityStatus: string; daysDelta: number; expiryIso: string };
    };
    assert.equal(analyze.location.hasMismatch, true);
    assert.match(analyze.location.neutralFinding, /does not decide which location is correct/i);
    assert.equal(analyze.expiry.validityStatus, 'expired');
    assert.equal(analyze.expiry.expiryIso, '2025-11-30');
    assert.equal(analyze.expiry.daysDelta, -389);

    // Parse plain text endpoint
    const parseRes = await fetch(`${BASE_URL}/api/veritas/parse-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'lease_mh.txt',
        text: 'Entity: Acme Corp\nPremises: Mumbai, Maharashtra\nUpload Date: 24 December 2026\nExpiry Date: 30 November 2025',
      }),
    });
    assert.equal(parseRes.status, 200);
    const parsed = (await parseRes.json()) as {
      detectedLocation: string;
      expiryDate: string;
      issueDate: string;
    };
    assert.equal(parsed.detectedLocation, 'Maharashtra');
    assert.equal(parsed.expiryDate, '2025-11-30');
    assert.equal(parsed.issueDate, '2026-12-24');

    // Validation error checks
    const badParseRes = await fetch(`${BASE_URL}/api/veritas/parse-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '   ' }),
    });
    assert.equal(badParseRes.status, 400);

    const badExtractRes = await fetch(`${BASE_URL}/api/veritas/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(badExtractRes.status, 400);

    const badResearchRes = await fetch(`${BASE_URL}/api/regulus/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'hi' }),
    });
    assert.equal(badResearchRes.status, 400);
  });

  it('keeps critical security invariants locked in firestore.rules', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');

    // Global default deny
    assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);

    // Verified email enforcement
    assert.match(rules, /request\.auth\.token\.email_verified == true/);

    // Immutable audit trail (no update/delete)
    assert.match(rules, /match \/audit_logs\/\{logId\}[\s\S]*?allow update, delete: if false;/);

    // Evidence + approval + Under Review gate before marking Resolved
    assert.match(rules, /existing\(\)\.status == 'Under Review'/);
    assert.match(rules, /incoming\(\)\.status == 'Resolved'/);
    assert.match(rules, /incoming\(\)\.isApproved == true/);
    assert.match(rules, /incoming\(\)\.supportingDocsCount >= 1/);
    assert.match(rules, /incoming\(\)\.resolutionCount >= 1/);

    // Server timestamp enforcement
    assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
    assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);

    // Atomic batch create fix (existsAfter / getAfter)
    assert.match(rules, /existsAfter\(/);
    assert.match(rules, /getAfter\(/);

    // collectionGroup reads for global Evidence Vault & Audit & Access hydration
    assert.match(rules, /match \/\{path=\*\*\}\/documents\/\{docId\}/);
    assert.match(rules, /match \/\{path=\*\*\}\/audit_logs\/\{logId\}/);

    // Upgraded workflow states & collections
    assert.match(rules, /Needs More Evidence/);
    assert.match(rules, /superseded/);
    assert.match(rules, /match \/organisations\/\{orgId\}/);
    assert.match(rules, /match \/regulus_audit_logs\/\{logId\}[\s\S]*?allow update, delete: if false;/);
    assert.match(rules, /match \/research_records\/\{recordId\}[\s\S]*?allow update, delete: if false;/);

    // Admin short-circuits before resource.data.ownerId on list rules
    assert.match(rules, /allow list: if isSignedIn\(\) && \(isAdmin\(\) \|\| existing\(\)\.ownerId == request\.auth\.uid\);/);

    // App.tsx isolates veritas_cases from secondary queries
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.match(appSource, /Promise\.allSettled\(/);
    assert.match(appSource, /handleCaseCreated/);

    // VeritasModule.tsx separates DB error state from empty state and disables search autofill
    const modSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/VeritasModule.tsx'),
      'utf8'
    );
    assert.match(modSource, /Unable to load verification cases from Firestore/);
    assert.match(modSource, /autoComplete="off"/);
  });
});
