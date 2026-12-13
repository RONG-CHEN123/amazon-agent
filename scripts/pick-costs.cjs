'use strict';
const {calculate} = require('../profit-agent/profit.cjs');

const hasText = value => typeof value === 'string' && value.trim() !== '';
const money = value => Number.isFinite(value) && value >= 0 &&
  Number.isSafeInteger(Math.round(value * 100));

function emptyRow(item, issue) {
  return {name:item.name, sku:item.sku || '', price:null, platformFee:null, shippingUsd:null,
    purchaseUsd:null, profit:null, margin:null, issues:[issue], sources:[], status:'缺采购报价'};
}

function quoteRow(item, q) {
  const result = emptyRow(item, '缺采购报价');
  result.issues = [];
  result.priceType = '拟售价';
  function amount(value, source, label) {
    if (value == null) {
      result.issues.push('缺' + label);
      return null;
    }
    if (!money(value) || !hasText(source)) throw Error(item.name + ' 的' + label + '需要有效金额与来源');
    result.sources.push(label + '：' + source);
    return value;
  }

  const purchase = q.purchase;
  if (purchase != null) {
    if (!['USD','CNY'].includes(purchase.currency)) throw Error(item.name + ' 的采购币种须为 USD/CNY');
    const quoted = amount(purchase.amount, purchase.source, '采购报价');
    if (purchase.currency === 'USD') result.purchaseUsd = quoted;
    else if (!Number.isFinite(purchase.cnyPerUsd) || purchase.cnyPerUsd <= 0 || !hasText(purchase.fxSource))
      result.issues.push('缺采购汇率及来源');
    else if (quoted !== null) {
      result.purchaseUsd = quoted / purchase.cnyPerUsd;
      if (!money(result.purchaseUsd)) throw Error(item.name + ' 的采购折算金额超出范围');
      result.sources.push('汇率：' + purchase.cnyPerUsd + ' CNY/USD · ' + purchase.fxSource);
    }
  } else result.issues.push('缺采购报价');

  result.price = amount(q.priceUsd, q.priceSource, '测算售价');
  if (result.price === 0) throw Error(item.name + ' 的测算售价须大于零');
  result.platformFee = amount(q.platformFeeUsd, q.feeSource, '平台费');
  if (result.platformFee !== null && (result.price === null || q.feeAtPriceUsd !== result.price)) {
    result.platformFee = null;
    result.issues.push('平台费待按测算售价核对');
  }
  result.shippingUsd = amount(q.shippingUsd, q.shippingSource, '单件头程或自配送费');
  if (!result.issues.length) {
    result.profit = result.price - result.platformFee - result.purchaseUsd - result.shippingUsd;
    result.margin = result.profit / result.price;
  }
  result.status = result.purchaseUsd === null ? (purchase?.amount == null ? '缺采购报价' : '采购折算待核对') :
    result.issues.length ? '已报价 · 待补费用或售价' : '已报价 · 预计贡献利润';
  return result;
}

function buildCostRows(items, input, quoteFile) {
  const rows = input ? calculate(input).rows : [];
  const quotes = new Map();
  if (quoteFile !== null && quoteFile !== undefined) {
    if (!Array.isArray(quoteFile.quotes)) throw Error('采购报价文件须包含 quotes 数组');
    for (const q of quoteFile.quotes) {
      if (!q || !hasText(q.name) || quotes.has(q.name) || items.filter(i => i.name === q.name).length !== 1)
        throw Error('采购报价名称重复或未唯一对应本日复审产品');
      quotes.set(q.name,q);
    }
  }
  return items.map(i => {
    const sku = i.sku;
    if (sku != null && (typeof sku !== 'string' || sku !== sku.trim())) throw Error(i.name + ' 的 SKU 格式无效');
    const matches = sku ? rows.filter(r => r.sku === sku) : i.asin ? rows.filter(r => r.asin === i.asin) : [];
    const q = quotes.get(i.name);
    if (matches.length > 1 || (sku && matches.length && i.asin && matches[0].asin !== i.asin)) {
      return {...emptyRow(i,'核对复审 SKU 和子 ASIN 后重新发布'),status:'商品身份待核对'};
    }
    if (matches.length === 1) {
      if (q) throw Error(i.name + ' 已绑定成本 Agent，请在单品利润输入更新采购成本');
      const r = matches[0];
      const status = r.issues.includes('缺采购成本') ? '缺采购报价' : r.purchaseUsd === null ? '采购折算待核对' :
        r.profit === null ? '已接成本 · 待补资料' : '已接成本 · 预计贡献利润';
      return {...r, name:i.name,status,priceType:'在售表售价', sources:[input.catalogSource,...r.sources].filter(Boolean)};
    }
    if (q) return quoteRow(i,q);
    return emptyRow(i,sku || i.asin ? '缺采购报价；成本 Agent 无匹配记录' : '缺采购报价');
  });
}
module.exports = {buildCostRows};
