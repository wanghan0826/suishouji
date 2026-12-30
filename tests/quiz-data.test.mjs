import test from 'node:test';
import assert from 'node:assert/strict';
import {parseQuiz} from '../scripts/quiz-data.mjs';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const sourcePages = {'5-7': png, '5-9': png};
const card = {
  id: 'S051', n: 5, p: [9, 7], ref: '第 5 讲 · P9、P7',
  title: '提示词', kind: '简答改练', q: '保留引号 "、逗号 ,imgs= 和换行\n再回答。',
  a: ['解释', '举例'], key: '提示词'
};
function security(bank, imgs = sourcePages, figures = {}) {
  return '<script>\nconst bank=' + JSON.stringify(bank) + ',imgs=' + JSON.stringify(imgs) +
    ',figs=' + JSON.stringify(figures) + ';\n</script>';
}

test('security keeps original IDs, answers and page order and separates figures from source pages', () => {
  const table = [['项目', '次数'], ['操作', '2']];
  const diagram = {...card, id:'G01', kind:'原图改练', fig:[7, 9], tab:table, pre:true, pref:true, flow:['甲 → 乙', '乙 → 丙']};
  const {items, images} = parseQuiz('security', security([card, diagram], sourcePages, sourcePages));
  assert.deepEqual(items[0], {
    id:card.id, topic:'第5讲 · 分组密码运行模式', kind:card.kind, title:card.title, q:card.q, answer:card.a,
    tip:card.key, ref:card.ref, pages:['p-5-9','p-5-7'], figs:[], table:[], flow:[], tableBefore:false, figBefore:false
  });
  assert.equal(items.length, 2);
  assert.deepEqual(items[1].figs, ['f-5-7','f-5-9']);
  assert.deepEqual(items[1].table, table);
  assert.deepEqual(items[1].flow, diagram.flow);
  assert.ok(items[1].tableBefore && items[1].figBefore);
  assert.equal(images.size, 4);
  assert.deepEqual(images.get('p-5-7'), {mime:'image/png', bytes:Buffer.from(png.split(',')[1], 'base64')});
  assert.deepEqual(images.get('p-5-7'), images.get('f-5-7'));
});

test('database IDs are padded, topics follow the original array, and SQL keeps line breaks', () => {
  const db = {id:1, deck:5, page:7, pages:['5-7','5-9'], topic:1, kind:'知识自测', title:'查询',
    q:'如何列出所有记录？', a:'SELECT *\nFROM Test;', tip:'注意分号。', src:'示例 · P7'};
  const input = "<script>\r\n'use strict';\r\nconst bank=" + JSON.stringify([db]) +
    ',topics=["概述","查询语句"],guides=["甲","乙"],imgs=' + JSON.stringify(sourcePages) + ",key='demo';\r\n</script>";
  const {items, images} = parseQuiz('database', input);
  assert.deepEqual(items, [{
    id:'Q001', topic:'查询语句', kind:db.kind, title:db.title, q:db.q, answer:[db.a], tip:db.tip,
    ref:db.src, pages:['p-5-7','p-5-9'], figs:[], table:[], flow:[], tableBefore:false, figBefore:false
  }]);
  assert.equal(images.size, 2);
  assert.throws(() => parseQuiz('security', input));
});

test('only static JSON is accepted and surrounding code never runs', () => {
  const good = security([card]);
  const js = 'globalThis.quizTestExecuted = true';
  try {
    const decorated = good.replace('</script>', js + ';\n</script>');
    assert.equal(parseQuiz('security', decorated).items.length, 1);
    const expression = good.replace(JSON.stringify([card]), '(' + js + ',' + JSON.stringify([card]) + ')');
    assert.throws(() => parseQuiz('security', expression));
    assert.equal(globalThis.quizTestExecuted, undefined);
  } finally {
    delete globalThis.quizTestExecuted;
  }
});

test('malformed, mismatched or incomplete quiz resources are rejected', () => {
  assert.throws(() => parseQuiz('other', security([card])));
  assert.throws(() => parseQuiz('security', '<html></html>'));
  assert.throws(() => parseQuiz('security', security([card, card])));
  assert.throws(() => parseQuiz('security', security([card], {'5-7':png})));
  assert.throws(() => parseQuiz('security', security([{...card, fig:[7]}])));
  for (const url of ['data:text/html;base64,PA==', 'data:image/svg+xml;base64,PA==', 'data:image/png;base64,***']) {
    assert.throws(() => parseQuiz('security', security([card], {...sourcePages, '5-9': url})));
  }
});

test('graphics questions keep the answer index, explanatory steps and source page together', () => {
  const item = {id:'Q041',kind:'单选题',title:'题目',topic:'相机',q:'问题',answer:['结论','步骤'],tip:'提示',
    options:['甲','乙','丙','丁'],correct:0,ref:'讲义 7 页',pages:['p-5-7']};
  const workbook = (items,course='graphics') => '<script id="graphicsData" type="application/json">' +
    JSON.stringify({course,items,imgs:sourcePages}) + '</script><script>throw Error()</script>';
  const question = {...item,id:'Q042',kind:'计算题',correct:null,options:[]};
  const {items,images} = parseQuiz('graphics',workbook([item,question]));
  assert.equal(items[0].correct,0);
  assert.deepEqual(items[0].options,item.options);
  assert.deepEqual(items[1].answer,item.answer);
  assert.ok(images.has('p-5-7'));
  for (const change of [{correct:4},{correct:-1},{pages:['p-1-42']},{options:['甲','乙','丙','甲']},
      {answer:[]},{title:''},{kind:'计算题'},{id:'bad'}]) {
    assert.throws(()=>parseQuiz('graphics',workbook([{...item,...change}])));
  }
  assert.throws(()=>parseQuiz('graphics',workbook([item,item])));
  assert.throws(()=>parseQuiz('graphics',workbook([item],'security')));
  assert.throws(()=>parseQuiz('graphics',security([card])));
});
