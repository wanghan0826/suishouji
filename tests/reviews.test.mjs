import {createAccount} from '../admin-service.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const chunkSize = 768 * 1024;

// The client can read Content-Length bytes before the server handles the
// response's finish event. Wait for that write, then check sorting separately.
async function waitForDownload(getItem) {
  const deadline = Date.now() + 2000;
  let item = await getItem();
  while (item.downloads === 0 && Date.now() < deadline) {
    await delay(25);
    item = await getItem();
  }
  assert.equal(item.downloads, 1);
}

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

  function request(route, {session, method = 'GET', body, headers = {}} = {}) {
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
    if (course!=='all') for (const item of result.items) assert.equal(item.course, course);
    return result;
  }

  function submit(session, record, headers) {
    const form = new FormData();
    for (const field of ['course', 'title', 'description', 'category']) form.set(field, record[field]);
    for (const key of ['courseName','body','resubmit','status']) if (key in record) form.set(key,record[key]);
    if (record.filename) form.set('file', new Blob([record.text], {type: record.type || 'text/plain'}), record.filename);
    return request('/api/reviews', {method: 'POST', session, body: form, headers});
  }

  function chunk(session, record, id, start, total = record.text.length) {
    const part = record.text.subarray(start, start + chunkSize);
    return submit(session, {...record, text: part}, {
      'X-Review-Id': id,
      'Content-Range': 'bytes ' + start + '-' + (start + part.length - 1) + '/' + total
    });
  }

  let adminHeaders;
  async function moderate(id, action='approve', reason='') {
    if(!adminHeaders) {
      const password=randomUUID();
      await fs.writeFile(path.join(data,'admin-auth.json'),JSON.stringify(await createAccount(password)));
      const login=await request('/api/admin/login',{method:'POST',body:{username:'admin',password}});
      assert.equal(login.status,200);
      adminHeaders={Cookie:login.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':(await login.json()).csrf};
    }
    const res=await request('/api/admin/reviews/'+id+'/'+action,{method:'POST',headers:{...adminHeaders},body:{reason}});
    assert.equal(res.status,200,await res.text());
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
    assert.equal(item.status,'pending');
    await moderate(item.id);
    return item.id;
  }

  return {request, auth, list, submit, upload, chunk, moderate};
}

const courses = {security: '计算机安全导论', database: '数据库系统', cognition: '脑与认知科学', graphics: '计算机图形学'};
const notes = {
  course: 'security', title: '期末复习之分组模式', description: '第5讲笔记',
  category: 'notes', filename: '期末笔记.txt', text: '分组密码运行模式\n逐题复习，检查图中标记。\n'
};

test('review pages and downloads are public, but uploads and deletion track the signed-in author', async t => {
  const {request, auth, list, upload} = await fixture(t);
  for (const [course, name] of Object.entries(courses)) {
    const page = await request('/review/' + course);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /^text\/html\b/i);
    const html=await page.text();
    assert.match(html, /<html\b/i);
    assert.ok(html.includes('data-course="'+course+'"'));
    assert.ok(html.includes('href="/review/'+course+'" aria-current="page"'));
    assert.ok(html.includes('<title>'+name+'复习资料'));
    const route = '/review/' + course + '/quiz';
    if (['security','database','graphics'].includes(course)) {
      assert.ok(html.includes('id="onlineQuiz" href="' + route + '"'));
      const quiz = await request(route);
      assert.equal(quiz.status, 200);
      assert.match(quiz.headers.get('content-security-policy'), /script-src 'self'/);
      const rendered = await quiz.text();
      const ids = Array.from(rendered.matchAll(/\bid="([^"]+)"/g), m => m[1]);
      assert.equal(new Set(ids).size, ids.length, 'avoid duplicate quiz controls and icon ids');
      assert.ok(ids.includes('shuffle'));
      assert.ok(rendered.includes('data-course="' + course + '"'));
      assert.ok(rendered.includes('href="' + route + '" aria-current="page"'));
      assert.ok(rendered.includes('href="/review/' + course + '"'));
      assert.doesNotMatch(rendered, /{{\w+}}/);
      assert.equal((await request('/api/quizzes/' + course)).status, 404);
    } else {
      assert.ok(!html.includes('href="' + route + '"'));
      assert.equal((await request(route)).status, 404);
    }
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
  await waitForDownload(() => byTitle());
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

test('cognition PDF notes are listed only in their course and download byte-for-byte', async t => {
  const {request, auth, list, submit, moderate} = await fixture(t);
  const pdf = {
    course: 'cognition', category: 'notes', title: '脑与认知科学期末复习', description: '考点与例题',
    filename: '脑与认知科学.pdf', type: 'application/pdf',
    text: Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')
  };
  const response = await submit(await auth('review_cognition'), pdf);
  assert.equal(response.status, 201);
  const {item} = await response.json();
  assert.equal(item.course, pdf.course);
  assert.equal(item.ext, 'pdf');
  assert.equal((await list(pdf.course)).total,0);
  await moderate(item.id);
  const results = await list(pdf.course, {q: '脑与认知科学', category: pdf.category});
  assert.deepEqual(results.items.map(row => row.id), [item.id]);
  assert.equal(results.items[0].filename, pdf.filename);
  assert.equal(results.items[0].size, pdf.text.length);
  for (const course of ['security', 'database', 'graphics']) assert.equal((await list(course)).total, 0);
  const download = await request('/api/reviews/' + item.id + '/download');
  assert.equal(download.status, 200);
  assert.ok(download.headers.get('content-disposition').includes(encodeURIComponent(pdf.filename)));
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf.text);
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
  for (const course of Object.keys(courses)) assert.equal((await list(course)).total, 0);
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
  await waitForDownload(async () => (await list('security',{mine:'1'},owner)).items[0]);
  assert.equal((await list('security',{sort:'downloads'})).items[0].id,oldest);
  assert.equal((await request('/api/reviews?course=security&page=-1')).status,400);
});

test('graphics library is separate and only accepts the reviewed interactive file', async t => {
  const {auth, submit, list, upload, request}=await fixture(t);
  const publisher=await auth('sj_review');
  const entry={...notes,course:'graphics',title:'变换与投影',text:'视图矩阵'};
  const id=await upload(publisher,entry);
  assert.deepEqual((await list('graphics',{category:'notes'})).items.map(x=>x.id),[id]);
  assert.equal((await list('security')).total,0);
  assert.equal((await list('database')).total,0);
  assert.equal((await list('cognition')).total,0);
  const res=await submit(publisher,{...entry,category:'exercises',filename:'计算机图形学-12小时学习与模拟.html',text:'<html>other</html>'});
  assert.equal(res.status,400);
  for (const filename of ['计算机图形学-分章练习120题.html','计算机图形学-做题找重点.html','计算机图形学-20道简答题自测.html']) {
    const unapproved=await submit(publisher,{...entry,category:'exercises',filename,text:'<html>other</html>'});
    assert.equal(unapproved.status,400);
  }
  for (const path of ['/', '/plaza', '/review/security', '/review/database', '/review/cognition']) {
    assert.match(await (await request(path)).text(), /href="\/review\/graphics"/);
  }
});

test('a publisher cannot replace a pinned database file by reusing its name', async t => {
  const {auth,submit,list}=await fixture(t);
  const user=await auth('sj_review');
  for(const [category,filename] of [['exercises','数据库系统-离线刷题.html'],['slides','5 mysql executable objects.ppt']]){
    const res=await submit(user,{...notes,course:'database',category,filename});
    assert.equal(res.status,400);
  }
  assert.equal((await list('database')).total,0);
});

test('multipart review chunks are private until the owner completes a byte-exact upload in order', async t => {
  const {request, auth, list, chunk, moderate} = await fixture(t);
  const owner = await auth('chunk_author');
  const other = await auth('chunk_peer');
  const id = randomUUID();
  // Both boundaries fall inside UTF-8 characters. Each part is binary, even for a .txt file.
  const bytes = Buffer.from('1' + '资'.repeat(chunkSize / 3) + '料'.repeat(chunkSize / 3) + '整理完毕。\n');
  const record = {...notes, filename: '期末复习资料汇总.txt', text: bytes};
  const send = (session, index) => chunk(session, record, id, index * chunkSize);

  assert.equal((await send(undefined, 0)).status, 401);
  assert.equal((await send({...owner, csrf: 'invalid'}, 0)).status, 403);
  const first = await send(owner, 0);
  assert.equal(first.status, 202);
  assert.equal((await first.json()).received, chunkSize);
  assert.equal((await list(record.course)).total, 0);

  assert.equal((await send(undefined, 1)).status, 401);
  assert.equal((await send({...owner, csrf: 'invalid'}, 1)).status, 403);
  assert.ok([400, 403, 404, 409].includes((await send(other, 1)).status), 'another account cannot append');
  assert.ok([400, 409, 416].includes((await send(owner, 2)).status), 'the final chunk cannot skip a missing chunk');
  assert.equal((await chunk(owner, {...record, course: 'database'}, id, chunkSize)).status, 409);
  assert.equal((await chunk(owner, record, randomUUID(), chunkSize)).status, 409);
  assert.equal((await list('database')).total, 0);
  assert.equal((await list(record.course)).total, 0);

  const second = await send(owner, 1);
  assert.equal(second.status, 202);
  assert.equal((await second.json()).received, 2 * chunkSize);
  assert.equal((await list(record.course)).total, 0);
  const final = await send(owner, 2);
  assert.equal(final.status, 201);
  const {item} = await final.json();
  assert.equal(item.size, bytes.length);
  assert.equal(item.author, owner.username);
  for (const key of ['filename', 'course', 'category', 'title', 'description']) assert.equal(item[key], record[key]);
  assert.equal((await list(record.course)).total,0);
  await moderate(item.id);
  assert.deepEqual((await list(record.course)).items.map(row => row.id), [item.id]);
  const file = await request('/api/reviews/' + item.id + '/download');
  assert.equal(file.status, 200);
  assert.ok(file.headers.get('content-disposition').includes(encodeURIComponent(record.filename)));
  assert.ok(bytes.equals(Buffer.from(await file.arrayBuffer())), 'download must match every uploaded byte');
});

test('chunked uploads enforce the total size limit and reject unauthorized HTML before publication', async t => {
  const {auth, chunk, list} = await fixture(t);
  const user = await auth('chunk_editor');
  const large = {...notes, text: Buffer.alloc(chunkSize, 65)};
  const overLimit = await chunk(user, large, randomUUID(), 0, 50 * 1024 * 1024 + 1);
  assert.equal(overLimit.status, 413);

  const short = {...large, text: large.text.subarray(1)};
  assert.equal((await chunk(user, short, randomUUID(), 0, 2 * chunkSize)).status, 400);

  // An unapproved HTML file stays unsupported even if it shares the approved workbook's name.
  const html = Buffer.from('<!doctype html><html><body>' + '复习'.repeat(chunkSize / 4) + '</body></html>');
  for (const filename of ['自制页面.html', '计算机安全导论-离线刷题.html', '网页内容.txt']) {
    const id = randomUUID();
    const record = {...notes, filename, text: html, type: filename.endsWith('.html') ? 'text/html' : 'text/plain'};
    let response = await chunk(user, record, id, 0);
    if (response.status === 202) {
      assert.equal((await response.json()).received, chunkSize);
      response = await chunk(user, record, id, chunkSize);
    }
    assert.ok([400, 403, 415, 422].includes(response.status), filename + ' returned ' + response.status);
  }
  assert.equal((await list(notes.course)).total, 0);
});

test('custom subjects and typed notes stay private through rejection, revision and moderation', async t => {
  const {request,auth,list,submit,moderate}=await fixture(t);
  const owner=await auth('review_student'), peer=await auth('review_other');
  const record={course:'new',courseName:'高数',title:'导数公式',category:'notes',description:'第一章',body:'导数\n示例: x² → 2x'};
  const catalog=async()=> (await (await request('/api/reviews/courses')).json()).courses;
  assert.equal((await request('/review')).status,200);
  for(const input of [{courseName:'<script>'},{courseName:'  '},{courseName:'数'.repeat(31)},{body:'  '},{body:'字'.repeat(20001)},{status:'approved'}]){
    assert.equal((await submit(owner,{...record,...input})).status,400);
  }
  const {item}=await (await submit(owner,record)).json();
  assert.equal(item.isNote,true);
  assert.match(item.course,/^c-[a-f0-9]{16}$/);
  assert.equal(item.courseName,'高等数学');
  assert.equal(item.status,'pending');
  const route='/api/reviews/'+item.id;
  assert.equal((await list('all')).total,0);
  assert.equal((await list('all',{mine:'1'},peer)).total,0);
  assert.equal((await catalog()).length,4);
  assert.equal((await request('/review/'+item.course)).status,404);
  for(const session of [undefined,peer]) for(const suffix of ['/download','/text']) {
    assert.equal((await request(route+suffix,{session})).status,404);
  }
  assert.equal((await request(route+'/download',{session:owner})).status,404);
  assert.equal((await (await request(route+'/text',{session:owner})).json()).text,record.body);
  await moderate(item.id,'reject','请补充例题');
  assert.equal((await list('all',{mine:'1'},owner)).items[0].reason,'请补充例题');
  const revision={...record,body:'x³ → 3x²',resubmit:item.id};
  assert.equal((await submit(peer,revision)).status,409);
  const updated=(await (await submit(owner,revision)).json()).item;
  assert.notEqual(updated.id,item.id);
  assert.equal(updated.status,'pending');
  assert.equal((await request(route+'/text',{session:owner})).status,404);
  assert.equal((await list('all')).total,0);
  await moderate(updated.id);
  assert.equal((await submit(owner,{...revision,resubmit:updated.id})).status,409);
  assert.equal((await list('all',{q:'高数'})).items[0].id,updated.id);
  assert.equal((await list('all',{q:'高等数学'})).items[0].id,updated.id);
  assert.equal((await list('all',{q:'计算机图形学'})).total,0);
  assert.equal((await list(updated.course)).total,1);
  assert.equal((await request('/review/'+updated.course)).status,200);
  assert.equal((await request('/review/'+updated.course+'/quiz')).status,404);
  assert.equal((await catalog()).at(-1).count,1);
  const link='/api/reviews/'+updated.id;
  assert.equal((await (await request(link+'/text')).json()).text,revision.body);
  assert.equal(await (await request(link+'/download')).text(),revision.body);
  const other=(await (await submit(peer,{...record,courseName:'高等数学'})).json()).item;
  assert.equal(other.course,updated.course);
  assert.equal((await catalog()).at(-1).count,1);
  await moderate(updated.id,'archive');
  assert.equal((await catalog()).length,4);
  assert.equal((await request('/review/'+updated.course)).status,404);
  assert.equal((await request(link+'/text')).status,404);
  assert.equal((await list('all',{mine:'1'},owner)).items[0].status,'archived');
  await moderate(updated.id,'restore');
  assert.equal((await catalog()).at(-1).count,1);
});

test('multipart custom subject is fixed across chunks and returned files can be revised without another upload',async t=>{
  const {auth,request,chunk,submit,moderate,list}=await fixture(t);
  const learner=await auth('revision_test'),id=randomUUID();
  const record={...notes,course:'new',courseName:'数据结构',text:Buffer.alloc(chunkSize+123,65)};
  assert.equal((await chunk(learner,record,id,0)).status,202);
  assert.equal((await chunk(learner,{...record,courseName:'算法设计'},id,chunkSize)).status,409);
  const {item}=await (await chunk(learner,record,id,chunkSize)).json();
  await moderate(item.id,'reject','请改标题');
  const {item:rev}=await (await submit(learner,{...record,filename:'',title:'栈与队列',resubmit:item.id})).json();
  assert.equal(rev.status,'pending');
  assert.equal((await list('all')).total,0);
  await moderate(rev.id);
  const url='/api/reviews/'+rev.id;
  assert.equal((await request(url+'/text')).status,400);
  assert.deepEqual(Buffer.from(await (await request(url+'/download')).arrayBuffer()),record.text);
});

test('one-time migration preserves the library and archive without approving pending rows after restart',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {createReviews}=await import('../scripts/reviews.mjs');
  const db=new DatabaseSync(':memory:');
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'sj-review-migrate-'));
  t.after(async()=>{
    db.close();
    assert.ok(path.basename(dataDir).startsWith('sj-review-migrate-'));
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  db.exec("CREATE TABLE site_users(id INTEGER PRIMARY KEY,username TEXT,disabled INTEGER);"+
    "INSERT INTO site_users VALUES (1,'student',0);"+
    "CREATE TABLE review_materials(id INTEGER PRIMARY KEY,user_id INTEGER,course TEXT,category TEXT,filename TEXT,ext TEXT,digest TEXT,storage TEXT,size INTEGER,hidden INTEGER,created_at INTEGER);"+
    "INSERT INTO review_materials VALUES (1,1,'security','notes','a.txt','txt','abc','aaa',1,0,1),(2,1,'database','notes','b.txt','txt','bcd','bbb',1,1,2)");
  const opts={db,dataDir,users:{},limited:()=>false};
  await createReviews(opts);
  db.exec("INSERT INTO review_materials(id,user_id,course,hidden) VALUES(3,1,'graphics',0)");
  await createReviews(opts);
  const rows=db.prepare('SELECT hidden,status FROM review_materials ORDER BY id').all();
  assert.deepEqual(rows.map(r=>[r.hidden,r.status]),[[0,'approved'],[1,'approved'],[0,'pending']]);
});

test('short answer paper links in listings and previews require both approved, pinned materials',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {createReviews}=await import('../scripts/reviews.mjs');
  const db=new DatabaseSync(':memory:');
  const dataDir=await fs.mkdtemp(path.join(path.resolve(os.tmpdir()),'sj-review-short-'));
  t.after(async()=>{
    db.close();
    assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));
    assert.ok(path.basename(dataDir).startsWith('sj-review-short-'));
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  db.exec("CREATE TABLE site_users(id INTEGER PRIMARY KEY,username TEXT,disabled INTEGER);"+
    "INSERT INTO site_users VALUES (1,'sj_review',0)");
  const reviews=await createReviews({db,dataDir,users:{currentUser:()=>({id:1})}});
  const insert=db.prepare('INSERT INTO review_materials(user_id,course,category,title,description,filename,ext,size,storage,digest,created_at,status) '+
    "VALUES(1,'graphics','exercises','20题','简答题',?,?,1,?,?,1,?)");
  insert.run('计算机图形学-20道简答题与参考答案.pdf','pdf','paper','fd4de776c5c48a0b0a5c0d0145c43f999bd640e0329a1c799a3a02311e9aeb01','approved');
  insert.run('计算机图形学-20道简答题自测.html','html','book','82cba889b8f5c6e97fbf928103db06c7252ab66e77e927b4e934917614f28e13','pending');
  async function get(url) {
    let data;
    await reviews.handle({method:'GET'},{
      writeHead(status){assert.equal(status,200);},end(body){data=JSON.parse(body);}
    },new URL('/api/reviews'+url,'http://localhost'));
    return data;
  }
  const pathToQuiz='/review/graphics/short';
  async function links(expected) {
    assert.equal((await get('/1/info')).item.companionPath,expected);
    for (const mine of [0,1]) {
      const {items}=await get('?course=graphics&mine='+mine);
      assert.equal(items.find(x=>x.id===1).companionPath,expected);
    }
  }
  await links(undefined);
  assert.equal((await get('?mine=1')).items[0].onlineQuiz,false);
  db.exec("UPDATE review_materials SET status='approved' WHERE id=2");
  await links(pathToQuiz);
  assert.equal((await get('/2/info')).item.quizPath,pathToQuiz);
  for (const change of ["hidden=1 WHERE id=2","digest='wrong' WHERE id=2","digest='wrong' WHERE id=1"]) {
    db.exec('SAVEPOINT change; UPDATE review_materials SET '+change);
    await links(undefined);
    db.exec('ROLLBACK TO change; RELEASE change');
  }
});

test('review previews respect moderation, serve PDF ranges and text, and never count as downloads',async t=>{
  const {request,auth,list,submit,upload,moderate}=await fixture(t);
  const owner=await auth('preview_author');
  const pdf={...notes,course:'graphics',category:'exercises',title:'五专题自测',filename:'试题.pdf',
    type:'application/pdf',text:Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n')};
  const {item}=await (await submit(owner,pdf)).json();
  assert.equal(item.status,'pending');
  const base='/api/reviews/'+item.id;
  const preview=base+'/preview',info=base+'/info';
  async function unavailable() {
    for(const url of [info,preview]){
      for(const method of ['GET','HEAD']){
        const denied=await request(url,{method});
        assert.equal(denied.status,404);
        assert.match(denied.headers.get('cache-control'),/no-store/);
        assert.ok(!(await denied.text()).includes(pdf.filename));
      }
    }
    assert.equal((await request(preview,{session:owner,headers:{Range:'bytes=0-3'}})).status,404);
  }
  await unavailable();
  await moderate(item.id);
  const metadata=await request(info);
  assert.equal(metadata.status,200);
  assert.match(metadata.headers.get('content-type'),/^application\/json/);
  assert.deepEqual((await metadata.json()).item,(await list('graphics')).items[0]);
  const head=await request(info,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(await head.text(),'');
  const size=pdf.text.length;
  for (const method of ['GET','HEAD']) {
    const res=await request(preview,{method});
    assert.equal(res.status,200);
    assert.equal(res.headers.get('content-type'),'application/pdf');
    assert.equal(res.headers.get('content-disposition'),'inline');
    assert.equal(res.headers.get('x-content-type-options'),'nosniff');
    assert.match(res.headers.get('cache-control'),/no-store/);
    assert.equal(res.headers.get('accept-ranges'),'bytes');
    assert.equal(Number(res.headers.get('content-length')),size);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),method==='GET'?pdf.text:Buffer.alloc(0));
  }
  for(const [range,start,end] of [['0-3',0,3],['5-',5,size-1],['-6',size-6,size-1],['2-999',2,size-1]]) {
    const res=await request(preview,{headers:{Range:'bytes='+range}});
    assert.equal(res.status,206);
    assert.equal(res.headers.get('content-range'),'bytes '+start+'-'+end+'/'+size);
    assert.equal(Number(res.headers.get('content-length')),end-start+1);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),pdf.text.subarray(start,end+1));
  }
  for (const range of [size+'-','-0','6-2','0-1,5-7']) {
    const res=await request(preview,{headers:{Range:'bytes='+range}});
    assert.equal(res.status,416);
    assert.equal(res.headers.get('content-range'),'bytes */'+size);
    assert.equal(await res.text(),'');
  }
  const txt=await upload(owner,notes);
  const text=await request('/api/reviews/'+txt+'/preview');
  assert.equal(text.status,200);
  assert.match(text.headers.get('content-type'),/^text\/plain; charset=utf-8$/i);
  assert.equal(text.headers.get('x-content-type-options'),'nosniff');
  assert.equal(await text.text(),notes.text);
  assert.equal((await list(notes.course)).items[0].downloads,0);
  const getItem=async()=>(await (await request(info)).json()).item;
  assert.equal((await getItem()).downloads,0);
  const download=await request(base+'/download');
  assert.match(download.headers.get('content-disposition'),/^attachment;/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()),pdf.text);
  await waitForDownload(getItem);
  await moderate(item.id,'archive');
  await unavailable();
  await moderate(item.id,'restore');
  assert.equal((await request(preview,{method:'HEAD'})).status,200);
  assert.equal((await getItem()).downloads,1);
  assert.equal((await request(base,{session:owner,method:'DELETE'})).status,200);
  await unavailable();
});

test('review preview and graphics practice pages have dedicated public shells and same-origin scripts',async t=>{
  const {request}=await fixture(t);
  for(const [path,script] of [['/review/preview/123','/preview.js'],['/review/graphics/focus','/focus.js'],['/review/graphics/short','/short.js']]) {
    const page=await request(path);
    assert.equal(page.status,200);
    assert.match(page.headers.get('content-type'),/^text\/html/);
    assert.match(page.headers.get('content-security-policy'),/script-src 'self';/);
    const html=await page.text();
    assert.ok(html.includes('src="'+script));
    assert.doesNotMatch(html,/\{\{\w+\}\}|data:image\/jpeg;base64/);
    if(script==='/focus.js') assert.ok(html.includes('href="/review/graphics/quiz"'));
    const head=await request(path,{method:'HEAD'});
    assert.equal(head.status,200);
    assert.equal(Number(head.headers.get('content-length')),Buffer.byteLength(html));
    assert.equal(await head.text(),'');
  }
  assert.equal((await request('/api/reviews/123/info')).status,404);
  assert.equal((await request('/api/quizzes/graphics/focus')).status,404);
  assert.equal((await request('/api/quizzes/graphics/short')).status,404);
  assert.equal((await request('/api/quizzes/graphics/short/images/1')).status,404);
});
