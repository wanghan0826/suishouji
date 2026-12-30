// Input is an already verified offline workbook. Only its static JSON values are
// read here. The surrounding page and its scripts are never loaded or executed.
const lectures = [
  '', '计算机安全导论概述', '对称加密原理', '分组密码', '高级加密标准', '分组密码运行模式',
  '随机数与流密码', '公钥密码', '密钥交换与秘密共享', '数字签名与散列函数', '消息认证码',
  '密钥分配与认证', '公钥基础设施', '联合身份管理', '恶意软件', 'IP安全', '传输层安全',
  '防火墙', '入侵检测系统', '电子邮件安全（应用层安全）'
];

function check(condition) {
  if (!condition) throw new Error('离线题库格式不完整或与课程不匹配');
}
const positive = n => Number.isSafeInteger(n) && n > 0;
const text = s => typeof s === 'string' && s.length > 0;
const strings = values => Array.isArray(values) && values.every(v => typeof v === 'string');

// Both exporters write a single declaration line. Split it from the right so
// marker-like text in a question or SQL string never cuts the question short.
function readData(html, security) {
  const marker = /<script>\s*(?:'use strict';\s*)?const bank=/.exec(html);
  check(marker);
  const start = marker.index + marker[0].length;
  const end = html.indexOf('\n', start);
  check(end > start);
  const line = html.slice(start, end).trimEnd();
  const fields = security ? ['bank', 'imgs', 'figs'] : ['bank', 'topics', 'guides', 'imgs'];
  let stop = security ? line.length - 1 : line.lastIndexOf(',key=');
  check(stop > 0 && line[stop] === (security ? ';' : ','));
  const data = {};
  for (const name of fields.reverse()) {
    const separator = ',' + name + '=';
    const index = name === 'bank' ? 0 : line.lastIndexOf(separator, stop);
    check(index >= 0);
    const from = name === 'bank' ? 0 : index + separator.length;
    try { data[name] = JSON.parse(line.slice(from, stop)); }
    catch { throw new Error('离线题库数据无法解析'); }
    stop = index;
  }
  check(Array.isArray(data.bank) && data.bank.length);
  if (!security) check(strings(data.topics) && strings(data.guides));
  return data;
}

function addImages(images, prefix, source) {
  check(source && typeof source === 'object' && !Array.isArray(source));
  for (const [key, url] of Object.entries(source)) {
    check(/^[1-9]\d*-[1-9]\d*$/.test(key) && text(url));
    const header = /^data:(image\/(?:webp|png|jpeg));base64,/.exec(url);
    check(header);
    const encoded = url.slice(header[0].length);
    const bytes = Buffer.from(encoded, 'base64');
    // Node's decoder also accepts whitespace and truncated input by default.
    check(bytes.length && bytes.toString('base64') === encoded);
    images.set(prefix + key, {mime: header[1], bytes});
  }
}

// The reviewed graphics attachment contains a standalone JSON block. No code
// from the attachment is interpreted or included in the HTTP response.
function graphicsQuiz(html) {
  const marker = '<script id="graphicsData" type="application/json">';
  const start = html.indexOf(marker);
  const stop = html.indexOf('</script>', start + marker.length);
  check(start >= 0 && stop > start && html.lastIndexOf(marker) === start);
  const data = JSON.parse(html.slice(start + marker.length, stop));
  check(data.course === 'graphics' && Array.isArray(data.items) && data.items.length);
  const images = new Map();
  addImages(images, 'p-', data.imgs);
  const ids = new Set();
  const items = data.items.map(row => {
    const {id,topic,title,kind,q,answer,tip,ref,pages,options,correct} = row;
    check([id,topic,title,kind,q,tip,ref].every(text) && /^Q\d{3}$/.test(id) && !ids.has(id));
    ids.add(id);
    check(strings(answer) && answer.length && answer.every(text));
    check(strings(pages) && pages.length && pages.every(p=>images.has(p)));
    check(strings(options) && (kind === '单选题' ?
      options.length === 4 && new Set(options).size === 4 && options.every(text) &&
      Number.isInteger(correct) && correct >= 0 && correct < 4 :
      !options.length && correct === null));
    return {id,topic,title,kind,q,answer,tip,ref,pages,options,correct,
      figs:[],table:[],flow:[],tableBefore:false,figBefore:false};
  });
  return {items,images};
}

export function parseQuiz(course, html) {
  if (course === 'graphics' && text(html)) return graphicsQuiz(html);
  const security = course === 'security';
  check((security || course === 'database') && text(html));
  const {bank, topics, imgs, figs} = readData(html, security);
  const images = new Map();
  addImages(images, 'p-', imgs);
  if (security) addImages(images, 'f-', figs);

  const ids = new Set();
  const items = bank.map(row => {
    check(row && [row.kind, row.title, row.q].every(text));
    if (security) {
      check(text(row.id) && /^[QEGTS]\d+$/.test(row.id) && positive(row.n) && lectures[row.n]);
      check(Array.isArray(row.p) && row.p.every(positive) && Array.isArray(row.fig ?? []) && (row.fig ?? []).every(positive));
    } else {
      check(positive(row.id) && Number.isInteger(row.topic) && text(topics[row.topic]) && strings(row.pages));
    }
    const id = security ? row.id : 'Q' + String(row.id).padStart(3, '0');
    check(!ids.has(id));
    ids.add(id);
    const pages = security ? row.p.map(p => 'p-' + row.n + '-' + p) : row.pages.map(p => 'p-' + p);
    const figures = security ? (row.fig ?? []).map(p => 'f-' + row.n + '-' + p) : [];
    check(pages.length && [...pages, ...figures].every(key => images.has(key)));
    const answer = security ? row.a : [row.a]; // Keep SQL line breaks in a single answer block.
    const tip = security ? row.key : row.tip;
    const ref = security ? row.ref : row.src;
    const table = security ? row.tab ?? [] : [];
    const flow = security ? row.flow ?? [] : [];
    check(strings(answer) && answer.length && text(tip) && text(ref));
    check(Array.isArray(table) && table.every(strings) && strings(flow));
    return {
      id, topic: security ? '第' + row.n + '讲 · ' + lectures[row.n] : topics[row.topic],
      kind: row.kind, title: row.title, q: row.q, answer, tip, ref, pages, figs: figures,
      table, flow, tableBefore: security && row.pre === true, figBefore: security && row.pref === true
    };
  });
  return {items, images};
}
