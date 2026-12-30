import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {Duplex} from 'node:stream';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createEmailService} from '../scripts/email-verification.mjs';
import {address,sendQQMail} from '../scripts/qq-mail.mjs';
import {createAccount,createAdminService} from '../admin-service.mjs';
import {createUserAuth} from '../scripts/user-auth.mjs';

const sender={email:'test_sender@qq.com',authCode:'localmailtesting'};
async function setup(t) {
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'sj-mail-'));
  const db=new DatabaseSync(':memory:'),out=[];
  const server=http.createServer();
  const account={username:'admin',password:'Admin-Test-Mail_2026'};
  await fs.writeFile(path.join(dataDir,'admin-auth.json'),JSON.stringify(await createAccount(account.password)));
  let time=Date.now();
  const send=async(config,to,code,purpose)=>{
    if(config.authCode!==sender.authCode)throw new Error('private diagnostics');
    out.push({to,code,purpose});
  };
  const opts={dataDir,db,send,now:()=>time};
  const mail=await createEmailService(opts);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const auth=createUserAuth({db,origin,localHttp:true,emailService:mail});
  db.exec('CREATE TABLE posts(id INTEGER PRIMARY KEY,text TEXT,name TEXT,theme TEXT,media TEXT,media_type TEXT,hearts INTEGER,topic TEXT,created_at INTEGER);'+
    'CREATE TABLE comments(id INTEGER PRIMARY KEY,post_id INTEGER,text TEXT,name TEXT,created_at INTEGER);');
  const admin=createAdminService({db,dataDir,origin,publicDir:path.resolve('public'),emailService:mail,
    allowLocalHttp:true,automaticTopic:()=>({topic:'测试'})});
  server.on('request',async(req,res)=>{
    if(await admin.handle(req,res))return;
    if(await auth.handle(req,res))return;
    res.writeHead(404).end();
  });
  t.after(async()=>{
    admin.close();mail.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    db.close();
    assert.ok(path.basename(dataDir).startsWith('sj-mail-'));
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  async function call(route,body,session,status=200) {
    const headers={Origin:origin,'Content-Type':'application/json'};
    if(session) {
      headers.Cookie=session.cookie;
      headers[route.startsWith('admin/')?'X-CSRF-Token':'X-SJ-CSRF']=session.csrf;
    }
    const res=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',body:JSON.stringify(body),headers});
    const data=await res.json();
    assert.equal(res.status,status,route+' '+JSON.stringify(data));
    assert.ok(!JSON.stringify(data).includes(sender.authCode));
    return {...data,cookie:res.headers.get('set-cookie')?.split(';')[0]};
  }
  const session=await call('admin/login',account);
  return {opts,session,db,out,mail,call,tick:ms=>time+=ms};
}

test('QQ test and activation are admin-only, bound to the session and persist only after confirmation',async t=>{
  const {opts,out,call,session,mail}=await setup(t);
  assert.equal((await call('auth/status')).emailEnabled,false);
  await call('admin/email/test',sender,null,401);
  await call('admin/email/test',sender,{...session,csrf:'bad'},403);
  await call('admin/email/test',{...sender,email:'someone@example.org'},session,400);
  await call('admin/email/test',{...sender,authCode:'wrongauthorization'},session,502);
  assert.equal(out.length,0);
  const result=await call('admin/email/test',sender,session);
  assert.equal(out[0].to,sender.email);
  assert.notEqual(result.sender,sender.email);
  assert.equal(result.code,undefined);
  assert.equal((await call('auth/status')).emailEnabled,false);
  await assert.rejects(fs.stat(path.join(opts.dataDir,'qq-mail.json')),e=>e.code==='ENOENT');
  await assert.rejects(mail.configure('enable',{code:out[0].code},'another'),e=>e.status===400);
  await call('admin/email/enable',{code:'wrong'},session,400);
  await call('admin/email/enable',{code:out[0].code},session);
  assert.equal((await call('auth/status')).emailEnabled,true);
  const restarted=await createEmailService(opts);
  assert.equal(restarted.enabled(),true);
  restarted.close();
  await call('admin/email/disable',{},session);
  assert.equal(mail.enabled(),false);
  await assert.rejects(fs.stat(path.join(opts.dataDir,'qq-mail.json')),e=>e.code==='ENOENT');
});

test('registration and optional binding verify the right purpose, address and account only once',async t=>{
  const {db,call,out,session,tick,mail}=await setup(t);
  const old={username:'first',password:'Test_123',accept:true};
  const user=await call('auth/register',old);
  await call('admin/email/test',sender,session);
  await call('admin/email/enable',{code:out[0].code},session);
  const email='student@example.org';
  const fresh={...old,username:'fresh',email};
  await call('auth/register',fresh,null,400);
  await call('auth/email-code',{purpose:'bind',email},null,401);
  await call('auth/email-code',{purpose:'bind',email},{...user,csrf:'invalid'},403);
  await call('auth/email-code',{purpose:'register',email});
  await call('auth/email-code',{purpose:'register',email},null,429);
  const code=out.at(-1).code;
  assert.match(code,/^\d{6}$/);
  await call('auth/bind-email',{email,code},user,400);
  await call('auth/register',{...fresh,email:'wrong@example.org',code},null,400);
  const signed=await call('auth/register',{...fresh,email:email.toUpperCase(),code});
  assert.equal(signed.user.emailVerified,true);
  assert.ok(!JSON.stringify(signed).includes(email));
  assert.equal((await call('auth/status',undefined,signed)).user.emailMasked,signed.user.emailMasked);
  await call('auth/register',{...fresh,username:'double',code},null,400);
  assert.equal(db.prepare('SELECT count(*) AS n FROM site_users').get().n,2);
  assert.equal((await call('auth/login',old)).user.emailVerified,false);
  const target='second@example.org';
  await call('auth/email-code',{purpose:'bind',email:target},user);
  const binding=out.at(-1).code;
  await call('auth/bind-email',{email:target,code:binding},signed,400);
  assert.equal((await call('auth/bind-email',{email:target,code:binding},user)).user.emailVerified,true);
  assert.equal(db.prepare('SELECT count(*) AS n FROM verified_emails').get().n,2);
  await mail.request('expiry@example.org',null,'test-ip');
  const expired=out.at(-1).code;
  tick(300001);
  assert.throws(()=>mail.verify({email:'expiry@example.org',code:expired}),e=>e.status===400);
  await mail.request('retry@example.org',null,'test-ip');
  const last=out.at(-1).code;
  for(let n=0;n<5;n++)assert.throws(()=>mail.verify({email:'retry@example.org',code:'bad'}));
  assert.throws(()=>mail.verify({email:'retry@example.org',code:last}));
});

test('QQ SMTP uses authenticated TLS, handles split multiline replies and rejects malformed addresses',async()=>{
  for(const invalid of ['a@b.c','a@b.com\r\nBcc:x@y.io','x@y.io,zz@x.org','a a@example.com','<a@b.cn>'])assert.throws(()=>address(invalid));
  const commands=[];
  function dial(opts) {
    assert.equal(opts.host,'smtp.qq.com');
    assert.equal(opts.port,465);
    assert.equal(opts.rejectUnauthorized,true);
    const replies=['250-mail\r\n250 AUTH LOGIN\r\n','334 username\r\n','334 password\r\n','235 authenticated\r\n',
      '250 ok\r\n','250 ok\r\n','354 start\r\n','250 ok\r\n','221 bye\r\n'];
    const socket=new Duplex({read(){},write(data,enc,callback){
      commands.push(data.toString());
      const reply=replies.shift();
      this.push(reply.slice(0,2));this.push(reply.slice(2));callback();
    }});
    queueMicrotask(()=>{socket.emit('secureConnect');socket.push('220 ready\r\n');});
    return socket;
  }
  await sendQQMail(sender,'to@example.org','012345','register',dial);
  assert.equal(commands[1],'AUTH LOGIN\r\n');
  assert.equal(commands[5],'RCPT TO:<to@example.org>\r\n');
  const email=commands[7].split('\r\n\r\n')[1];
  assert.ok(Buffer.from(email,'base64').toString().includes('012345'));
  assert.ok(!commands[7].includes(sender.authCode));
});
