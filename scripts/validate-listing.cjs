'use strict';

const fs = require('node:fs');

const CLAIM_ATTRIBUTES = {
  safety: ['safety_claim', 'safety_certification'],
  certification: ['certification', 'safety_certification'],
  bestseller: ['bestseller_claim', 'sales_rank'],
};
// This intentionally limited vocabulary is a reminder, not a semantic classifier.
const CLAIM_PATTERNS = [
  { category: 'safety', pattern: /\bbpa[\s-]*free\b/gi },
  { category: 'safety', pattern: /\bnon[\s-]*toxic\b/gi },
  { category: 'safety', pattern: /\bfood[\s-]*safe\b/gi },
  { category: 'certification', pattern: /\bfda[\s-]*(?:approved|certified)\b/gi },
  { category: 'bestseller', pattern: /\bbest[\s-]*seller\b/gi },
  { category: 'bestseller', pattern: /\bnumber[\s-]*one\b/gi },
];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const normalize = text => text.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase();

function validateListing(input) {
  const issues = [];
  const measurements = { title: null, bullets: [], searchTerms: null };
  const add = (code, path, message) => issues.push({ code, path, message });
  const output = () => ({
    schemaVersion: 1,
    validator: 'listing-mechanical-v1',
    scope: 'mechanical_checks_only',
    characterCounting: 'unicode_code_points',
    readyForHumanReview: issues.length === 0,
    amazonComplianceApproved: false,
    measurements,
    issues,
    limitations: [
      '仅检查结构、字数、UTF-8字节数和显式事实关联，不是亚马逊合规审核或发布许可。',
      'verified是输入声明；本工具不访问来源，也不证明来源真实性、声明含义或证据适用于该产品。',
      '高风险词表有限；未命中词表或未逐项标注的其他风险仍须人工审阅。',
      '只检查输入提供的限额；未提供的量纲标为not_provided，不判通过。',
    ],
  });

  if (!isObject(input)) {
    add('INVALID_INPUT', '$', '输入必须为JSON对象。');
    return output();
  }
  if (input.schemaVersion !== 1) add('INVALID_SCHEMA_VERSION', 'schemaVersion', 'schemaVersion必须为1。');
  if (input.marketplace !== 'US') add('INVALID_MARKETPLACE', 'marketplace', '本模板marketplace必须为US。');
  if (input.sampleOnly === true) add('SAMPLE_ONLY', 'sampleOnly', '当前内容标记为样例；补齐实际资料后再提交人工审阅。');

  const facts = new Map();
  const ambiguousFactIds = new Set();
  if (!Array.isArray(input.facts)) {
    add('FACTS_REQUIRED', 'facts', 'facts必须为事实数组。');
  } else {
    input.facts.forEach((fact, index) => {
      const location = `facts[${index}]`;
      if (!isObject(fact) || !hasText(fact.id)) {
        add('INVALID_FACT', location, '每项事实必须为对象且含非空id。');
        return;
      }
      if (facts.has(fact.id)) {
        ambiguousFactIds.add(fact.id);
        add('DUPLICATE_FACT_ID', `${location}.id`, `事实id重复：${fact.id}。`);
      } else {
        facts.set(fact.id, fact);
      }
    });
  }

  function checkFactIds(ids, location) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.some(id => !hasText(id))) {
      add('FACT_LINKS_REQUIRED', location, '非空文案或声明须通过factIds关联至少一项明确事实。');
      return [];
    }
    const valid = [];
    for (const id of new Set(ids)) {
      const fact = facts.get(id);
      if (!fact) {
        add('UNKNOWN_FACT', location, `引用的事实不存在：${id}。`);
        continue;
      }
      if (ambiguousFactIds.has(id)) continue;
      let usable = true;
      if (fact.status !== 'verified') {
        add('UNVERIFIED_FACT', location, `事实${id}未标记为verified。`);
        usable = false;
      }
      if (!hasText(fact.source)) {
        add('FACT_SOURCE_REQUIRED', location, `事实${id}缺少非空字符串source（可定位的文件位置或URL）。`);
        usable = false;
      }
      if (!hasText(fact.attribute) || fact.value === null || fact.value === undefined ||
          (typeof fact.value === 'string' && !fact.value.trim()) ||
          (Array.isArray(fact.value) && fact.value.length === 0) ||
          (isObject(fact.value) && Object.keys(fact.value).length === 0)) {
        add('FACT_VALUE_REQUIRED', location, `事实${id}缺少attribute或实际value。`);
        usable = false;
      }
      if (usable) valid.push(fact);
    }
    return valid;
  }

  function checkLimits(text, key, location) {
    const result = {
      characters: Array.from(text).length,
      utf8Bytes: Buffer.byteLength(text, 'utf8'),
      limits: {},
    };
    const limit = isObject(input.limits) ? input.limits[key] : undefined;
    if (!isObject(limit)) {
      add('LIMITS_UNKNOWN', `limits.${key}`, '未提供该字段的限额；长度仍计算，但不判限额通过。');
    }
    let known = 0;
    for (const [field, quantity] of [['maxCharacters', result.characters], ['maxUtf8Bytes', result.utf8Bytes]]) {
      const value = limit?.[field];
      if (value === undefined || value === null) {
        result.limits[field] = { status: 'not_provided' };
      } else if (!Number.isSafeInteger(value) || value < 1) {
        result.limits[field] = { status: 'invalid', maximum: value };
        add('INVALID_LIMIT', `limits.${key}.${field}`, '限额必须为正安全整数，未知请用null。');
      } else {
        known += 1;
        const withinLimit = quantity <= value;
        result.limits[field] = { status: withinLimit ? 'within_limit' : 'exceeded', maximum: value };
        if (!withinLimit) add('LIMIT_EXCEEDED', location, `${field}限额${value}，实际${quantity}。`);
      }
    }
    if (isObject(limit)) {
      if (known === 0) add('LIMITS_UNKNOWN', `limits.${key}`, '未提供任何有效限额；不能判该字段限额通过。');
      if (known > 0 && !hasText(limit.source)) {
        add('LIMIT_SOURCE_REQUIRED', `limits.${key}.source`, '限额须附用户提供的规则来源或可定位资料，不使用内置默认限额。');
      }
    }
    return result;
  }

  function checkPart(part, key, location) {
    if (!isObject(part) || typeof part.text !== 'string') {
      add('TEXT_REQUIRED', `${location}.text`, '文案必须为非空字符串。');
      return null;
    }
    if (!part.text.trim()) add('TEXT_REQUIRED', `${location}.text`, '文案必须为非空字符串。');
    const measurement = checkLimits(part.text, key, `${location}.text`);
    checkFactIds(part.factIds, `${location}.factIds`);
    const claims = part.claims === undefined ? [] : part.claims;
    if (!Array.isArray(claims)) {
      add('INVALID_CLAIMS', `${location}.claims`, 'claims须为数组；无高风险声明时可以为空。');
      return measurement;
    }
    const validClaims = [];
    claims.forEach((claim, index) => {
      const claimPath = `${location}.claims[${index}]`;
      if (!isObject(claim) || !hasText(claim.text) || !Object.hasOwn(CLAIM_ATTRIBUTES, claim.category)) {
        add('INVALID_CLAIM', claimPath, '声明须有text及category（safety、certification或bestseller）。');
        return;
      }
      if (!normalize(part.text).includes(normalize(claim.text))) {
        add('CLAIM_TEXT_MISMATCH', `${claimPath}.text`, '声明文本必须出现在对应文案中。');
      }
      const linkedFacts = checkFactIds(claim.factIds, `${claimPath}.factIds`);
      const linkedToPart = Array.isArray(claim.factIds) && claim.factIds.every(id => Array.isArray(part.factIds) && part.factIds.includes(id));
      if (!linkedToPart) add('CLAIM_FACT_NOT_IN_PART', `${claimPath}.factIds`, '声明事实也必须出现在该文案的factIds中。');
      const matchingCategory = linkedFacts.some(fact => CLAIM_ATTRIBUTES[claim.category].includes(fact.attribute));
      if (!matchingCategory) {
        add('CLAIM_EVIDENCE_REQUIRED', claimPath, `声明必须关联同类已核实事实，attribute可为${CLAIM_ATTRIBUTES[claim.category].join(' / ')}。`);
      }
      if (linkedFacts.length > 0 && matchingCategory && linkedToPart) validClaims.push(claim);
    });
    const normalizedText = normalize(part.text);
    for (const { category, pattern } of CLAIM_PATTERNS) {
      pattern.lastIndex = 0;
      for (const match of normalizedText.matchAll(pattern)) {
        const supported = validClaims.some(claim => claim.category === category && normalize(claim.text).includes(match[0]));
        if (!supported) {
          add('HIGH_RISK_CLAIM_UNLINKED', `${location}.claims`, `检测到“${match[0]}”，须逐项标注claims并关联同类事实。词表检查不证明声明真实性。`);
        }
      }
    }
    return measurement;
  }

  if (!isObject(input.draft)) {
    add('DRAFT_REQUIRED', 'draft', 'draft必须包含title和恰好五条bullets。');
    return output();
  }
  measurements.title = checkPart(input.draft.title, 'title', 'draft.title');
  for (const key of ['highlight', 'description']) {
    if (input.draft[key] !== undefined) measurements[key] = checkPart(input.draft[key], key, 'draft.' + key);
  }
  if (!Array.isArray(input.draft.bullets)) {
    add('FIVE_BULLETS_REQUIRED', 'draft.bullets', 'bullets必须为恰好五条文案的数组。');
  } else {
    if (input.draft.bullets.length !== 5) add('FIVE_BULLETS_REQUIRED', 'draft.bullets', `要求五条，实际${input.draft.bullets.length}条。`);
    measurements.bullets = input.draft.bullets.map((part, index) => checkPart(part, 'bullet', `draft.bullets[${index}]`));
  }
  if (input.draft.searchTerms !== undefined) {
    measurements.searchTerms = checkPart(input.draft.searchTerms, 'searchTerms', 'draft.searchTerms');
  }
  return output();
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('用法：node scripts/validate-listing.cjs <草稿.json>');
    const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
    const result = validateListing(input);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.readyForHumanReview ? 0 : 2;
  } catch (error) {
    process.stderr.write(JSON.stringify({ error: 'INPUT_OR_IO_ERROR', message: error.message }) + '\n');
    process.exitCode = 1;
  }
}

module.exports = { validateListing };
