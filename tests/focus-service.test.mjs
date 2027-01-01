import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createFocusService} from '../scripts/focus-service.mjs';

const root='/api/quizzes/graphics/focus';
const filename='计算机图形学-做题找重点.html';
const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==';

function sample() {
  const T=[],Q=[],pages={},photos={};
  for (let i=0;i<5;i++) T.push(['专题'+i,'问题','看图','小结','提示']);
  for (let i=0;i<25;i++) {
    const kind=i<10?i%2:Math.floor(i/5);
    const p=i%20+1;
    const q={n:i+1,kind,cat:i<10?Math.floor(i/2):i%5,pts:[2,2,6,10,0][kind],
      q:'问题 '+i,title:'标题',tip:'提示',look:'看图',pages:[p],keys:[String(p)],
      steps:Array([2,2,3,5,2][kind]).fill('步骤')};
    if (i<10) Object.assign(q,{options:['甲','乙','丙','丁'],correct:i%4});
    if (i<7) {q.more=[80+i];q.keys.push('x'+(80+i));}
    for (const k of q.keys) {
      pages[k]={title:'图',name:'精读',full:'课件',book:Number(k.replace('x',''))};
      photos[k]=jpeg;
    }
    Q.push(q);
  }
  return {data:{Q,T,pages},photos};
}

async function fixture(t) {
  const dir=await mkdtemp(path.join(path.resolve(tmpdir()),'sj-focus-'));
  const file=path.join(dir,'workbook');
  const db=new DatabaseSync(':memory:');
  t.after(async()=>{
    db.close();
    assert.equal(path.dirname(dir),path.resolve(tmpdir()));
    assert.ok(path.basename(dir).startsWith('sj-focus-'));
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  db.exec("CREATE TABLE site_users(id INTEGER PRIMARY KEY,username TEXT,disabled INTEGER DEFAULT 0);"+
    "INSERT INTO site_users(id,username) VALUES (1,'sj_review'),(2,'other');"+
    "CREATE TABLE review_materials(id INTEGER PRIMARY KEY,user_id INTEGER DEFAULT 1,hidden INTEGER DEFAULT 0,"+
    "status TEXT DEFAULT 'approved',course TEXT,category TEXT,filename TEXT,ext TEXT,digest TEXT,storage TEXT,size INTEGER)");
  const insert=db.prepare('INSERT INTO review_materials(course,category,filename,ext,digest,storage,size) VALUES(?,?,?,?,?,?,?)');
  return async ({data,photos}=sample(),name=filename,focus=true)=>{
    const source='<script id=data type=application/json>'+JSON.stringify(data)+'</script>'+
      '<script id=photos type=application/json>'+JSON.stringify(photos)+'</script>'+
      '<script>throw Error("offline-only")</script>';
    await writeFile(file,source);
    const pin={course:'graphics',category:'exercises',filename:name,ext:'html',quiz:false,focus,
      sha256:createHash('sha256').update(source).digest('hex')};
    db.exec('DELETE FROM review_materials');
    insert.run(pin.course,pin.category,pin.filename,pin.ext,pin.sha256,'workbook',Buffer.byteLength(source));
    const serve=createFocusService({db,dir,attachments:[pin]});
    async function call(pathname=root,headers={},method='GET') {
      const result={};
      const handled=await serve({headers,method},{
        writeHead(status,values) {Object.assign(result,{status,headers:values});},
        end(body) {result.body=body;}
      },{pathname});
      return handled ? result : false;
    }
    return {call,db,file,source,data};
  };
}

test('graphics focus keeps the exact 25 questions and serves 27 separate images',async t=>{
  const prepare=await fixture(t);
  const {call,data}=await prepare();
  const res=await call();
  assert.equal(res.status,200);
  assert.deepEqual(JSON.parse(res.body),data);
  assert.doesNotMatch(res.body.toString(),/offline-only|<script|\/9j\/|workbook/);
  assert.equal(res.headers['X-Content-Type-Options'],'nosniff');
  const zipped=await call(root,{'accept-encoding':'br, gzip','if-none-match':res.headers.ETag});
  assert.equal(zipped.status,200);
  assert.equal(zipped.headers['Content-Encoding'],'gzip');
  assert.deepEqual(gunzipSync(zipped.body),res.body);
  const validators=new Set([res.headers.ETag,zipped.headers.ETag]);
  for (const key of Object.keys(data.pages)) {
    const url=root+'/images/'+key;
    const img=await call(url);
    assert.equal(img.status,200);
    assert.equal(img.headers['Content-Type'],'image/jpeg');
    assert.deepEqual(img.body,Buffer.from(jpeg,'base64'));
    validators.add(img.headers.ETag);
    const head=await call(url,{},'HEAD');
    assert.equal(head.status,200);
    assert.equal(head.body,undefined);
    assert.equal(head.headers['Content-Length'],img.body.length);
    assert.equal((await call(url,{'if-none-match':img.headers.ETag})).status,304);
  }
  assert.equal(validators.size,29);
  assert.equal((await call(root+'/images/21')).status,404);
  assert.equal((await call(root+'/images/x999')).status,404);
  assert.equal((await call(root+'/images/1.jpg')).status,404);
  assert.equal((await call(root,{},'POST')).status,405);
  for (const url of ['/api/quizzes/graphics','/api/quizzes/graphics/images/p-1-1',root+'-other']) {
    assert.equal(await call(url),false);
  }
});

test('an inactive or unapproved focus attachment cannot reuse cached questions or images',async t=>{
  const prepare=await fixture(t);
  const {call,db}=await prepare();
  for (const change of [
    "UPDATE review_materials SET status='pending'",
    "UPDATE review_materials SET status='rejected'",
    'UPDATE review_materials SET hidden=1',
    'UPDATE site_users SET disabled=1 WHERE id=1',
    'UPDATE review_materials SET user_id=2',
    "UPDATE review_materials SET course='security'",
    "UPDATE review_materials SET category='notes'",
    "UPDATE review_materials SET filename='other.html'",
    "UPDATE review_materials SET digest='other'",
    'DELETE FROM review_materials'
  ]) {
    for (const url of [root,root+'/images/x80']) {
      const etag=(await call(url)).headers.ETag;
      assert.ok(etag);
      db.exec('SAVEPOINT change');
      db.exec(change);
      const denied=await call(url,{'if-none-match':etag});
      assert.equal(denied.status,404,change);
      assert.equal(denied.headers['Cache-Control'],'no-store');
      assert.equal((await call(url,{},'HEAD')).status,404);
      db.exec('ROLLBACK TO change; RELEASE change');
    }
  }
  const other=await prepare(sample(),'other.html');
  assert.equal((await other.call()).status,404);
  const offline=await prepare(sample(),filename,false);
  assert.equal((await offline.call()).status,404);
});

test('a mismatched digest or malformed graphics workbook fails closed and can recover',async t=>{
  const prepare=await fixture(t);
  const {call,file,source}=await prepare();
  await writeFile(file,source.replace('问题','其他'));
  const failed=await call();
  assert.equal(failed.status,503);
  assert.equal(failed.headers['Cache-Control'],'no-store');
  assert.doesNotMatch(failed.body,/其他|workbook/);
  await writeFile(file,source);
  assert.equal((await call()).status,200);
  for (const invalidate of [
    x=>x.data.Q.pop(),x=>x.data.Q[0].n++,x=>x.data.Q[1].correct=4,x=>x.data.Q[12].steps.pop(),
    x=>x.data.Q[0].keys=['x99'],x=>x.data.T.pop(),x=>delete x.data.pages['1'],
    x=>delete x.photos.x80,x=>x.photos['1']='not a JPEG',x=>x.photos['1']='A'.repeat(1024*1024+1)
  ]) {
    const invalid=sample();
    invalidate(invalid);
    const other=await prepare(invalid);
    assert.equal((await other.call()).status,503,String(invalidate));
  }
});
