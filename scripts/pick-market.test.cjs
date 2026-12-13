'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readMarket,evidenceRows} = require('./pick-market.cjs');

test('按完整候选名匹配，多渠道证据保留原币和缺货条件',()=>{
  const source={seller:'市场甲',spec:'样品 A',terms:'CNY 2 / 片，库存 0',assessment:'尺寸待核',next:'查实物',url:'https://example.org/a'};
  const item={name:'样品 · A',summary:'待补样',sources:[source]};
  const read=items=>readMarket(JSON.stringify({items}),[item]);
  assert.equal(readMarket(null,[item]).size,0);
  assert.deepEqual(evidenceRows(read([item]))[0],['样品','市场甲','样品 A',source.terms,'尺寸待核','查实物',source.url,'']);
  assert.throws(()=>read([item,item]));
  assert.throws(()=>read([{...item,name:'未知款'}]));
  assert.throws(()=>read([{...item,sources:[{...source,url:'file:///private'}]}]));
});
