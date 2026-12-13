'use strict';

const {parseCsv} = require('./csv.cjs');
const defaultPolicy = require('../config/policy.json');
const normalize = text => text.toLowerCase().replace(/[\s/()（）_-]/g, '');
const totalLabel = /^(?:grand\s*total|total|subtotal|totals|合计|小计|总计)(?:\s*[:：].*|\s*[(（]\s*[\d,]+\s*[)）])?$/i;
const genericSales = ['sales', 'adsales', 'attributedsales', '销售额', '广告销售额', '归因销售额'];
const aliases = {
  campaign: ['campaign', 'campaignname', '广告活动', '广告活动名称'],
  id: ['campaignid', '广告活动id', '广告活动编号'],
  currency: ['currency', 'currencycode', '币种', '货币', '货币代码'],
  country: ['country', 'countryregion', 'marketplace', '国家/地区', '国家地区', '站点'],
  window: ['attributionwindow', 'attributionwindowdays', '归因窗口', '归因天数'],
  date: ['date', '日期'],
  start: ['startdate', '开始日期'],
  end: ['enddate', '结束日期'],
  type: ['adproduct', 'campaigntype', '广告活动类型', '广告类型']
};
const spendHeaders = ['spend', 'cost', '花费', '支出', '广告花费'];
const stripUsd = value => value.replace(/(?:usd|\$|美元)$/i, '');

function salesDays(header) {
  const match = /^(?:(1|7|14|30)day(?:total|attributed)?sales|sales(1|7|14|30)d|(1|7|14|30)天(?:总|归因)?销售额)$/.exec(stripUsd(header));
  return match ? Number(match[1] || match[2] || match[3]) : null;
}

function rejectForeignCurrency(header) {
  const suffix = /([a-z]{3}|[a-z]{1,3}\$|\p{Sc}|人民币|欧元|英镑|日元|加元|澳元|港元|美元)$/u.exec(header);
  if (!suffix || ['usd', '美元', '$'].includes(suffix[1])) return;
  const base = header.slice(0, suffix.index);
  if (spendHeaders.includes(base) || genericSales.includes(base) || salesDays(base) !== null) {
    throw Error('金额列表头含其他币种；请导出仅含 USD 的报表。');
  }
}

function dayKey(value) {
  let [, year, month, day] = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value) || [];
  if (!year) [, month, day, year] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value) || [];
  if (!year) throw Error('日期需要 YYYY-MM-DD、YYYY/MM/DD 或美国月/日/年格式。');
  const key = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const timestamp = Date.parse(key + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== key) throw Error('报表中含无效日期。');
  return key;
}

function findColumn(headers, matches, label, required = false) {
  const indices = headers.flatMap((header, i) => matches(header) ? [i] : []);
  if (indices.length > 1) throw Error('字段有歧义，请只保留一列：' + label);
  if (!indices.length && required) throw Error('缺少字段：' + label);
  return indices[0];
}

function amount(value, record, label) {
  const plain = value.replace(/^(?:USD\s*|\$)/i, '');
  if (!/^(?:\d{1,15}|\d{1,3}(?:,\d{3}){1,4})(?:\.\d{1,2})?$/.test(plain)) {
    throw Error('记录 ' + record + ' 的' + label + '无效，需要非负 USD 金额且最多两位小数。');
  }
  const [whole, fraction = ''] = plain.replaceAll(',', '').split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function fixed(value) {
  return String(value / 100n) + '.' + String(value % 100n).padStart(2, '0');
}
function ratio(numerator, denominator, scale) {
  if (denominator === 0n) return null;
  return fixed((2n * numerator * scale + denominator) / (2n * denominator));
}
function metrics({spend, sales}) {
  return {spend: fixed(spend), sales: fixed(sales), acosPercent: ratio(spend, sales, 10000n), roas: ratio(sales, spend, 100n)};
}

function assess({spend, sales}, target) {
  if (spend === 0n && sales === 0n) return ['无花费和销售', '核对报告周期、投放状态与展示量。'];
  if (spend === 0n) return ['有归因销售、零花费', '核对报告日期及销售归因窗口，再评估活动。'];
  if (sales === 0n) return ['有花费、零归因销售', '待归因窗口结束后复查搜索词、点击量和转化，再决定是否调整。'];
  if (target === null) return ['已产生归因销售，未设目标', '如需判断 ACOS 是否达标，根据毛利和经营目标设置比较阈值。'];
  if (spend * 10000n > sales * target) return ['ACOS 高于目标', '按搜索词复查花费与归因销售，结合毛利评估调整。'];
  return ['ACOS 达到目标', '结合毛利、库存及后续周期核实效果。'];
}

function analyze(csvText, policy = defaultPolicy) {
  const targetValue = policy?.targetAcosPercent;
  if (targetValue !== null && (!/^\d{1,4}(?:\.\d{1,2})?$/.test(String(targetValue)) || Number(targetValue) <= 0)) {
    throw Error('targetAcosPercent 须为正数，最多四位整数、两位小数。');
  }
  const target = targetValue === null ? null : amount(String(targetValue), 0, '目标');
  const [rawHeaders, ...rows] = parseCsv(csvText);
  if (!rawHeaders || !rows.length) throw Error('报表为空或只有表头。');
  const headers = rawHeaders.map(normalize);
  headers.forEach(rejectForeignCurrency);
  const columns = Object.fromEntries(Object.entries(aliases).map(([key, names]) =>
    [key, findColumn(headers, h => names.includes(h), names.at(-1), key === 'campaign')]));
  columns.spend = findColumn(headers, h => spendHeaders.includes(stripUsd(h)), '花费', true);
  columns.sales = findColumn(headers, h => salesDays(h) !== null || genericSales.includes(stripUsd(h)), '归因销售额', true);
  const headerWindow = salesDays(headers[columns.sales]);
  const hasDaily = columns.date !== undefined;
  const hasRange = columns.start !== undefined || columns.end !== undefined;
  if (hasDaily && hasRange) throw Error('报表含每日和区间两种日期表头，请只保留一种时间粒度。');
  if (hasRange && (columns.start === undefined || columns.end === undefined)) throw Error('区间报表必须同时提供开始日期和结束日期。');
  if (!headerWindow && columns.window === undefined) throw Error('通用销售额必须有归因窗口列。');
  const windows = new Set();
  const adTypes = new Set();
  const dates = new Set();
  const seen = new Set();
  const groups = new Map();
  const summary = {spend: 0n, sales: 0n};

  for (const [i, row] of rows.entries()) {
    const record = i + 2;
    if (row.length !== headers.length) throw Error('记录 ' + record + ' 的列数与表头不一致。');
    if (row.some(v => totalLabel.test(v))) throw Error('记录 ' + record + ' 含合计标识，请只导入明细。');
    const fingerprint = JSON.stringify(row);
    if (seen.has(fingerprint)) throw Error('记录 ' + record + ' 与其他明细完全重复，请核对。');
    seen.add(fingerprint);
    const get = k => row[columns[k]];
    const campaign = get('campaign');
    if (!campaign || (columns.id !== undefined && !get('id'))) throw Error('记录 ' + record + ' 缺少活动名称或 ID。');
    if (columns.currency !== undefined && !/^usd$/i.test(get('currency'))) throw Error('币种须统一为 USD。');
    if (columns.country !== undefined && !/^(?:US|USA|美国|美国站|United States(?: of America)?|amazon\.com)$/i.test(get('country'))) throw Error('仅支持美国站数据。');
    let days = headerWindow;
    if (columns.window !== undefined) {
      const match = /^(1|7|14|30)(?:\s*[- ]?\s*days?|天)?$/i.exec(get('window'));
      if (!match || (days && days !== Number(match[1]))) throw Error('无效或不一致的归因窗口。');
      days = Number(match[1]);
    }
    windows.add(days);
    if (windows.size > 1) throw Error('请按归因窗口拆分报表。');
    if (get('type')) adTypes.add(get('type'));
    if (adTypes.size > 1) throw Error('请按广告类型拆分报表。');
    for (const key of ['date', 'start', 'end']) if (get(key)) dates.add(get(key));

    const spend = amount(get('spend'), record, '花费');
    const sales = amount(get('sales'), record, '销售额');
    const id = get('id') ?? campaign;
    const group = groups.get(id) ?? {campaign, spend: 0n, sales: 0n};
    if (hasDaily || hasRange) {
      const start = dayKey(hasDaily ? get('date') : get('start'));
      const end = hasDaily ? start : dayKey(get('end'));
      if (end < start) throw Error('区间的结束日期早于开始日期。');
      (group.periods ??= []).push({start, end});
    }
    group.spend += spend;
    group.sales += sales;
    groups.set(id, group);
    summary.spend += spend;
    summary.sales += sales;
  }
  const campaigns = Array.from(groups, ([key, group]) => {
    const periods = group.periods ?? [];
    periods.sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < periods.length; i++) {
      if (periods[i].start <= periods[i - 1].end) throw Error('同一活动的报告日期重叠，请按活动导出互不重叠的明细。');
    }
    const [diagnosis, recommendation] = assess(group, target);
    return {campaign: group.campaign, campaignId: columns.id === undefined ? null : key, ...metrics(group), diagnosis, recommendation};
  });
  return {
    currency: 'USD', currencySource: columns.currency === undefined ? '按美国站 USD 输入约定' : '报表币种列',
    attributionDays: [...windows][0], salesColumn: rawHeaders[columns.sales], adType: [...adTypes][0] ?? null,
    reportedDates: [...dates], rowCount: rows.length, targetAcosPercent: target === null ? null : fixed(target),
    summary: metrics(summary), campaigns
  };
}

module.exports = {analyze};
