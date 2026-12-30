import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createQuizService} from '../scripts/quiz-service.mjs';

const base = '/api/quizzes/security';
const page = base + '/images/p-1-2';
const figure = base + '/images/f-1-2';
const dbRoute = '/api/quizzes/database';
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const diagram = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const sources = JSON.stringify({'1-2':'data:image/png;base64,' + pixel});
const figures = JSON.stringify({'1-2':'data:image/png;base64,' + diagram});
const mock = {kind:'测试', title:'示例标题', q:'测试问题？'};
const card = {...mock, id:'G01', n:1, p:[2], fig:[2], pref:true, a:['测试答案'], key:'提示', ref:'第 1 讲 · P2'};
const dbCard = {...mock, id:1, topic:0, deck:1, page:2, pages:['1-2'], a:'数据库答案', tip:'提示', src:'示例 · P2'};
const graphicsBook = '<script id="graphicsData" type="application/json">' + JSON.stringify({
  course:'graphics',imgs:{'1-2':'data:image/png;base64,' + pixel},
  items:[{...mock,kind:'计算题',id:'Q001',topic:'投影',options:[],correct:null,answer:['计算过程'],
    tip:'提示',ref:'讲义 2 页',pages:['p-1-2']}]
}) + '</script>';
const workbooks = {
  graphics: graphicsBook,
  security: '<script>\nconst bank=' + JSON.stringify([card]) + ',imgs=' + sources +
    ',figs=' + figures + ';\nthrow Error("offline-only");\n</script>',
  database: "<script>\n'use strict';\nconst bank=" + JSON.stringify([dbCard]) +
    ',topics=["专题甲"],guides=["复习"],imgs=' + sources + ",key='test';\n</script>"
};

// Use raw HTTP to inspect HEAD, validators and the actual compressed bytes.
async function fixture(t) {
  const temp = path.resolve(tmpdir());
  const dir = await mkdtemp(path.join(temp, 'sj-quiz-service-'));
  const db = new DatabaseSync(':memory:');
  const server = createServer();
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    db.close();
    assert.equal(path.dirname(dir), temp);
    assert.ok(path.basename(dir).startsWith('sj-quiz-service-'));
    await rm(dir, {recursive:true, force:true, maxRetries:3});
  });

  db.exec("CREATE TABLE site_users(id INTEGER PRIMARY KEY, username TEXT, disabled INTEGER DEFAULT 0);" +
    "INSERT INTO site_users(id,username) VALUES (1,'sj_review'),(2,'peer');" +
    "CREATE TABLE review_materials(id INTEGER PRIMARY KEY, user_id INTEGER DEFAULT 1, hidden INTEGER DEFAULT 0, status TEXT DEFAULT 'approved'," +
    " course TEXT, category TEXT, filename TEXT, ext TEXT, digest TEXT, storage TEXT, size INTEGER);");
  const insert = db.prepare('INSERT INTO review_materials(course,category,filename,ext,digest,storage,size) VALUES(?,?,?,?,?,?,?)');
  const attachments = [];
  for (const [course, source] of Object.entries(workbooks)) {
    const storage = course + '.test';
    const pin = {course, quiz:true, category:'exercises', filename:course + '.html', ext:'html',
      sha256:createHash('sha256').update(source).digest('hex')};
    await writeFile(path.join(dir, storage), source);
    insert.run(course, pin.category, pin.filename, pin.ext, pin.sha256, storage, Buffer.byteLength(source));
    attachments.push(pin);
  }

  // A separate offline study guide must not replace the interactive bank.
  attachments.push({course:'graphics',quiz:false,category:'exercises',filename:'other.html',ext:'html',sha256:'other'});
  const quiz = createQuizService({db, dir, attachments});
  server.on('request', async (req, res) => {
    if (!await quiz(req, res, new URL(req.url, 'http://127.0.0.1'))) res.writeHead(404).end('fallthrough');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const {port} = server.address();
  async function call(route, headers = {}, method = 'GET') {
    const req = request({host:'127.0.0.1', port, path:route, headers, method, agent:false});
    const response = once(req, 'response');
    req.end();
    const [res] = await response;
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    return {status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks)};
  }
  return {call, db, dir};
}

test('quiz service returns JSON and separate images, with HEAD, gzip and format-specific validators', async t => {
  const {call} = await fixture(t);
  const raw = await call(base);
  assert.equal(raw.status, 200);
  assert.match(raw.headers['content-type'], /^application\/json/);
  assert.match(raw.headers['cache-control'], /must-revalidate/);
  assert.equal(raw.headers['x-content-type-options'], 'nosniff');
  assert.ok(raw.headers.etag);
  assert.doesNotMatch(raw.body.toString(), /offline-only|data:image|<script>|security\.test/);
  const {course, items} = JSON.parse(raw.body);
  assert.equal(course, 'security');
  assert.deepEqual(items.map(row => row.id), ['G01']);
  assert.deepEqual(items[0].answer, ['测试答案']);
  assert.deepEqual(items[0].pages, ['p-1-2']);
  assert.deepEqual(items[0].figs, ['f-1-2']);
  assert.equal(items[0].figBefore, true);
  const dbPayload = JSON.parse((await call(dbRoute)).body);
  assert.equal(dbPayload.course, 'database');
  assert.equal(dbPayload.items[0].id, 'Q001');
  assert.deepEqual(dbPayload.items[0].answer, ['数据库答案']);
  assert.equal((await call(dbRoute + '/images/f-1-2')).status, 404);

  const zipped = await call(base, {'Accept-Encoding':'br, gzip', 'If-None-Match':raw.headers.etag});
  assert.equal(zipped.status, 200);
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.match(zipped.headers.vary, /Accept-Encoding/i);
  assert.notEqual(zipped.headers.etag, raw.headers.etag);
  assert.deepEqual(gunzipSync(zipped.body), raw.body);
  const same = await call(base, {'Accept-Encoding':'gzip', 'If-None-Match':zipped.headers.etag});
  assert.equal(same.status, 304);
  assert.equal(same.body.length, 0);
  for (const [url, sample] of [[page, pixel], [figure, diagram]]) {
    const image = await call(url, {'Accept-Encoding':'gzip'});
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.equal(image.headers['cross-origin-resource-policy'], 'same-origin');
    assert.deepEqual(image.body, Buffer.from(sample, 'base64'));
    const head = await call(url, {}, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.equal(Number(head.headers['content-length']), image.body.length);
    assert.equal((await call(url, {'If-None-Match':image.headers.etag})).status, 304);
  }
});

test('hidden, disabled, unpinned and withdrawn records cannot reuse cached quizzes or images', async t => {
  const {call, db} = await fixture(t);
  for (const change of [
    "UPDATE review_materials SET status='pending' WHERE course='security'",
    "UPDATE review_materials SET status='rejected' WHERE course='security'",
    "UPDATE review_materials SET hidden=1 WHERE course='security'",
    'UPDATE site_users SET disabled=1 WHERE id=1',
    "UPDATE review_materials SET user_id=2 WHERE course='security'",
    "UPDATE review_materials SET category='other' WHERE course='security'",
    "UPDATE review_materials SET filename='other.html' WHERE course='security'",
    "UPDATE review_materials SET digest='wrong' WHERE course='security'",
    "DELETE FROM review_materials WHERE course='security'"
  ]) {
    for (const route of [base, page, figure]) {
      const response = await call(route);
      assert.equal(response.status, 200);
      const etag = response.headers.etag;
      db.exec('SAVEPOINT hide');
      db.exec(change);
      const denied = await call(route, {'If-None-Match':etag});
      assert.equal(denied.status, 404, change + ' / ' + route);
      assert.equal(denied.headers['cache-control'], 'no-store');
      assert.ok(JSON.parse(denied.body).error);
      assert.equal((await call(route, {}, 'HEAD')).status, 404);
      db.exec('ROLLBACK TO hide; RELEASE hide');
    }
  }
  assert.equal((await call(base)).status, 200);
});

test('quiz service refuses mismatched workbook bytes and retries after repair', async t => {
  const {call, db, dir} = await fixture(t);
  const file = path.join(dir, 'security.test');
  const changed = workbooks.security.replace('测试答案', '不同内容');
  assert.equal(Buffer.byteLength(changed), Buffer.byteLength(workbooks.security));
  await writeFile(file, changed);
  for (const url of [base, page]) {
    const response = await call(url);
    assert.equal(response.status, 503);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.doesNotMatch(response.body.toString(), /不同内容|security\.test/);
  }
  assert.equal((await call(dbRoute)).status, 200);
  await writeFile(file, workbooks.security);
  assert.equal((await call(base)).status, 200);
  // A replacement row's storage must be checked rather than serving the old object.
  await writeFile(path.join(dir, 'replacement.test'), changed);
  db.exec("UPDATE review_materials SET storage='replacement.test' WHERE course='security'");
  assert.equal((await call(figure)).status, 503);
});

test('quiz service rejects unknown resources and write requests, leaving other routes alone', async t => {
  const {call} = await fixture(t);
  for (const route of ['/api/quizzes/other', base + '/images/p-1-1000', base + '/images/p-1-99',
    base + '/images/p-1-2.png', base + '/images/z-1-2', base + '/extra']) {
    assert.equal((await call(route)).status, 404, route);
  }
  for (const method of ['POST', 'DELETE']) assert.equal((await call(base, {}, method)).status, 405);
  assert.equal((await call('/api/elsewhere')).body.toString(), 'fallthrough');
});

test('graphics serves only the designated workbook and honors moderation on images and JSON', async t => {
  const {call,db}=await fixture(t);
  const url='/api/quizzes/graphics';
  const data=await call(url);
  assert.equal(data.status,200);
  assert.deepEqual(JSON.parse(data.body).items[0].answer,['计算过程']);
  assert.equal((await call(url+'/images/p-1-2')).status,200);
  db.exec("UPDATE review_materials SET hidden=1 WHERE course='graphics'");
  assert.equal((await call(url)).status,404);
  assert.equal((await call(url+'/images/p-1-2')).status,404);
});
