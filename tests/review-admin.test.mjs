import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {createAccount, createAdminService} from '../admin-service.mjs';
import {createReviews} from '../scripts/reviews.mjs';

test('admin review moderation is authenticated, reversible, paginated and audited without removing files', async t => {
  const temp = path.resolve(os.tmpdir());
  const dataDir = await fs.mkdtemp(path.join(temp, 'sj-review-admin-'));
  const db = new DatabaseSync(':memory:');
  const server = http.createServer();
  let admin;
  t.after(async () => {
    admin?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    db.close();
    assert.equal(path.dirname(dataDir), temp);
    assert.ok(path.basename(dataDir).startsWith('sj-review-admin-'));
    await fs.rm(dataDir, {recursive: true, force: true, maxRetries: 3});
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const account = {username: 'admin', password: 'Test-only-review-moderator'};
  await fs.writeFile(path.join(dataDir, 'admin-auth.json'), JSON.stringify(await createAccount(account.password)));
  db.exec("CREATE TABLE posts(id INTEGER PRIMARY KEY,text TEXT,name TEXT,theme TEXT,media TEXT,media_type TEXT,hearts INTEGER,topic TEXT,created_at INTEGER);"+
    "CREATE TABLE comments(id INTEGER PRIMARY KEY,post_id INTEGER,text TEXT,name TEXT,created_at INTEGER);");
  admin = createAdminService({db, dataDir, publicDir: path.resolve(import.meta.dirname, '../public'),
    origin, allowLocalHttp: true, automaticTopic: () => ({topic: '测试'})});
  let reviews, downloadFinished;
  server.on('request', async (req, res) => {
    if (req.url.endsWith('/download')) downloadFinished = once(res, 'finish');
    if (await admin.handle(req, res)) return;
    if (await reviews?.handle(req, res, new URL(req.url, origin))) return;
    res.writeHead(404).end();
  });
  function get(route, headers = {}) {
    return fetch(origin + route, {headers, redirect: 'error'});
  }
  function post(route, headers = {}, body = {}) {
    return fetch(origin + route, {method: 'POST', redirect: 'error',
      headers: {Origin: origin, 'Content-Type': 'application/json', ...headers},
      body: JSON.stringify(body)});
  }

  const api = '/api/admin/reviews';
  assert.equal((await get(api)).status, 401);
  const login = await post('/api/admin/login', {}, account);
  assert.equal(login.status, 200);
  const session = {Cookie: login.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': (await login.json()).csrf};
  assert.equal((await get(api, session)).status, 503);
  const author = {id:1, username:'learner'};
  const currentUser = req => req.headers.cookie === 'test-author=learner' ? author : null;
  reviews = await createReviews({db, dataDir, users: {currentUser, requireUser: currentUser, ip: () => 'local'}, limited: () => false});

  db.exec("INSERT INTO site_users(username,salt,password_hash,created_at,last_login) VALUES('learner','','',1,1)");
  const add = db.prepare('INSERT INTO review_materials(user_id,course,category,title,description,filename,ext,size,storage,digest,created_at,status) '+
    "VALUES(1,?,'notes',?,'','资料.txt','txt',?,?,?,?,'approved')");
  const source = Buffer.from('期末复习笔记\n');
  for (const [course, key] of [['security', '原理'], ['database', '事务'], ['cognition', '记忆']]) {
    await fs.writeFile(path.join(dataDir, 'review-files', key), source);
    add.run(course, key, source.length, key, key, Date.now());
  }
  const list = async (query = '') => (await get(api + query, session)).json();
  const publicList = async () => (await get('/api/reviews?course=security')).json();
  const first = await list('?limit=1');
  assert.equal(first.total, 3);
  assert.deepEqual(first.items.map(item => item.course), ['cognition']);
  const second = await list('?limit=1&page=2');
  assert.equal(second.page, 2);
  assert.deepEqual(second.items.map(item => item.course), ['database']);
  const third = await list('?limit=1&page=3');
  assert.equal(third.page, 3);
  const material = third.items[0];
  assert.equal(material.title, '原理');
  assert.equal(material.username, 'learner');
  assert.ok(material.created_at);
  assert.ok(!('storage' in material) && !('digest' in material));
  assert.equal((await list('?course=security')).total, 1);
  assert.equal((await list('?course=graphics')).total, 0);
  const cognition = await list('?course=cognition');
  assert.equal(cognition.total, 1);
  assert.deepEqual(cognition.items.map(item => [item.course, item.title]), [['cognition', '记忆']]);
  assert.equal((await get(api + '?state=unknown', session)).status, 400);
  assert.equal((await get(api + '?course=unknown', session)).status, 400);

  const archive = api + '/1/archive', restore = api + '/1/restore';
  const file = '/api/reviews/1/download';
  assert.equal((await post(archive)).status, 401);
  assert.equal((await post(archive, {...session, 'X-CSRF-Token': 'invalid'})).status, 403);
  assert.equal((await post(archive, {...session, Origin: 'https://example.invalid'})).status, 403);
  assert.equal((await post(api + '/999/archive', session)).status, 404);
  assert.equal((await publicList()).total, 1);
  assert.equal((await post(archive, session)).status, 200);
  assert.equal((await post(archive, session)).status, 200);
  assert.equal((await publicList()).total, 0);
  assert.equal((await get(file)).status, 404);
  assert.deepEqual(await fs.readFile(path.join(dataDir, 'review-files', '原理')), source);
  assert.deepEqual((await list('?state=archived')).items.map(item => item.id), [1]);
  assert.deepEqual((await list('?state=visible')).items.map(item => item.id), [3, 2]);
  assert.equal((await list('?course=cognition&state=archived')).total, 0);
  assert.equal((await post(restore, session)).status, 200);
  assert.equal((await publicList()).total, 1);
  assert.deepEqual(Buffer.from(await (await get(file)).arrayBuffer()), source);
  // The client may receive Content-Length bytes before the server records its finish event.
  await downloadFinished;
  assert.equal((await publicList()).items[0].downloads, 1);
  const audit = db.prepare("SELECT username,action,target FROM admin_audit WHERE action LIKE 'review_%' ORDER BY id").all();
  assert.deepEqual(audit.map(({username, action, target}) => [username, action, target]),
    [['admin', 'review_archive', '1'], ['admin', 'review_restore', '1']]);

  await t.test('a private course proposal can be read, returned, revised and published once', async () => {
    const writer = {Cookie:'test-author=learner'};
    const submit = async (body,resubmit) => {
      const form=new FormData();
      for (const [key,value] of Object.entries({course:'new',courseName:'数据结构',category:'notes',title:'二叉树',body})) {
        form.set(key,value);
      }
      if (resubmit) form.set('resubmit',String(resubmit));
      const response=await fetch(origin+'/api/reviews',{method:'POST',headers:writer,body:form});
      assert.equal(response.status,201);
      return (await response.json()).item;
    };
    const published = async id => (await (await get('/api/reviews/courses')).json()).courses.some(c=>c.id===id);
    const pending = async () => (await (await get('/api/admin/overview',session)).json()).pendingReviews;
    const text='树的遍历\n先序、中序、后序';
    const original=await submit(text);
    const {id,course}=original;
    const action=api+'/'+id;
    assert.equal(original.status,'pending');
    assert.equal(await published(course),false);
    assert.equal(await pending(),1);
    const queue=await list('?state=pending&course='+course);
    assert.equal(queue.pending,1);
    assert.equal(queue.total,1);
    assert.equal(queue.items[0].status,'pending');
    assert.ok(!('storage' in queue.items[0])&&!('digest' in queue.items[0]));
    assert.equal(queue.courses.find(c=>c.id===course).name,'数据结构');
    assert.equal((await get('/api/reviews/'+id+'/download')).status,404);
    assert.equal((await get('/api/reviews/'+id+'/text')).status,404);
    for (const path of ['/download','/text']) {
      assert.equal((await get(action+path,writer)).status,401);
      assert.equal((await post(action+path,session)).status,405);
    }
    const file=await get(action+'/download',session);
    assert.match(file.headers.get('content-disposition'),/^attachment;/);
    assert.equal(file.headers.get('cache-control'),'no-store');
    assert.equal(file.headers.get('x-content-type-options'),'nosniff');
    assert.equal(await file.text(),text);
    await downloadFinished;
    assert.equal(db.prepare('SELECT downloads FROM review_materials WHERE id=?').get(id).downloads,0);
    assert.deepEqual(await (await get(action+'/text',session)).json(),{text});
    assert.equal((await get(action+'/approve',session)).status,405);
    assert.equal((await post(action+'/approve',writer)).status,401);
    assert.equal((await post(action+'/approve',{Cookie:session.Cookie})).status,403);
    assert.equal((await post(action+'/reject',{...session,Origin:'https://example.invalid'},{reason:'修改'})).status,403);
    assert.equal((await post(action+'/restore',session)).status,409);
    assert.equal((await post(action+'/archive',session)).status,409);
    for (const reason of ['   ',false,'字'.repeat(201),'错误\u0000信息']) {
      assert.equal((await post(action+'/reject',session,{reason})).status,400);
    }
    const reason='请补充示例';
    assert.equal((await post(action+'/reject',session,{reason})).status,200);
    const returned=await list('?state=rejected');
    assert.equal(returned.items[0].reason,reason);
    assert.ok(returned.items[0].reviewed_at);
    assert.equal(returned.pending,0);
    assert.equal((await post(action+'/restore',session)).status,409);
    assert.equal((await post(action+'/approve',session)).status,409);
    assert.equal(await published(course),false);
    assert.equal((await (await get('/api/reviews?mine=1',writer)).json()).items.find(i=>i.id===id).reason,reason);

    const revision=await submit(text+'\n根、左、右',id);
    assert.notEqual(revision.id,id);
    assert.equal((await post(action+'/approve',session)).status,404);
    assert.equal((await get(action+'/download',session)).status,404);
    const revised=api+'/'+revision.id;
    db.prepare('UPDATE site_users SET disabled=1 WHERE id=1').run();
    assert.equal((await post(revised+'/approve',session)).status,409);
    db.prepare('UPDATE site_users SET disabled=0 WHERE id=1').run();
    const results=await Promise.all([post(revised+'/approve',session),post(revised+'/approve',session)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal(await pending(),0);
    assert.equal((await post(revised+'/reject',session,{reason})).status,409);
    assert.equal(await published(course),true);
    assert.equal((await list('?state=visible&course='+course)).total,1);
    assert.equal(await (await get('/api/reviews/'+revision.id+'/download')).text(),text+'\n根、左、右');
    await downloadFinished;
    assert.equal((await post(revised+'/archive',session)).status,200);
    assert.equal(await published(course),false);
    assert.equal((await post(revised+'/restore',session)).status,200);
    assert.equal(await published(course),true);
    const log=db.prepare("SELECT action,target FROM admin_audit WHERE action IN ('review_approve','review_reject') ORDER BY id").all();
    assert.deepEqual(log.map(a=>[a.action,a.target]),[['review_reject',String(id)],['review_approve',String(revision.id)]]);
  });
});
