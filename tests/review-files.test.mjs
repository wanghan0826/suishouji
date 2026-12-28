import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import { validateReviewFile as validate, MAX_REVIEW_BYTES } from '../scripts/review-files.mjs';

function reject(name, bytes = Buffer.from('复习提纲')) {
  assert.throws(() => validate(name, bytes), error => error instanceof Error && /\p{Script=Han}/u.test(error.message), String(name));
}

test('review files preserve Chinese names and infer type from the verified extension', () => {
  const bytes = Buffer.from('\uFEFF第一章\r\n# 题目 1.2\t复习 💡');
  for (const [ext, mime] of [['txt', 'text/plain; charset=utf-8'], ['md', 'text/markdown; charset=utf-8'], ['sql', 'application/sql']]) {
    const filename = '期末复习 (1).v1.2.' + ext.toUpperCase();
    assert.deepEqual(validate(filename, bytes), { filename, ext, mime });
  }
});

test('review files reject traversal, reserved names, controls and deceptive suffixes', () => {
  for (const name of [
    null, 42, '', '资料', 'a.', '.txt', 'a.txt ', 'nul.txt', 'CoM1.txt', 'A.exe.txt',
    'a.js.TXT', 'x.__proto__', '作业.pptm', 'a.txt:下载.txt', 'a.txt\r\nb.txt',
    '../a.txt', 'C:\\a.txt', 'a／b.txt', 'a\u202egpj.txt', 'a\u0000.txt', '\ud800.txt',
    'a"b.txt', '测'.repeat(100) + '.txt', 'a'.repeat(250) + '.txt'
  ]) reject(name);
});

test('review files enforce nonempty bytes and 50 MiB even for plain text', () => {
  assert.equal(MAX_REVIEW_BYTES, 50 * 1024 * 1024);
  reject('a.md', Buffer.alloc(0));
  reject('a.md', 'abc');
  const large = Buffer.alloc(MAX_REVIEW_BYTES + 1, 65);
  reject('a.sql', large);
  assert.equal(validate('a.sql', large.subarray(0, MAX_REVIEW_BYTES)).ext, 'sql');
  large[MAX_REVIEW_BYTES - 1] = 0;
  reject('a.sql', large.subarray(0, MAX_REVIEW_BYTES));
});

test('review text formats require UTF-8 and reject binary and disguised standalone markup', () => {
  for (const text of ['%PDF-1.7\n%%EOF', '  <!DOCTYPE html><html>', '<svg></svg>', '<?xml version="1.0"?>', 'a\0b', 'PK\x03\x04']) {
    reject('a.md', Buffer.from(text));
  }
  reject('a.txt', Buffer.from([0xc2, 0x20]));
  assert.equal(validate('a.sql', Buffer.from('-- 课程笔记\nSELECT 1;\n')).ext, 'sql');
});

test('review PDF and image signatures reject wrong extensions and incomplete files', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const jpg = readFileSync(new URL('../public/assets/coffee.jpg', import.meta.url));
  const webp = readFileSync(new URL('../public/assets/chibi-community-v1.webp', import.meta.url));
  const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
  for (const [ext, data, mime] of [
    ['jpg', jpg, 'image/jpeg'], ['jpeg', jpg, 'image/jpeg'], ['png', png, 'image/png'],
    ['webp', webp, 'image/webp'], ['pdf', pdf, 'application/pdf']
  ]) {
    assert.equal(validate('资料.' + ext, data).mime, mime);
    reject('x.' + ext, data.subarray(0, data.length - 8));
    reject('x.' + ext, Buffer.from('wrong format'));
    reject('x.' + ext, ext === 'pdf' ? png : pdf);
  }
});

// Minimal in-memory OPC fixtures. Cover both stored and deflated parts, including stream writers.
function zip(parts, { compressed = true, descriptor = false } = {}) {
  const records = [], index = [];
  let offset = 0;
  for (const [name, value] of parts) {
    const filename = Buffer.from(name), source = Buffer.from(value);
    const body = compressed ? deflateRawSync(source) : source;
    const local = Buffer.alloc(30), central = Buffer.alloc(46), trailer = Buffer.alloc(descriptor ? 16 : 0);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(descriptor ? 8 : 0, 6);
    local.writeUInt16LE(compressed ? 8 : 0, 8);
    local.writeUInt16LE(filename.length, 26);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4);
    central.writeUInt32LE(crc32(source), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(source.length, 24);
    central.writeUInt32LE(offset, 42);
    if (descriptor) {
      trailer.writeUInt32LE(0x08074b50);
      central.copy(trailer, 4, 16, 28);
    } else central.copy(local, 14, 16, 28);
    records.push(local, filename, body, trailer);
    index.push(central, filename);
    offset += local.length + filename.length + body.length + trailer.length;
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, directory, end]);
}

function partsFor(ext) {
  const [path, root, kind] = {
    docx: ['word/document.xml', 'document', 'wordprocessingml.document'],
    xlsx: ['xl/workbook.xml', 'workbook', 'spreadsheetml.sheet'],
    pptx: ['ppt/presentation.xml', 'presentation', 'presentationml.presentation']
  }[ext];
  const mime = 'application/vnd.openxmlformats-officedocument.' + kind + '.main+xml';
  return [
    ['[Content_Types].xml', '<Types><Override PartName="/' + path + '" ContentType="' + mime + '"/></Types>'],
    ['_rels/.rels', '<Relationships><Relationship Target="' + path + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"/></Relationships>'],
    [path, '<?xml version="1.0"?><p:' + root + ' xmlns:p="urn:test">复习</p:' + root + '>']
  ];
}

test('Office type, main part and root relationship must agree for all three formats', () => {
  for (const ext of ['pptx', 'docx', 'xlsx']) {
    for (const options of [{ compressed: false }, { compressed: true }, { descriptor: true }]) {
      const bytes = zip(partsFor(ext), options);
      assert.equal(validate('讲义.' + ext, bytes).ext, ext);
      reject(ext === 'pptx' ? '错.docx' : '错.pptx', bytes);
    }
  }
  for (const i of [0, 1, 2]) {
    const parts = partsFor('pptx');
    parts[i][1] = partsFor('docx')[i][1];
    reject('a.pptx', zip(parts));
    parts.splice(i, 1);
    reject('a.pptx', zip(parts));
  }
});

test('Office archives reject ambiguous names, macros, malformed headers and truncated data', () => {
  const standard = partsFor('pptx');
  for (const extra of ['../other.xml', 'ppt/vbaProject.bin', 'ppt/PRESENTATION.xml', '/bad.xml', 'xl/macrosheets/1.xml']) {
    reject('a.pptx', zip([...standard, [extra, 'x']]));
  }
  const types = standard[0][1];
  for (const update of [
    types.replace('<Override', '<!--<Override').replace('/>', '/>-->'),
    types.replace('<Override', '<Default ContentType="application/vnd.ms-office.vbaProject"/><Override'),
    types.replace(' ContentType=', '/><Override ContentType=')
  ]) reject('x.pptx', zip([[standard[0][0], update], ...standard.slice(1)]));
  const good = zip(standard);
  for (const offset of [0, 6, 16, 30, 55, good.length - 6]) {
    const bad = Buffer.from(good);
    bad[offset] ^= 1;
    reject('a.pptx', bad);
  }
  for (const length of [1, 4, 20, good.length - 1]) reject('a.pptx', good.subarray(0, length));
  reject('a.pptx', Buffer.concat([good, Buffer.from('extra')]));
});

test('Office metadata inflation is bounded even when declared sizes are untrustworthy', () => {
  const parts = partsFor('docx');
  parts[0][1] += ' '.repeat(2 ** 21);
  const bytes = zip(parts);
  reject('a.docx', bytes);
  bytes.writeUInt32LE(128, 22);
  bytes.writeUInt32LE(128, bytes.readUInt32LE(bytes.length - 6) + 24);
  reject('a.docx', bytes);
});
