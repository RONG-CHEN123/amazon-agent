'use strict';

const fs = require('node:fs');
const {analyze} = require('./analysis.cjs');

try {
  const [file, flag, config, ...rest] = process.argv.slice(2);
  if (!file || (flag !== undefined && (flag !== '--config' || !config)) || rest.length) {
    throw Error('用法：node src/cli.cjs 报表.csv [--config config/policy.json]');
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw Error('请选择 10 MiB 以内的普通 CSV 文件。');
  const csv = new TextDecoder('utf-8', {fatal: true}).decode(fs.readFileSync(file));
  const policy = config ? JSON.parse(fs.readFileSync(config, 'utf8').replace(/^\uFEFF/, '')) : undefined;
  process.stdout.write(JSON.stringify(analyze(csv, policy), null, 2) + '\n');
} catch (error) {
  process.stderr.write('分析失败：' + error.message + '\n');
  process.exitCode = 1;
}
