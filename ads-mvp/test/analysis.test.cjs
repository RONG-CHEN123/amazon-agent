'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {analyze} = require('../src/analysis.cjs');
const {parseCsv} = require('../src/csv.cjs');
const {spawnSync} = require('node:child_process');
const demo = fs.readFileSync(path.join(__dirname, '../examples/demo.csv'), 'utf8');
const head = 'Campaign Name,Currency,Spend,7 Day Total Sales\n';

test('demo reports totals, weighted ratios and campaign-level zero sales', () => {
  const r = analyze(demo);
  assert.deepEqual(r.summary, {spend: '60.00', sales: '300.00', acosPercent: '20.00', roas: '5.00'});
  assert.equal(r.targetAcosPercent, null);
  assert.equal(r.rowCount, 3);
  assert.equal(r.campaigns[1].acosPercent, null);
  assert.equal(r.campaigns[1].roas, '0.00');
  assert.match(r.campaigns[1].diagnosis, /零归因销售/);
});

test('BOM, Chinese aliases, quotes, commas, embedded newlines and precision', () => {
  const r = analyze('\uFEFF日期,广告活动名称,货币,花费,14天总销售额\r\n11/01/2026,"活动, ""A""\nB",USD,"$1,000.01",2.00\r\n11/02/2026,"活动, ""A""\nB",USD,0.19,3.00');
  assert.equal(r.campaigns[0].campaign, '活动, "A"\nB');
  assert.equal(r.summary.spend, '1000.20');
  assert.equal(r.attributionDays, 14);
  assert.deepEqual(r.reportedDates, ['11/01/2026', '11/02/2026']);
});
test('common sales field requires one explicit attribution window', () => {
  const r = analyze('Campaign,Spend,Sales,Attribution Window\nx,1,3,7 days');
  assert.equal(r.attributionDays, 7);
  assert.equal(r.summary.acosPercent, '33.33');
});
test('duplicate names with different campaign IDs remain separate', () => {
  assert.equal(analyze('Campaign,Campaign ID,Spend,Sales7d\nx,01,1,3\nx,02,3,1').campaigns.length, 2);
});
test('zero denominator does not produce Infinity', () => {
  assert.deepEqual(analyze(head + 'A,USD,0,0').summary, {spend:'0.00', sales:'0.00', acosPercent:null, roas:null});
  assert.deepEqual(analyze(head + 'A,USD,0,10').summary, {spend:'0.00', sales:'10.00', acosPercent:'0.00', roas:null});
});
test('policy compares exact ratios before rounding', () => {
  assert.match(analyze(head + 'A,USD,25.01,100', {targetAcosPercent:25}).campaigns[0].diagnosis, /高于目标/);
  assert.match(analyze(head + 'A,USD,25,100', {targetAcosPercent:25}).campaigns[0].diagnosis, /达到目标/);
  assert.throws(() => analyze(demo, {}));
});
for (const [name, csv] of Object.entries({
  badQuote: head + '"A,USD,1,2',
  strayQuote: head + 'A"b,USD,1,2',
  suffixAfterQuote: head + '"A"b,USD,1,2',
  mixedCurrency: head + 'A,USD,1,2\nB,CAD,2,3',
  euro: head + 'A,USD,€1,2',
  missingAmount: head + 'A,USD,,2',
  badAmount: head + 'A,USD,abc,2',
  fraction: head + 'A,USD,0.011,2',
  negative: head + 'A,USD,-1,2',
  total: head + 'Grand Total,USD,1,2',
  duplicate: head + 'A,USD,1,2\nA,USD,1,2',
  ragged: head + 'A,USD,1,2,3',
  mixedWindow: 'Campaign,Spend,Sales,归因窗口\nA,1,2,7\nB,1,3,14',
  unknownWindow: 'Campaign,Spend,Sales\nA,1,2',
  twoWindows: 'Campaign,Spend,Sales7d,Sales14d\nA,1,2,3',
  empty: head,
  missingField: 'Campaign,Spend\nA,1',
  unsupportedCountry: 'Campaign,国家/地区,Spend,Sales7d\nA,加拿大,1,2',
  countryWithSlash: 'Campaign,Country/Region,Spend,Sales7d\nA,Canada,1,2',
  foreignSpendHeader: 'Campaign,Spend (USD),Spend (CAD),7 Day Total Sales\nA,4,9,12',
  foreignSalesHeader: 'Campaign,Spend,7 Day Total Sales,7 Day Total Sales (EUR)\nA,4,9,12',
  totalCount: head + 'Total (42),USD,1,3',
  mixedGrain: 'Campaign,Date,Start Date,End Date,Spend,Sales7d\nA,2026-11-01,,,1,2',
  overlappingDates: 'Campaign,Start Date,End Date,Spend,Sales7d\nA,11/1/2026,11/5/2026,1,2\nA,11/5/2026,11/7/2026,1,2',
  invalidDay: 'Campaign,Date,Spend,Sales7d\nA,2026-02-31,1,2',
  invertedRange: 'Campaign,Start Date,End Date,Spend,Sales7d\nA,2026-11-02,2026-11-01,1,2'
})) test('rejects ' + name, () => assert.throws(() => analyze(csv)));

test('quoted empty and trailing field keep record width', () => {
  assert.deepEqual(parseCsv('a,b,\n"x","",""'), [['a','b',''],['x','','']]);
});
test('CLI demo works and absent input returns a useful error', () => {
  const cwd = path.join(__dirname, '..');
  const invoke = args => spawnSync(process.execPath, ['src/cli.cjs', ...args], {cwd, encoding:'utf8'});
  assert.equal(JSON.parse(invoke(['examples/demo.csv', '--config', 'config/demo-policy.json']).stdout).targetAcosPercent, '25.00');
  const bad = invoke([]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /用法/);
});
