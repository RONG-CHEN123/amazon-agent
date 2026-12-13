'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {calculate} = require('./profit.cjs');
const {render} = require('./report.cjs');

async function save(file, content) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, content, {encoding: 'utf8', flag: 'wx'});
    await fs.rename(temp, file);
  } finally {
    await fs.unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function main([inputFile, outputFile, mode]) {
  if (!inputFile || !outputFile || path.extname(inputFile) !== '.json' ||
      path.extname(outputFile) !== '.html' || mode) {
    throw Error('用法：node profit-agent/cli.cjs 输入.json 看板.html');
  }
  const input = JSON.parse((await fs.readFile(inputFile, 'utf8')).replace(/^\uFEFF/, ''));
  const result = calculate(input);
  await fs.mkdir(path.dirname(path.resolve(outputFile)), {recursive:true});
  await save(outputFile, render(result));
  console.log('已生成看板。商品 ' + result.rows.length +
    ' 行，可算利润 ' + result.rows.filter(row => row.profit !== null).length +
    ' 行，头程货件 ' + result.batches.length + ' 票。');
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = {main};
