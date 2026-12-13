'use strict';

const escape = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
const usd = value => value == null ? '—' : (value < 0 ? '−' : '') + '$' + Math.abs(value).toFixed(2);
const percent = value => value == null ? '—' : (value * 100).toFixed(1) + '%';
const number = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : '—';

function render(result) {
  const ready = result.rows.filter(row => row.profit !== null);
  const scale = Math.max(0.01, ...ready.map(row => Math.abs(row.profit)));
  const count = result.rows.length;
  const bars = ready.map(row => {
    const size = (Math.abs(row.profit) / scale * 50).toFixed(3);
    const left = row.profit < 0 ? 50 - Number(size) : 50;
    return `<div class="bar"><div title="${escape(row.sku)}">${escape(row.name || row.sku)}${row.freightEstimated ? '<small>头程按账单估算</small>' : ''}</div>
      <div class="track"><span class="${row.profit < 0 ? 'loss' : 'gain'}" style="left:${left}%;width:${size}%"></span></div>
      <strong>${usd(row.profit)}</strong><span>${percent(row.margin)}</span></div>`;
  }).join('');
  const rows = result.rows.map(row => `<tr>
    <th scope="row">${escape(row.sku)}${row.name ? '<small>' + escape(row.name) + '</small>' : ''}</th>
    <td>${usd(row.price)}</td><td>${usd(row.platformFee)}</td><td>${usd(row.purchaseUsd)}</td><td>${usd(row.shippingUsd)}</td>
    <td>${usd(row.profit)}</td><td>${percent(row.margin)}</td><td>${escape(row.issues.join(' · ') || (row.freightEstimated ? '头程按账单估算' : '齐备'))}
    ${row.sources.length ? '<small>' + escape(row.sources.join(' · ')) + '</small>' : ''}</td></tr>`).join('');
  const basisLabel = {kg: '按重量分摊', m3: '按体积分摊', units: '按件数分摊'};
  const unitLabel = {kg: '每件分摊重量 (kg)', m3: '每件分摊体积 (m³)', units: '分摊件数'};
  const basisValue = (item, basis) => ({
    kg: number(item.kgPerUnit, 3),
    m3: number(item.m3PerUnit, 6),
    units: String(item.units),
  })[basis];
  const shipments = result.batches.map(batch => `<details ${batch.freight || batch.id === result.batches.at(-1)?.id ? 'open' : ''}>
    <summary>${escape(batch.date ?? '')}　${escape(batch.id)}　${batch.items.reduce((sum, item) => sum + item.units, 0)} 件
    <span>${escape(batch.issues.join(' · ') || '已分摊')}</span></summary>
    <p>${basisLabel[batch.basis]} · ${escape(batch.source)}${batch.freight ?
      ' · ' + (batch.paymentBasis === 'billed' ? '应收账单 ' : '实付 ') +
      number(batch.freight.amount) + ' ' + escape(batch.freight.currency) + ' · ' + escape(batch.freight.source) +
      (batch.freight.cnyPerUsd ? ' · 换汇 ' + number(batch.freight.cnyPerUsd, 4) + ' CNY/USD（' + escape(batch.freight.fxSource) + '）' : '') : ''}</p>
    <div class="scroll"><table><thead><tr><th>商品</th><th>SKU / FNSKU</th><th>件数</th><th>${unitLabel[batch.basis]}</th><th>分摊比例</th>
    <th>分摊金额${batch.freight ? ' (' + escape(batch.freight.currency) + ')' : ''}</th>${batch.freight?.currency === 'CNY' ? '<th>单件头程 (CNY)</th>' : ''}<th>单件头程 (USD)</th></tr></thead><tbody>
    ${batch.items.map(item => `<tr><th scope="row">${escape(item.name)}</th><td>${escape(item.sku ?? item.fnsku ?? '待关联')}</td>
    <td>${item.units}</td><td>${basisValue(item, batch.basis)}</td><td>${percent(item.share)}</td>
    <td>${number(item.allocatedAmount)}</td>${batch.freight?.currency === 'CNY' ? '<td>' + number(item.allocatedAmount === null ? null : item.allocatedAmount / item.units, 4) + '</td>' : ''}
    <td>${item.freightUsdPerUnit == null ? '—' : '$' + item.freightUsdPerUnit.toFixed(4)}</td></tr>`).join('')}
    </tbody></table></div></details>`).join('');
  const history = result.purchaseEvidence.map(item => `<tr><th scope="row">${escape(item.name)}</th><td>${escape(item.units)}</td>
    <td>¥${number(item.totalCny)}</td><td>¥${number(item.totalCny / item.units)}</td><td>${escape(item.source)}</td></tr>`).join('');
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>美国站单品利润</title>
<style>
:root{color-scheme:light;--ink:#142833;--muted:#526a72;--paper:#f1f5f4;--line:#dbe5e3;--accent:#176b59;--loss:#b13d36}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 system-ui,"Microsoft YaHei",sans-serif}
header{background:#153c37;color:#fff;padding:38px max(6vw,20px) 35px}header p{color:#d2e8e1;margin:5px 0}h1{font-size:clamp(27px,4vw,42px);margin:0;line-height:1.2}
main{max-width:1440px;margin:auto;padding:24px max(3vw,16px) 48px}section{background:white;border:1px solid var(--line);border-radius:14px;padding:20px;margin-bottom:18px}
h2{font-size:20px;margin:0 0 12px}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:18px}
.stats div{background:#e5efeb;border-radius:12px;padding:14px 17px}.stats strong{display:block;font-size:27px}
p,small,.stats span{color:var(--muted)}small{display:block;font-weight:400}.notice{background:#f7f4e8;border-radius:8px;padding:12px 16px;margin:0}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;border-bottom:1px solid var(--line);padding:9px 12px}
thead th{white-space:nowrap;background:#edf3f0}tbody th{min-width:140px}td{white-space:nowrap}td:last-child{white-space:normal}
details{border-top:1px solid var(--line);padding:10px 0}summary{cursor:pointer;font-weight:650}summary span{color:var(--muted);font-weight:400;margin-left:12px}
.bar{display:grid;grid-template-columns:minmax(98px,1.2fr) minmax(80px,2fr) 60px 56px;align-items:center;gap:10px;margin:9px 0}
.bar div:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.track{position:relative;height:16px;background:#edf3f0;border-radius:3px}
.track::before{content:"";position:absolute;left:50%;height:100%;width:1px;background:#778d87}.track span{position:absolute;height:100%;border-radius:3px}.gain{background:var(--accent)}.loss{background:var(--loss)}
@media print{body{background:#fff}header{background:#fff;color:var(--ink);padding:12px}header p{color:var(--muted)}main{padding:8px}section{break-inside:avoid}}
</style>
<header><h1>美国站单品利润</h1><p>当前售价口径 · USD / 件</p></header>
<main>
<div class="stats">
<div><strong>${count}</strong><span>${result.scoped ? '在售 SKU' : '待核对的库存 SKU'}</span></div>
<div><strong>${ready.length}</strong><span>可计算利润</span></div>
<div><strong>${ready.length ? ready.filter(row => row.profit < 0).length : '—'}</strong><span>预计亏损 SKU</span></div>
<div><strong>${result.batches.length}</strong><span>已登记货件</span></div>
</div>
<section><h2>每件预计利润</h2>
${bars || '<p class="notice">等待当前售价、亚马逊费用及单件成本。资料齐全的 SKU 会在这里显示利润和利润率。</p>'}
<p>单件贡献利润 = 当前售价 − 亚马逊单件费用 − 采购成本 − 头程或自配送成本。广告、仓储、退货、促销及其他费用暂未单独计入。</p>
<p>${escape(result.catalogSource || (result.inventoryAsOf ? '库存快照 ' + result.inventoryAsOf : '待导入在售商品报告'))}</p></section>
<section><h2>商品明细</h2><div class="scroll"><table><thead><tr><th>SKU</th><th>售价</th><th>平台费用</th><th>采购</th>
<th>头程 / 自配送</th><th>单件利润</th><th>利润率</th><th>待补资料</th></tr></thead><tbody>${rows}</tbody></table></div></section>
<section><h2>货件头程分摊</h2><p>有应收账单时可先估算每款的头程。待核对的金额与汇率列在货件明细。</p>${shipments}</section>
${history ? '<section><h2>找到的历史采购成本</h2><p>待匹配当前 SKU 与采购批次，金额保留人民币。</p><div class="scroll"><table><thead><tr><th>商品</th><th>件数</th><th>采购合计</th><th>每件</th><th>来源</th></tr></thead><tbody>' + history + '</tbody></table></div></section>' : ''}
</main></html>`;
}
module.exports = {render};
