'use strict';

// Read records character by character so quoted newlines and doubled quotes survive.
function parseCsv(input) {
  const text = input.replace(/^\uFEFF/, '');
  const records = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;

  function endField() {
    row.push(field.trim());
    field = '';
    closed = false;
  }
  function endRecord() {
    endField();
    if (row.length > 1 || row[0] !== '') records.push(row);
    row = [];
  }

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',') {
      endField();
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRecord();
    } else if (c === '"' && !field && !closed) {
      quoted = true;
    } else if (closed || c === '"') {
      throw Error('CSV 引号位置有误，请重新导出。');
    } else {
      field += c;
    }
  }
  if (quoted) throw Error('CSV 引号未闭合。');
  endRecord();
  return records;
}

module.exports = {parseCsv};
