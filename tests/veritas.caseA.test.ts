import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareLocations,
  normalizeJurisdiction,
  parseDocumentTextDeterministically,
} from '../src/lib/veritasEngine.ts';

describe('VERITAS Case A — Location Mismatch & Neutrality', () => {
  it('flags Karnataka vs Maharashtra mismatch neutrally without declaring a winner', () => {
    const result = compareLocations({
      profileLocation: 'Karnataka',
      documentLocation: 'Maharashtra',
      profileSource: 'Business Profile · Master Entity Registry',
      documentSource: 'Commercial Lease Agreement (lease_mumbai_2025.pdf)',
    });

    assert.equal(result.hasMismatch, true);
    assert.equal(result.canonicalProfileLocation, 'Karnataka');
    assert.equal(result.canonicalDocumentLocation, 'Maharashtra');
    assert.match(result.neutralFinding, /Business Profile · Master Entity Registry/);
    assert.match(result.neutralFinding, /Commercial Lease Agreement \(lease_mumbai_2025\.pdf\)/);
    assert.match(result.neutralFinding, /does not decide which location is correct/i);
    assert.doesNotMatch(
      result.neutralFinding,
      /karnataka is correct|maharashtra is correct|authoritative record is/i
    );
  });

  it('normalizes city aliases consistently without creating false mismatches', () => {
    const cases: Array<[string, string, string]> = [
      ['Karnataka', 'No. 18, Indiranagar, Bengaluru 560038', 'Karnataka'],
      ['Karnataka', 'Koramangala, Bangalore', 'Karnataka'],
      ['Karnataka', 'Mysuru Industrial Area', 'Karnataka'],
      ['Maharashtra', 'Lower Parel, Mumbai 400013', 'Maharashtra'],
      ['Maharashtra', 'Hinjewadi Phase 2, Pune', 'Maharashtra'],
      ['Tamil Nadu', 'Guindy Estate, Chennai', 'Tamil Nadu'],
      ['Telangana', 'HITEC City, Hyderabad', 'Telangana'],
      ['Delhi', 'Connaught Place, New Delhi', 'Delhi'],
      ['Haryana', 'Cyber City, Gurugram', 'Haryana'],
      ['West Bengal', 'Salt Lake, Kolkata', 'West Bengal'],
    ];

    for (const [profile, docAddress, expectedCanonical] of cases) {
      assert.equal(normalizeJurisdiction(docAddress), expectedCanonical);
      const cmp = compareLocations({
        profileLocation: profile,
        documentLocation: docAddress,
      });
      assert.equal(
        cmp.hasMismatch,
        false,
        `Expected ${profile} to match "${docAddress}"`
      );
    }
  });

  it('detects mismatch when only city names appear in uploaded documents', () => {
    const mumbaiVsBlr = compareLocations({
      profileLocation: 'Bengaluru',
      documentLocation: 'Unit 402, Andheri East, Mumbai 400069',
    });
    assert.equal(mumbaiVsBlr.hasMismatch, true);
    assert.equal(mumbaiVsBlr.canonicalProfileLocation, 'Karnataka');
    assert.equal(mumbaiVsBlr.canonicalDocumentLocation, 'Maharashtra');
  });

  it('is symmetric: flipping profile and document preserves mismatch and neutrality', () => {
    const forward = compareLocations({
      profileLocation: 'Karnataka',
      documentLocation: 'Maharashtra',
    });
    const reverse = compareLocations({
      profileLocation: 'Maharashtra',
      documentLocation: 'Karnataka',
    });
    assert.equal(forward.hasMismatch, true);
    assert.equal(reverse.hasMismatch, true);
    assert.match(reverse.neutralFinding, /does not decide which location is correct/i);
  });

  it('avoids false mismatch conclusions when jurisdiction metadata is missing', () => {
    const missingDoc = compareLocations({
      profileLocation: 'Karnataka',
      documentLocation: '   ',
    });
    assert.equal(missingDoc.hasMismatch, false);
    assert.match(missingDoc.neutralFinding, /insufficient jurisdiction metadata/i);

    const missingProfile = compareLocations({
      profileLocation: '',
      documentLocation: 'Maharashtra',
    });
    assert.equal(missingProfile.hasMismatch, false);
    assert.match(missingProfile.neutralFinding, /human verification required/i);
  });

  it('preserves unrecognized jurisdictions cleanly and compares case-insensitively', () => {
    assert.equal(normalizeJurisdiction('Singapore'), 'Singapore');
    assert.equal(
      compareLocations({ profileLocation: 'singapore', documentLocation: 'Singapore' }).hasMismatch,
      false
    );
    assert.equal(
      compareLocations({ profileLocation: 'Singapore', documentLocation: 'Karnataka' }).hasMismatch,
      true
    );
  });

  it('extracts Maharashtra location and verbatim excerpt from lease agreement text', () => {
    const leaseText = [
      'COMMERCIAL LEASE AGREEMENT',
      'Entity: Horizon Meridian Logistics Pvt Ltd',
      'Clause 2.1 Premises: Unit 402, Trade Centre, Lower Parel, Mumbai, Maharashtra 400013.',
      'Executed Date: 24 December 2026',
      'Valid Until: 30 June 2028',
    ].join('\n');

    const extracted = parseDocumentTextDeterministically(leaseText, 'lease_mumbai_2026.txt');
    assert.equal(extracted.documentType, 'Commercial Lease Agreement');
    assert.equal(extracted.entityName, 'Horizon Meridian Logistics Pvt Ltd');
    assert.equal(extracted.detectedLocation, 'Maharashtra');
    assert.match(extracted.locationExcerpt, /Lower Parel, Mumbai, Maharashtra 400013/);
    assert.equal(extracted.expiryDate, '2028-06-30');
    assert.equal(extracted.extractionMethod, 'deterministic_parser');
  });
});
