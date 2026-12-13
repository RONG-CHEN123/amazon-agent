'use strict';

const fields = ['seller','spec','terms','assessment','next','url'];

function publicLink(value) {
  if (typeof value !== 'string' || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return ['https:','http:'].includes(url.protocol) && !!url.hostname;
  } catch { return false; }
}

function readMarket(text, candidates) {
  const result = new Map();
  if (text === null) return result;
  const {items} = JSON.parse(text);
  if (!Array.isArray(items)) throw Error('市场与货源缺少 items 数组');
  const known = new Set(candidates.map(item => item.name));
  for (const item of items) {
    if (!known.has(item?.name) || result.has(item.name)) throw Error('市场与货源品名未匹配或重复');
    if (typeof item.summary !== 'string' || !item.summary.trim() || !Array.isArray(item.sources) || !item.sources.length)
      throw Error('市场与货源缺少结论或来源 '+item.name);
    for (const row of item.sources) {
      if (!row || fields.some(key => typeof row[key] !== 'string' || !row[key].trim()) ||
          !publicLink(row.url) || (row.image && !publicLink(row.image))) throw Error('无效比价来源 '+item.name);
    }
    result.set(item.name,item);
  }
  return result;
}

function evidenceRows(items) {
  return [...items.values()].flatMap(item => item.sources.map(row => [
    item.name.split('·')[0].trim(),row.seller,row.spec,row.terms,row.assessment,row.next,row.url,row.image||''
  ]));
}

module.exports = {readMarket,evidenceRows};
