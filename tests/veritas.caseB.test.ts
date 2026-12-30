import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateDocumentExpiry,
  formatUtcDateDisplay,
  parseDocumentTextDeterministically,
  parseStrictUtcDate,
} from '../src/lib/veritasEngine.ts';

describe('VERITAS Case B — Expiry Validation & UTC Timezone Safety', () => {
  it('flags exact Case B scenario as expired using expiry date (-389 days), not upload date', () => {
    const result = evaluateDocumentExpiry({
      uploadDate: '24 December 2026',
      expiryDate: '30 November 2025',
      referenceDate: '24 December 2026',
    });

    assert.equal(result.validityStatus, 'expired');
    assert.equal(result.uploadIso, '2026-12-24');
    assert.equal(result.expiryIso, '2025-11-30');
    assert.equal(result.referenceIso, '2026-12-24');
    assert.equal(result.daysDelta, -389);
    assert.match(result.summary, /expired 389 days ago/i);
    assert.match(result.summary, /upload date.*ignored/i);
  });

  it('produces identical expiry results regardless of when the document was uploaded', () => {
    const uploadDates = ['2024-01-15', '2025-11-30', '2026-12-24', '2029-05-01'];
    for (const uploadDate of uploadDates) {
      const result = evaluateDocumentExpiry({
        uploadDate,
        expiryDate: '2025-11-30',
        referenceDate: '2026-12-24',
      });
      assert.equal(result.validityStatus, 'expired');
      assert.equal(result.daysDelta, -389);
      assert.equal(result.expiryIso, '2025-11-30');
    }
  });

  it('parses all supported date formats into canonical UTC midnight timestamps', () => {
    const samples: Array<[string, string]> = [
      ['2025-11-30', '2025-11-30'],
      ['2025-11-30T23:59:59+05:30', '2025-11-30'],
      ['2025-11-30T00:00:00-08:00', '2025-11-30'],
      ['30 November 2025', '2025-11-30'],
      ['30 Nov 2025', '2025-11-30'],
      ['November 30, 2025', '2025-11-30'],
      ['30/11/2025', '2025-11-30'],
      ['30-11-2025', '2025-11-30'],
      ['24 Sept 2026', '2026-09-24'],
      ['2024-02-29', '2024-02-29'], // Valid leap day
    ];

    for (const [raw, expectedIso] of samples) {
      const parsed = parseStrictUtcDate(raw);
      assert.ok(parsed, `Failed to parse valid date "${raw}"`);
      assert.equal(parsed.iso, expectedIso, `Wrong ISO for "${raw}"`);
      assert.equal(
        new Date(parsed.utcMs).toISOString(),
        `${expectedIso}T00:00:00.000Z`,
        `Non-UTC midnight for "${raw}"`
      );
    }
  });

  it('rejects impossible calendar dates and garbage strings strictly', () => {
    const invalidInputs = [
      '',
      '   ',
      '2025-02-29', // Non-leap year
      '2025-02-30',
      '2026-04-31',
      '2026-13-01',
      '32/01/2026',
      'not-a-date',
      '1899-12-31',
    ];
    for (const raw of invalidInputs) {
      assert.equal(parseStrictUtcDate(raw), null, `Expected null for invalid date "${raw}"`);
    }
  });

  it('handles exact expiry boundary days (-1 expired, 0 valid today, +1 valid)', () => {
    const yesterday = evaluateDocumentExpiry({
      uploadDate: '2026-12-24',
      expiryDate: '2026-12-23',
      referenceDate: '2026-12-24',
    });
    assert.equal(yesterday.validityStatus, 'expired');
    assert.equal(yesterday.daysDelta, -1);
    assert.match(yesterday.summary, /1 day ago/i);

    const today = evaluateDocumentExpiry({
      uploadDate: '2026-12-24',
      expiryDate: '2026-12-24',
      referenceDate: '2026-12-24',
    });
    assert.equal(today.validityStatus, 'valid');
    assert.equal(today.daysDelta, 0);
    assert.match(today.summary, /expires today/i);

    const tomorrow = evaluateDocumentExpiry({
      uploadDate: '2026-12-24',
      expiryDate: '2026-12-25',
      referenceDate: '2026-12-24',
    });
    assert.equal(tomorrow.validityStatus, 'valid');
    assert.equal(tomorrow.daysDelta, 1);
    assert.match(tomorrow.summary, /1 more day/i);
  });

  it('flags missing or unparseable expiry dates instead of assuming valid', () => {
    const missing = evaluateDocumentExpiry({
      uploadDate: '2026-12-24',
      expiryDate: '',
      referenceDate: '2026-12-24',
      requiresExpiry: true,
    });
    assert.equal(missing.validityStatus, 'missing_expiry');

    const unparseable = evaluateDocumentExpiry({
      uploadDate: '2026-12-24',
      expiryDate: '31/02/2026',
      referenceDate: '2026-12-24',
      requiresExpiry: true,
    });
    assert.equal(unparseable.validityStatus, 'missing_expiry');
    assert.match(unparseable.summary, /could not be parsed/i);

    const optional = evaluateDocumentExpiry({
      uploadDate: '2026-12-24',
      expiryDate: '',
      referenceDate: '2026-12-24',
      requiresExpiry: false,
    });
    assert.equal(optional.validityStatus, 'not_applicable');
  });

  it('formats UTC date strings consistently without local day shift', () => {
    assert.equal(formatUtcDateDisplay('2025-11-30'), '30 Nov 2025');
    assert.equal(formatUtcDateDisplay('2026-12-24'), '24 Dec 2026');
    assert.equal(formatUtcDateDisplay(''), 'Not specified');
  });

  it('extracts expiry date separately from upload/executed dates across label styles', () => {
    const samples = [
      { label: 'Expiry Date: 30 November 2025', expected: '2025-11-30' },
      { label: 'Valid Through: 15/08/2025', expected: '2025-08-15' },
      { label: 'Valid Thru: 2025-10-01', expected: '2025-10-01' },
      { label: 'Term End: March 31, 2027', expected: '2027-03-31' },
      { label: 'Renewal Due: 2026-06-30', expected: '2026-06-30' },
    ];

    for (const { label, expected } of samples) {
      const text = `Operating License\nUpload Date: 24 December 2026\n${label}`;
      const parsed = parseDocumentTextDeterministically(text, 'license.txt');
      assert.equal(parsed.expiryDate, expected, `Failed for label "${label}"`);
      assert.equal(parsed.issueDate, '2026-12-24');
    }
  });
});
