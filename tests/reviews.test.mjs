import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function fixture(t) {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const {port} = probe.address();
  await new Promise(resolve => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const temp = path.resolve(os.tmpdir());
  const data = await fs.mkdtemp(path.join(temp, 'sj-reviews-'));
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: {...process.env, DATA_DIR: data, SITE_ORIGIN: origin, PORT: String(port),
      HOST: '127.0.0.1', EXTRA_PORTS: '', TRUST_PROXY: '0'},
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', chunk => logs += chunk);
  child.stderr.on('data', chunk => logs += chunk);
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
    assert.equal(path.dirname(data), temp);
    assert.ok(path.basename(data).startsWith('sj-reviews-'));
    await fs.rm(data, {recursive: true, force: true, maxRetries: 3});
  });

  function request(route, {session, method = 'GET', body} = {}) {
    const headers = {};
    if (method !== 'GET') headers.Origin = origin;
    if (session) {
      headers.Cookie = session.cookie;
      headers['X-SJ-CSRF'] = session.csrf;
    }
    if (body !== undefined && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(origin + route, {method, headers, body, redirect: 'error'});
  }

  let ready = false;
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    try {
      const probeResponse = await request('/api/topic');
      await probeResponse.text();
      if (probeResponse.ok) { ready = true; break; }
    } catch { /* The server may still be opening its database. */ }
    await delay(50);
  }
  assert.ok(ready, logs);

  async function auth(username, action = 'register') {
    const response = await request('/api/auth/' + action, {
      method: 'POST', body: {username, password: 'User_pw_42', accept: true}
    });
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    return {username, csrf: payload.csrf, cookie: response.headers.get('set-cookie').split(';')[0]};
  }

  async function list(course, filters = {}, session) {
    const params = new URLSearchParams({course, q: '', category: '', page: '1', ...filters});
    const response = await request('/api/reviews?' + params, {session});
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.page, 1);
    assert.ok(result.pageSize > 0);
    assert.equal(result.items.length, Math.min(result.total, result.pageSize));
    for (const item of result.items) assert.equal(item.course, course);
    return result;
  }

  function submit(session, record) {
    const form = new FormData();
    for (const field of ['course', 'title', 'description', 'category']) form.set(field, record[field]);
    if (record.filename) form.set('file', new Blob([record.text], {type: 'text/plain'}), record.filename);
    return request('/api/reviews', {method: 'POST', session, body: form});
  }

  async function upload(session, record) {
    const response = await submit(session, record);
    const payload = await response.json();
    assert.ok([200, 201].includes(response.status), JSON.stringify(payload));
    const {item} = payload;
    assert.ok(item.id != null && item.createdAt);
    for (const key of ['course', 'title', 'description', 'category', 'filename']) {
      assert.equal(item[key], record[key], key);
    }
    assert.match(item.ext, /^\.?txt$/i);
    assert.equal(item.size, Buffer.byteLength(record.text));
    assert.equal(item.author?.username ?? item.author, session.username);
    assert.equal(item.downloads, 0);
    assert.equal(item.canDelete, true);
    return item.id;
  }

  return {request, auth, list, submit, upload};
}

const notes = {
  course: 'security', title: '期末复习之分组模式', description: '第5讲笔记',
  category: 'notes', filename: '期末笔记.txt', text: '分组密码运行模式\n逐题复习，检查图中标记。\n'
};

test('review pages and downloads are public, but uploads and deletion track the signed-in author', async t => {
  const {request, auth, list, upload} = await fixture(t);
  for (const course of ['security', 'database']) {
    const page = await request('/review/' + course);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /^text\/html\b/i);
    const html=await page.text();
    assert.match(html, /<html\b/i);
    assert.ok(html.includes('data-course="'+course+'"'));
    assert.ok(html.includes('href="/review/'+course+'" aria-current="page"'));
    assert.ok(html.includes('<title>'+(course==='security'?'计算机安全导论':'数据库系统')+'复习资料'));
    assert.doesNotMatch(html, /{{\w+}}/);
    assert.equal((await list(course)).total, 0);
  }

  const owner = await auth('review_owner');
  const reader = await auth('review_peer');
  const id = await upload(owner, notes);
  const exerciseId = await upload(reader, {...notes, title: '消息认证练习', description: '第10讲自测',
    category: 'exercises', filename: '练习.txt', text: '消息认证的作用是什么？'});
  // The two courses deliberately share a filename, title prefix and category.
  const dbNotes = {...notes, course: 'database', title: '期末复习之事务', description: '数据库笔记',
    text: '事务与并发控制\n'};
  const dbId = await upload(await auth('review_db'), dbNotes);

  const all = await list('security');
  assert.equal(all.total, 2);
  assert.ok(all.items.every(item => item.canDelete === false));
  assert.deepEqual((await list('database', {q: '期末复习', category: 'notes'})).items.map(x => x.id), [dbId]);
  assert.deepEqual((await list('security', {q: '期末复习'})).items.map(x => x.id), [id]);
  assert.deepEqual((await list('security', {category: 'exercises'})).items.map(x => x.id), [exerciseId]);
  assert.equal((await list('security', {q: '消息认证', category: 'notes'})).total, 0);
  const byTitle = async session => (await list('security', {q: '分组模式'}, session)).items[0];
  assert.equal((await byTitle(owner)).canDelete, true);
  assert.equal((await byTitle(reader)).canDelete, false);

  const route = '/api/reviews/' + encodeURIComponent(id);
  for (const session of [undefined, reader]) {
    const denied = await request(route, {method: 'DELETE', session});
    assert.ok([401, 403, 404].includes(denied.status), 'non-owner DELETE ' + denied.status);
  }
  const download = await request(route + '/download');
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /^attachment\b.*\bfilename\*?=/i);
  assert.match(download.headers.get('content-type'), /^(text\/plain|application\/octet-stream)\b/i);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(notes.text));
  assert.equal((await byTitle()).downloads, 1);
  assert.equal((await list('database')).items[0].downloads, 0);

  const again = await auth(owner.username, 'login');
  assert.ok((await request(route, {method: 'DELETE', session: again})).ok);
  assert.equal((await list('security')).total, 1);
  assert.equal((await list('security', {q: '分组模式'})).total, 0);
  assert.ok([404, 410].includes((await request(route + '/download')).status));
  const remaining = await request('/api/reviews/' + encodeURIComponent(dbId) + '/download');
  assert.equal(remaining.status, 200);
  assert.equal(await remaining.text(), dbNotes.text);
});

test('review uploads reject anonymous writes, invalid forms and unsupported files without publishing them', async t => {
  const {auth, submit, list} = await fixture(t);
  assert.ok([401, 403].includes((await submit(undefined, notes)).status));
  const owner = await auth('review_editor');
  assert.equal((await submit({...owner, csrf: 'invalid'}, notes)).status, 403);
  for (const change of [
    {course: 'unknown'}, {category: 'unknown'}, {filename: ''}, {filename: '笔记.exe'}
  ]) {
    const response = await submit(owner, {...notes, ...change});
    assert.ok([400, 415, 422].includes(response.status), JSON.stringify(change) + ' returned ' + response.status);
  }
  for (const course of ['security', 'database']) assert.equal((await list(course)).total, 0);
});

test('course lists paginate, filter by current author and order by download count without leaking storage details', async t => {
  const {request, auth, list, submit, upload} = await fixture(t);
  const owner = await auth('lib_owner');
  const peer = await auth('lib_peer');
  const oldest = await upload(owner, notes);
  assert.equal((await submit(owner, notes)).status,409);
  for (let i=0; i<12; i++) await upload(peer, {...notes, title:'第'+i+'条', text:'章节练习 '+i});
  const first = await list('security');
  assert.equal(first.total,13);
  assert.equal(first.items.length,12);
  assert.ok(first.items.every(it=>!('storage' in it || 'user_id' in it || 'digest' in it)));
  const second = await (await request('/api/reviews?course=security&page=2')).json();
  assert.deepEqual(second.items.map(it=>it.id),[oldest]);
  assert.equal((await request('/api/reviews?course=security&mine=1')).status,401);
  assert.deepEqual((await list('security',{mine:'1'},owner)).items.map(it=>it.id),[oldest]);
  const url = '/api/reviews/'+oldest+'/download';
  const headers = await request(url,{method:'HEAD'});
  assert.equal(headers.headers.get('x-content-type-options'),'nosniff');
  assert.equal((await list('security',{mine:'1'},owner)).items[0].downloads,0);
  await (await request(url)).arrayBuffer();
  assert.equal((await list('security',{sort:'downloads'})).items[0].id,oldest);
  assert.equal((await request('/api/reviews?course=security&page=-1')).status,400);
});
