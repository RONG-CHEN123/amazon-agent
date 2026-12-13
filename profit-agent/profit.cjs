'use strict';

const isAmount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const positive = value => isAmount(value) && value > 0;
const present = value => typeof value === 'string' && value.trim() !== '';

function requireUnique(rows, key, label) {
  const seen = new Set();
  for (const row of rows) {
    if (!present(row[key]) || seen.has(row[key])) throw Error(label + '缺少标识或标识重复。');
    seen.add(row[key]);
  }
}

function currencyAmount(entry, label) {
  if (!entry || !isAmount(entry.amount) || !['USD', 'CNY'].includes(entry.currency) ||
      !present(entry.source) || !Number.isSafeInteger(Math.round(entry.amount * 100))) {
    throw Error(label + '须有可核对的金额、USD/CNY 币种与来源。');
  }
  return entry;
}

function rateFor(entry) {
  if (entry.currency === 'USD') return 1;
  return positive(entry.cnyPerUsd) && present(entry.fxSource) ? entry.cnyPerUsd : null;
}

function allocate(batch) {
  requireUnique(batch.items, 'line', batch.id + '货品行');
  const users = new Set();
  const basis = batch.basis;
  if (!['kg', 'm3', 'units'].includes(basis)) throw Error(batch.id + ' 的计费分摊依据无效。');
  for (const item of batch.items) {
    if (present(item.sku)) {
      if (users.has(item.sku)) throw Error(batch.id + ' 同一个 SKU 须合并成一行。');
      users.add(item.sku);
    }
  }
  const weights = batch.items.map(item => {
    if (!Number.isSafeInteger(item.units) || item.units <= 0) throw Error(batch.id + ' 的件数必须为正整数。');
    if (basis === 'units') return item.units;
    const perUnit = basis === 'kg' ? item.kgPerUnit : item.m3PerUnit;
    return positive(perUnit) && positive(item.units * perUnit) ? item.units * perUnit : null;
  });
  const totalWeight = weights.every(positive) ? weights.reduce((a, b) => a + b, 0) : null;
  if (totalWeight !== null && !positive(totalWeight)) throw Error(batch.id + ' 分摊权重超出范围。');
  const paymentBasis = batch.paid != null ? 'paid' : batch.bill != null ? 'billed' : null;
  const freight = paymentBasis ? currencyAmount(batch.paid ?? batch.bill, batch.id + ' 运费') : null;
  const minor = freight && Math.round(freight.amount * 100);
  if (freight && Math.abs(freight.amount * 100 - minor) > 0.00001) throw Error(batch.id + ' 运费金额最多两位小数。');
  const shares = weights.map(weight => totalWeight ? weight / totalWeight : null);
  const sourceParts = freight && totalWeight ? splitMinor(shares, minor) : null;
  const rate = freight && rateFor(freight);
  const issues = [];
  if (!freight) issues.push('缺货代运费');
  if (paymentBasis === 'billed') issues.push('按账单估算 · 实付待核对');
  if (!totalWeight) issues.push('缺完整计费分摊数据');
  if (freight && !rate) issues.push('缺汇率及来源');
  return {...batch, freight, paymentBasis, issues, items: batch.items.map((item, index) => {
    const allocatedAmount = sourceParts ? sourceParts[index] / 100 : null;
    return {...item, share: shares[index], allocatedAmount,
      freightUsdPerUnit: allocatedAmount !== null && rate ? allocatedAmount / rate / item.units : null};
  })};
}

function splitMinor(shares, total) {
  const exact = shares.map(share => share * total);
  const parts = exact.map(Math.floor);
  const order = parts.map((part, i) => ({i, remainder: exact[i] - part}));
  order.sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  const missing = total - parts.reduce((a, b) => a + b, 0);
  if (missing < 0 || missing > order.length) throw Error('金额超出可可靠分摊范围。');
  for (const {i} of order.slice(0, missing)) parts[i]++;
  return parts;
}

function calculate(input) {
  if (input.marketplace !== 'US' || input.currency !== 'USD') throw Error('输入须为美国站 / USD。');
  const offers = input.offers ?? [];
  requireUnique(offers, 'sku', '在售表');
  const batches = input.batches ?? [];
  requireUnique(batches, 'id', '货件');
  for (const batch of batches) {
    if (!Array.isArray(batch.items) || !batch.items.length || !present(batch.source)) {
      throw Error(batch.id + ' 须提供明细及来源。');
    }
  }
  const allocated = batches.map(allocate);
  const byBatch = new Map(allocated.map(batch => [batch.id, batch]));
  const costs = input.costs ?? [];
  requireUnique(costs, 'sku', '成本表');
  const byCost = new Map(costs.map(cost => [cost.sku, cost]));
  const fees = input.fees ?? [];
  requireUnique(fees, 'sku', '费用表');
  const byFee = new Map(fees.map(fee => [fee.sku, fee]));
  const scoped = input.catalogConfirmed === true;
  if (scoped && !present(input.catalogSource)) throw Error('在售清单须记录报告来源与日期。');
  const listings = scoped ? offers : (input.inventoryCandidates ?? []).map(sku => ({sku}));
  requireUnique(listings, 'sku', '商品列表');
  const rows = listings.map(offer => {
    const issues = [];
    const price = scoped && positive(offer.price) ? offer.price : null;
    if (price === null) issues.push(scoped ? '缺当前售价' : '待核对在售及售价');
    const fee = byFee.get(offer.sku);
    const feeMatches = fee && price !== null && isAmount(fee.atPrice) &&
      Math.abs(fee.atPrice - price) < 0.000001 && fee.fulfillment === offer.fulfillment &&
      fee.currency === 'USD' && present(fee.source);
    const platformFee = feeMatches && isAmount(fee.total) ? fee.total : null;
    if (platformFee === null) issues.push('缺对应售价及配送方式的亚马逊费用');
    const cost = byCost.get(offer.sku);
    const purchase = cost?.purchase && currencyAmount(cost.purchase, offer.sku + ' 单件采购成本');
    const purchaseRate = purchase && rateFor(purchase);
    const purchaseUsd = purchaseRate ? purchase.amount / purchaseRate : null;
    if (purchaseUsd === null) issues.push(purchase ? '缺采购汇率及来源' : '缺采购成本');
    const freight = offer.fulfillment === 'FBM'
      ? cost?.sellerShipping && currencyAmount(cost.sellerShipping, offer.sku + ' 自配送单件成本')
      : null;
    const freightBatch = byBatch.get(cost?.batchId);
    const freightLine = freightBatch?.items.find(line => line.sku === offer.sku);
    let shippingUsd = null;
    if (offer.fulfillment === 'FBA') shippingUsd = freightLine?.freightUsdPerUnit ?? null;
    if (offer.fulfillment === 'FBM' && freight && rateFor(freight)) shippingUsd = freight.amount / rateFor(freight);
    if (shippingUsd === null) issues.push(offer.fulfillment === 'FBM' ? '缺自配送成本' : '缺已关联货件的单件头程');
    if (!['FBA', 'FBM'].includes(offer.fulfillment)) issues.push('待核对配送方式');
    const profit = issues.length ? null : price - platformFee - purchaseUsd - shippingUsd;
    const freightEstimated = shippingUsd !== null && offer.fulfillment === 'FBA' && freightBatch?.paymentBasis === 'billed';
    return {sku: offer.sku, asin: offer.asin, name: offer.name, price, platformFee,
      purchaseUsd, shippingUsd, freightEstimated, profit, margin: profit === null ? null : profit / price, issues,
      sources: [platformFee !== null && fee.source, purchaseUsd !== null && purchase.source,
        shippingUsd !== null && (offer.fulfillment === 'FBM' ? freight.source :
          freightBatch.id + (freightBatch.paymentBasis === 'billed' ? '（按账单估算）' : ''))].filter(Boolean)};
  });
  rows.sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity) || a.sku.localeCompare(b.sku));
  return {
    scoped, catalogSource: input.catalogSource, inventoryAsOf: input.inventoryAsOf,
    generatedAt: new Date().toISOString(), rows, batches: allocated,
    purchaseEvidence: input.purchaseEvidence ?? [],
  };
}

module.exports = {calculate, allocate};
