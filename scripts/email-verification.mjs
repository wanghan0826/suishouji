import {randomInt,randomUUID,randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
import {sendQQMail,address} from './qq-mail.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const minute=60_000;
const masked=email=>email.slice(0,Math.min(2,email.indexOf('@')-1))+'***'+email.slice(email.indexOf('@'));
const normalizeConfig=input=>{
  const email=address(input?.email);
  if (!email.endsWith('@qq.com')) throw fail(400,'请填写 @qq.com 结尾的 QQ 邮箱');
  const authCode=typeof input.authCode==='string'?input.authCode.replaceAll(' ','').trim():'';
  if (!/^[a-zA-Z0-9]{12,64}$/.test(authCode)) throw fail(400,'请填写 QQ 邮箱生成的 SMTP 授权码');
  return {email,authCode};
};

export async function createEmailService({db,dataDir,send=sendQQMail,now=Date.now}) {
  const file=path.join(dataDir,'qq-mail.json');
  db.exec('CREATE TABLE IF NOT EXISTS verified_emails(user_id INTEGER PRIMARY KEY REFERENCES site_users(id),'+
    'email TEXT NOT NULL UNIQUE, verified_at INTEGER NOT NULL)');
  let config=null,broken=false,configuring=false,active=0;
  try {config=normalizeConfig(JSON.parse(await readFile(file,'utf8')));}
  catch (err) {
    if (err.code!=='ENOENT') {broken=true;console.warn('QQ mail configuration unreadable. Registration paused.');}
  }
  const key=randomBytes(32);
  const hash=value=>createHmac('sha256',key).update(value).digest();
  const challenges=new Map(), limits=new Map();
  const enabled=()=>!!config||broken;
  const status=()=>({enabled:enabled(),sender:config?masked(config.email):broken?'配置异常，请重新设置':''});
  const exists=email=>!!db.prepare('SELECT 1 FROM verified_emails WHERE email=?').get(email);
  const identity=id=>{
    const email=db.prepare('SELECT email FROM verified_emails WHERE user_id=?').get(id)?.email;
    return {emailVerified:!!email,emailMasked:email?masked(email):''};
  };
  function clean() {
    const time=now();
    for(const [id,item] of challenges) if(item.until<=time) challenges.delete(id);
    for(const [id,item] of limits) if(item.until<=time) limits.delete(id);
  }
  const sweep=setInterval(clean,minute);
  sweep.unref();
  function limit(id,max,ms) {
    const prior=limits.get(id);
    const entry=prior && prior.until>now()?prior:{n:0,until:now()+ms};
    if (entry.n>=max) throw fail(429,'发送太频繁，请稍后再试');
    entry.n++;
    limits.set(id,entry);
  }
  async function deliver(sender,email,purpose,id) {
    if (active>=4) throw fail(429,'发信繁忙，请稍后再试');
    const code=String(randomInt(1000000)).padStart(6,'0');
    const challenge={hash:hash(id+':'+code),attempts:0,until:now()+5*minute};
    active++;
    try {await send(sender,email,code,purpose);}
    catch(err) {
      if (purpose==='test' && err.stage==='auth') throw fail(502,'QQ 邮箱认证失败，请确认已开启 SMTP 并使用最新授权码');
      throw fail(502,purpose==='test'?'QQ 邮箱试发失败，请检查授权码和发信服务':'邮件发送失败，请稍后再试或联系站主');
    } finally {active--;}
    if (purpose!=='test' && sender!==config) throw fail(409,'发信设置已变更，请重新申请验证码');
    challenges.set(id,challenge);
    return challenge;
  }
  function consume(id,code) {
    const entry=challenges.get(id);
    if (!entry || entry.until<=now()) throw fail(400,'验证码无效或已过期，请重新获取');
    if (typeof code!=='string' || !/^\d{6}$/.test(code) || !timingSafeEqual(entry.hash,hash(id+':'+code))) {
      if (++entry.attempts>=5) challenges.delete(id);
      throw fail(400,entry.attempts>=5?'尝试过多，请重新获取验证码':'验证码不正确，请检查后重试');
    }
    challenges.delete(id);
    return entry;
  }

  async function configure(action,input,session) {
    if (configuring) throw fail(409,'正在处理发信设置，请稍后再试');
    configuring=true;
    try {
      const id='admin:'+session;
      if (action==='test') {
        const candidate=normalizeConfig(input);
        limit('test',6,10*minute);
        challenges.delete(id);
        const entry=await deliver(candidate,candidate.email,'test',id);
        entry.candidate=candidate;
        return {ok:true,sender:masked(candidate.email)};
      }
      if (action==='enable') {
        const candidate=consume(id,input?.code).candidate;
        const temp=file+'.'+randomUUID()+'.tmp';
        try {
          await writeFile(temp,JSON.stringify(candidate),{flag:'wx',mode:0o600});
          await rename(temp,file);
        } catch {
          await unlink(temp).catch(()=>{});
          throw fail(503,'保存发信设置失败，请检查服务器数据目录');
        }
        config=candidate;
      } else if (action==='disable') {
        await unlink(file).catch(e=>{if(e.code!=='ENOENT') throw fail(503,'无法移除发信配置');});
        config=null;
      } else throw fail(400,'发信设置操作无效');
      broken=false;
      challenges.clear();
      return status();
    } finally {configuring=false;}
  }
  function available() {
    if(!config) throw fail(503,'邮箱验证暂不可用，请刷新后再试或联系站主');
  }
  function scope(email,userId) {return (userId?'bind:'+userId:'register')+':'+email;}
  async function request(value,userId,ip) {
    available();
    const email=address(value);
    if(userId && identity(userId).emailVerified) throw fail(409,'当前账号已绑定邮箱');
    limit('ip:'+ip,12,10*minute);
    const target=hash(email).toString('hex');
    limit('cooldown:'+target,1,minute);
    limit('recipient:'+target,6,60*minute);
    limit('total',100,60*minute);
    limit('day',400,1440*minute);
    // Never send a registration code to a mailbox already linked to an account.
    if (!exists(email)) await deliver(config,email,userId?'bind':'register',scope(email,userId));
    return {ok:true,retryAfter:60};
  }
  function verify(input,userId) {
    available();
    const email=address(input.email);
    consume(scope(email,userId),input.code);
    return email;
  }
  function bind(id,email) {
    if (identity(id).emailVerified || exists(email)) throw fail(409,'账号或邮箱已绑定');
    db.prepare('INSERT INTO verified_emails(user_id,email,verified_at) VALUES(?,?,?)').run(id,email,now());
  }
  return {enabled,status,identity,configure,request,verify,bind,close:()=>clearInterval(sweep)};
}
