import { isUtf8 } from 'node:buffer';
import { crc32, inflateRawSync } from 'node:zlib';

export const MAX_REVIEW_BYTES = 50 * 1024 * 1024;
const office = 'application/vnd.openxmlformats-officedocument.';
const documentRelations = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument'
]);
const types = {
  pdf: 'application/pdf',
  pptx: office + 'presentationml.presentation',
  docx: office + 'wordprocessingml.document',
  xlsx: office + 'spreadsheetml.sheet',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', sql: 'application/sql'
};
const mainParts = {
  pptx: ['ppt/presentation.xml', 'presentation'],
  docx: ['word/document.xml', 'document'],
  xlsx: ['xl/workbook.xml', 'workbook']
};
const invalidOffice = () => { throw new Error('Office 文件结构或类型不正确，请重新另存为无宏的标准文档'); };
const has = (b, at, s) => b.subarray(at, at + s.length).equals(Buffer.from(s, 'latin1'));

function checkName(name) {
  if (typeof name !== 'string' || name.length > 240 || !name.isWellFormed()) throw new Error('请使用有效的文件名');
  const filename = name.normalize('NFC');
  const visible = filename.normalize('NFKC');
  if (filename.length > 160 || Buffer.byteLength(filename) > 240) throw new Error('文件名过长，请缩短后上传');
  if (!visible || visible !== visible.trim() || visible.startsWith('.') ||
      /[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(visible) ||
      /^(?:con|prn|aux|nul|com\d|lpt\d)\s*\./i.test(visible)) {
    throw new Error('文件名不能包含路径、特殊字符或系统保留名称');
  }
  const ext = /\.([A-Za-z]+)$/.exec(filename)?.[1].toLowerCase();
  if (!Object.hasOwn(types, ext)) throw new Error('仅支持 PDF、PPTX、DOCX、XLSX、JPG、JPEG、PNG、WebP、TXT、MD 和 SQL 文件');
  if (/\.(?:exe|com|bat|cmd|scr|dll|js|vbs|ps1|lnk|msi|hta|html?|svg|docm|xlsm|pptm)\s*\./i.test(visible)) {
    throw new Error('文件名包含不支持的双重扩展名');
  }
  return { filename, ext, mime: types[ext] };
}

// Read the ZIP directory without extracting user-controlled paths or inflating media.
// Reject unsupported compression, encryption, split archives, ZIP64 and overlapping records.
function officeDirectory(b) {
  if (b.length < 22 || !has(b, 0, 'PK\x03\x04')) invalidOffice();
  const end = b.lastIndexOf('PK\x05\x06', b.length - 22, 'latin1');
  if (end < 0 || end + 22 + b.readUInt16LE(end + 20) !== b.length || b.readUInt32LE(end + 4)) invalidOffice();
  const count = b.readUInt16LE(end + 10);
  let i = b.readUInt32LE(end + 16);
  if (!count || count > 8192 || count !== b.readUInt16LE(end + 8) || i + b.readUInt32LE(end + 12) !== end) invalidOffice();
  const central = i;
  const entries = new Map(), names = new Set(), ranges = [];
  let expanded = 0;
  for (let n = 0; n < count; n++) {
    if (i + 46 > end || !has(b, i, 'PK\x01\x02')) invalidOffice();
    const flags = b.readUInt16LE(i + 8), method = b.readUInt16LE(i + 10);
    const crc = b.readUInt32LE(i + 16), packed = b.readUInt32LE(i + 20), size = b.readUInt32LE(i + 24);
    const length = b.readUInt16LE(i + 28), local = b.readUInt32LE(i + 42);
    const next = i + 46 + length + b.readUInt16LE(i + 30) + b.readUInt16LE(i + 32);
    if (next > end || !length || length > 1024 || b.readUInt16LE(i + 34) ||
        (flags & ~0x080e) || (method !== 0 && method !== 8) || (!method && packed !== size) ||
        (expanded += size) > 300 * 1024 * 1024) invalidOffice();
    const rawName = b.subarray(i + 46, i + 46 + length);
    const name = rawName.toString('utf8'), lower = name.toLowerCase();
    if (!isUtf8(rawName) || names.has(lower) || /[\\:\x00-\x1f]|^\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(name)) invalidOffice();
    if (/(?:^|\/)(?:vba[^/]*\.bin|macrosheets\/)|\.(?:docm|pptm|xlsm)$/i.test(name)) invalidOffice();
    names.add(lower);
    if (local + 30 > central || !has(b, local, 'PK\x03\x04') || b.readUInt16LE(local + 6) !== flags ||
        b.readUInt16LE(local + 8) !== method || b.readUInt16LE(local + 26) !== length ||
        !b.subarray(local + 30, local + 30 + length).equals(rawName)) invalidOffice();
    const start = local + 30 + length + b.readUInt16LE(local + 28);
    let after = start + packed;
    const descriptor = (flags & 8) !== 0;
    const sizesAt = descriptor ? after + (has(b, after, 'PK\x07\x08') ? 4 : 0) : local + 14;
    if (descriptor) after = sizesAt + 12;
    if (after > central || b.readUInt32LE(sizesAt) !== crc || b.readUInt32LE(sizesAt + 4) !== packed ||
        b.readUInt32LE(sizesAt + 8) !== size) invalidOffice();
    ranges.push([local, after]);
    entries.set(name, { method, size, crc, data: b.subarray(start, start + packed) });
    i = next;
  }
  if (i !== end) invalidOffice();
  ranges.sort((a, b) => a[0] - b[0]);
  let previous = 0;
  for (const [start, after] of ranges) {
    if (start !== previous) invalidOffice();
    previous = after;
  }
  if (previous !== central) invalidOffice();
  return entries;
}

function readXml(entry, maxSize, root) {
  if (!entry || !entry.size || entry.size > maxSize) invalidOffice();
  const bytes = entry.method === 8 ? inflateRawSync(entry.data, { maxOutputLength: entry.size }) : entry.data;
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc || !isUtf8(bytes)) invalidOffice();
  const xml = bytes.toString('utf8').trim().replace(/^<\?xml[^>]*\?>\s*/i, '');
  const tag = /^<((?:[\w.-]+:)?([\w.-]+))(?=[\s/>])/.exec(xml);
  if (tag?.[2] !== root || /<!DOCTYPE|<!ENTITY|\x00/i.test(xml) ||
      !(xml.endsWith('</' + tag[1] + '>') || /^<[^<>]*\/>$/.test(xml))) invalidOffice();
  return xml;
}

// These two OPC manifests contain flat elements. Inspect whole tags, ignoring comments,
// so a part name and a content type on unrelated elements cannot validate a file.
function matchesTag(xml, element, test) {
  for (let start = 0; (start = xml.indexOf('<', start)) !== -1;) {
    if (xml.startsWith('<!--', start)) {
      const stop = xml.indexOf('-->', start + 4);
      if (stop < 0) invalidOffice();
      start = stop + 3;
      continue;
    }
    const stop = xml.indexOf('>', start + 1);
    if (stop < 0 || stop - start > 8192) invalidOffice();
    const tag = xml.slice(start, stop + 1);
    start = stop + 1;
    if (tag.startsWith('<!') || tag.indexOf('<', 1) >= 0) invalidOffice();
    if (/^<(?:[\w.-]+:)?([\w.-]+)\s/.exec(tag)?.[1] !== element) continue;
    const attrs = Object.create(null);
    for (const [, name, , value] of tag.matchAll(/\s([\w.-]+)\s*=\s*(["'])(.*?)\2/g)) attrs[name] = value;
    if (test(attrs)) return true;
  }
  return false;
}

function checkOffice(b, ext) {
  try {
    const [path, root] = mainParts[ext], entries = officeDirectory(b);
    const manifest = readXml(entries.get('[Content_Types].xml'), 2 * 1024 * 1024, 'Types');
    const rels = readXml(entries.get('_rels/.rels'), 256 * 1024, 'Relationships');
    if (/macroenabled|macrosheet|vbaproject|vbaData/i.test(manifest)) invalidOffice();
    if (!matchesTag(manifest, 'Override', a => a.PartName === '/' + path && a.ContentType === types[ext] + '.main+xml')) invalidOffice();
    if (!matchesTag(rels, 'Relationship', a => (a.Target === path || a.Target === '/' + path) &&
        (!a.TargetMode || a.TargetMode === 'Internal') && documentRelations.has(a.Type))) invalidOffice();
    readXml(entries.get(path), 24 * 1024 * 1024, root);
  } catch { invalidOffice(); }
}

function checkText(b) {
  if (!isUtf8(b)) throw new Error('文本文件请使用 UTF-8 编码');
  // Scan in chunks to avoid a second 50 MB string for large SQL exports.
  for (let i = 0; i < b.length; i += 65536) {
    if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(b.toString('latin1', i, i + 65536))) return false;
  }
  return !/^(?:%PDF-|<!doctype\s+html\b|<html\b|<svg\b|<script\b|<\?xml\b)/i.test(b.toString('utf8', 0, 4096).trimStart());
}

function matchesFormat(ext, b) {
  switch (ext) {
    case 'pdf':
      return /^%PDF-[12]\.\d\b/.test(b.toString('latin1', 0, 10)) && /%%EOF\s*$/.test(b.subarray(-1024).toString('latin1'));
    case 'png':
      return b.length >= 57 && has(b, 0, '\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') &&
        b.readUInt32BE(16) > 0 && b.readUInt32BE(20) > 0 && has(b, b.length - 12, '\x00\x00\x00\x00IEND\xaeB\x60\x82');
    case 'jpg': case 'jpeg':
      return b.length >= 32 && has(b, 0, '\xff\xd8\xff') && has(b, b.length - 2, '\xff\xd9') && b.includes('\xff\xda', 3, 'latin1');
    case 'webp':
      return b.length >= 26 && has(b, 0, 'RIFF') && b.readUInt32LE(4) + 8 === b.length && has(b, 8, 'WEBP') &&
        ['VP8 ', 'VP8L', 'VP8X'].includes(b.toString('latin1', 12, 16)) && b.readUInt32LE(16) + 20 <= b.length;
    case 'txt': case 'md': case 'sql': return checkText(b);
    default: checkOffice(b, ext); return true;
  }
}

// This verifies the download format, not the safety of the document's contents.
export function validateReviewFile(filename, buffer) {
  const result = checkName(filename);
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('请选择非空文件');
  if (buffer.length > MAX_REVIEW_BYTES) throw new Error('每份资料最多 50 MB');
  if (!matchesFormat(result.ext, buffer)) throw new Error('文件内容与扩展名不符，或文件已损坏');
  return result;
}
