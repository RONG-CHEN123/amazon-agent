'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateListing } = require('./validate-listing.cjs');

function fixture() {
  const part = text => ({ text, factIds: ['F001'], claims: [] });
  return {
    schemaVersion: 1, marketplace: 'US',
    facts: [{ id: 'F001', attribute: 'material', value: 'cotton', status: 'verified', source: 'Synthetic fixture: product sheet row 1' }],
    draft: { title: part('Cotton Bag'), bullets: Array.from({ length: 5 }, () => part('Made from cotton.')) },
    limits: {
      title: { maxCharacters: 100, maxUtf8Bytes: 400, source: 'Synthetic test limit; not an Amazon rule' },
      bullet: { maxCharacters: 100, maxUtf8Bytes: 400, source: 'Synthetic test limit; not an Amazon rule' },
    },
  };
}

test('counts Unicode code points and UTF-8 bytes independently and never approves Amazon compliance', () => {
  const input = fixture();
  input.draft.title.text = '袋😀';
  const result = validateListing(input);
  assert.equal(result.measurements.title.characters, 2);
  assert.equal(result.measurements.title.utf8Bytes, 7);
  assert.equal(result.readyForHumanReview, true);
  assert.equal(result.amazonComplianceApproved, false);
  input.limits.title.maxUtf8Bytes = 6;
  assert.equal(validateListing(input).readyForHumanReview, false);
});

test('missing rules, four bullets, unknown fact and missing source prevent readiness', () => {
  const input = fixture();
  input.limits.title = { maxCharacters: null, maxUtf8Bytes: null, source: null };
  input.draft.bullets.pop();
  input.draft.bullets[0].factIds = ['unknown'];
  input.facts[0].source = null;
  const result = validateListing(input);
  for (const code of ['LIMITS_UNKNOWN', 'FIVE_BULLETS_REQUIRED', 'UNKNOWN_FACT', 'FACT_SOURCE_REQUIRED']) {
    assert.ok(result.issues.some(issue => issue.code === code), code);
  }
  assert.equal(result.measurements.title.limits.maxCharacters.status, 'not_provided');
  assert.equal(result.readyForHumanReview, false);
});

test('unverified and duplicate facts cannot support a draft', () => {
  const input = fixture();
  input.facts[0].status = 'unverified';
  assert.ok(validateListing(input).issues.some(issue => issue.code === 'UNVERIFIED_FACT'));
  input.facts.push({ ...input.facts[0], status: 'verified' });
  assert.ok(validateListing(input).issues.some(issue => issue.code === 'DUPLICATE_FACT_ID'));
});

test('known high-risk phrase needs explicit claim and same-category evidence', () => {
  const input = fixture();
  input.draft.title.text = 'BPA-free Cotton Bag';
  assert.ok(validateListing(input).issues.some(issue => issue.code === 'HIGH_RISK_CLAIM_UNLINKED'));
  input.draft.title.claims = [{ text: 'BPA-free', category: 'safety', factIds: ['F001'] }];
  assert.ok(validateListing(input).issues.some(issue => issue.code === 'CLAIM_EVIDENCE_REQUIRED'));
  input.facts.push({ id: 'F002', attribute: 'safety_claim', value: 'BPA-free', status: 'verified', source: 'Synthetic fixture: applicable test evidence' });
  input.draft.title.factIds.push('F002');
  input.draft.title.claims[0].factIds = ['F002'];
  assert.equal(validateListing(input).readyForHumanReview, true);
  assert.equal(validateListing(input).amazonComplianceApproved, false);
});

test('unfilled sample, invalid input and invalid numerical limit are not ready', () => {
  assert.equal(validateListing(null).readyForHumanReview, false);
  const input = fixture();
  input.sampleOnly = true;
  input.limits.title.maxCharacters = '100';
  const result = validateListing(input);
  assert.ok(result.issues.some(issue => issue.code === 'SAMPLE_ONLY'));
  assert.ok(result.issues.some(issue => issue.code === 'INVALID_LIMIT'));
  assert.equal(result.readyForHumanReview, false);
});
