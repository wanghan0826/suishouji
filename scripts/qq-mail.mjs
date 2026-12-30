import {connect} from 'node:tls';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';

const host='smtp.qq.com';
const encode=str=>Buffer.from(str).toString('base64');
const word=str=>'=?UTF-8?B?'+encode(str)+'?=';
const error=stage=>Object.assign(Error('QQ Mail unavailable'),{stage});

export function address(value) {
  const email=typeof value==='string'?value.trim().toLowerCase():'';
  if (email.length>254 || email.indexOf('@')>64 || email.includes('..') ||
      !/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email)) {
    throw Object.assign(Error('请输入有效的邮箱地址'),{status:400});
  }
  return email;
}

function message(from,to,code,purpose) {
  const usage={test:'启用随手记邮箱验证',register:'注册随手记账号',bind:'为随手记账号绑定邮箱'}[purpose];
  const plain='你好！\r\n\r\n你正在'+usage+'，本次验证码为 '+code+'，5 分钟内有效，仅能使用一次。\r\n'+
    '请在随手记网站输入验证码，不要分享给任何人。如果并非本人操作，请忽略这封邮件。\r\n\r\n随手记';
  return ['From: '+word('随手记')+' <'+from+'>','To: <'+to+'>',
    'Subject: '+word('随手记 · '+usage+'验证码'),'Date: '+new Date().toUTCString(),
    'Message-ID: <'+randomUUID()+'@qq.com>','MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
    ...encode(plain).match(/.{1,76}/g),'.'].join('\r\n');
}

// Fixed QQ endpoint. Never log credentials, messages or SMTP responses.
export async function sendQQMail(config,to,code,purpose,dial=connect) {
  const from=address(config.email);
  to=address(to);
  if (!from.endsWith('@qq.com') || !/^\d{6}$/.test(code)) throw error('input');
  const socket=dial({host,port:465,servername:host,minVersion:'TLSv1.2',rejectUnauthorized:true});
  const timer=setTimeout(()=>socket.destroy(error('timeout')),18000);
  let stage='connect';
  try {
    await once(socket,'secureConnect');
    const incoming=socket[Symbol.asyncIterator]();
    let buffer='';
    async function expect(status) {
      let length=0;
      for (;;) {
        while (!buffer.includes('\n')) {
          const {done,value}=await incoming.next();
          if (done || (length+=value.length)>32768) throw error(stage);
          buffer+=value.toString('latin1');
        }
        const end=buffer.indexOf('\n'),line=buffer.slice(0,end).replace(/\r$/,'');
        buffer=buffer.slice(end+1);
        if (Number(line.slice(0,3))!==status) throw error(stage);
        if (line[3]!=='-') return;
      }
    }
    const command=(str,status)=>{socket.write(str+'\r\n');return expect(status);};
    await expect(220);
    await command('EHLO suishouji.online',250);
    stage='auth';
    await command('AUTH LOGIN',334);
    await command(encode(from),334);
    await command(encode(config.authCode),235);
    stage='deliver';
    await command('MAIL FROM:<'+from+'>',250);
    await command('RCPT TO:<'+to+'>',250);
    await command('DATA',354);
    await command(message(from,to,code,purpose),250);
    socket.end('QUIT\r\n');
  } catch {throw error(stage);}
  finally {clearTimeout(timer);socket.destroy();}
}
