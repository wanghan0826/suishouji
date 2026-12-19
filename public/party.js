(()=>{
'use strict';
const games={
  wolf:['狼人杀',6,'身份推理','确认自己的身份，和朋友一起找出藏在人群里的狼人。',[
    '6–8 人有 2 狼，9–11 人有 3 狼，12 人有 4 狼。预言家、女巫、猎人各一位，其余是平民。',
    '夜晚狼人选目标，预言家查验一人。女巫一晚只能用一瓶药，仅首夜可自救。猎人中毒时不能开枪。',
    '白天依次发言，每人 35 秒，再匿名投票。平票再投一次，仍平则无人出局。',
    '找出所有狼人则好人获胜。狼人数达到好人数则狼人获胜。']],
  spy:['谁是卧底',4,'身份推理','大多数人拿到同一个词。听朋友描述，找出拿到另一个词的人。',[
    '4–7 人有 1 名卧底，8 人起有 2 名。只看自己的词，没人知道自己是哪一方。',
    '每人 35 秒描述一个特征，不能直接说出原词。听完一圈，投出你认为最可疑的人。',
    '平票再投一次，仍平则无人出局。连续两轮无人出局算平局。',
    '卧底全部出局，平民胜。卧底人数达到平民人数，卧底胜。']],
  bomb:['数字炸弹',2,'轮流挑战','从 1 到 100 里藏一个数。范围越缩越小，谁会踩中？',[
    '系统随机放置一颗数字炸弹。轮到你时，输入当前范围内的整数，两端都能猜。',
    '猜高或猜低都会缩小范围。每次限时 18 秒，超时由系统代猜。',
    '一共三轮，踩雷者不得分，其他人各得 1 分。踩雷的人下一轮先猜。']],
  vote:['谁最可能',3,'默契投票','谁最可能把聚餐变成脱口秀？每人投一票，看看大家想到的是谁。',[
    '每局五道题。读完题目，选一位最符合的朋友，也可以投给自己。',
    '每题 25 秒，匿名投票。所有人提交或时间到，揭晓本题票数。',
    '每收到一票加 1 分，最后看累计排名。可以弃票，超时视为没投。']]
};
const [,game,token]=location.pathname.split('/');
if(!Object.hasOwn(games,game)){location.replace('/games');return;}
const [name,min,kind,lead,rules]=games[game];
const $=id=>document.getElementById(id);
const make=(tag,text,cls)=>{
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(cls)el.className=cls;
  return el;
};
const button=(label,fn,cls)=>{
  const el=make('button',label,cls);el.type='button';el.onclick=fn;
  return el;
};
const art=k=>'/assets/prism-'+k+'.webp';
const home='/'+game;
const base='/api/party'+home;
const auth=window.SJAuth;
const roomUrl=id=>home+'/'+id;
let data,actionKey='',sceneKey='',busy=false,serial=0,offset=0,loading=false,toastTimer,authId;
function toast(text,ms=3300){
  $('paToast').hidden=false;$('paToast').textContent=text;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('paToast').hidden=true,ms);
}
function ask(title,body,fn){
  $('paConfirmTitle').textContent=title;
  $('paConfirmBody').textContent=body;
  $('paYes').onclick=()=>{$('paConfirm').close();fn();};
  $('paConfirm').showModal();
}
$('paCancel').onclick=()=>$('paConfirm').close();
const roleArt=['狼人','预言家','女巫','猎人','平民','线人'];
function portrait(role){
  const img=make('span',null,'pa-character');
  img.setAttribute('aria-hidden','true');
  const i=Math.max(0,roleArt.indexOf(role));
  img.style.backgroundPosition=(i%3*50)+'% '+Math.floor(i/3)*100+'%';
  return img;
}
function seat(i){
  const wrap=make('span',null,'pa-avatar');
  wrap.style.backgroundPosition=(i%4*100/3)+'% '+Math.floor(i/4)*50+'%';
  wrap.append(make('i',String(i+1)));
  return wrap;
}
function showSecret(s){
  if(!s?.secret)return hideSecret();
  const box=$('paPrivate');
  $('paPeek').setAttribute('aria-expanded','true');
  $('paPeek').textContent='收起';
  const art=portrait(s.myRole||'线人'),desc=make('div',null,'pa-intel');
  desc.append(make('strong',game==='spy'?s.secret:'你的身份 · '+s.myRole));
  if(game==='wolf'){
    const details=s.secret.split(' · ').slice(1);
    const tip=({'狼人':'夜晚与同伴选定一人。','猎人':'出局时可开枪，中毒除外。','预言家':'每晚查验一位玩家。','平民':'听取发言，票选狼人。','女巫':'每晚最多使用一瓶药。'})[s.myRole];
    desc.append(make('small',details.join(' · ')||tip));
  }else desc.append(make('small','只描述特征，别说出原词。'));
  box.replaceChildren(art,desc);
  box.hidden=false;
  $('paActions').hidden=false;
}
function hiddenNight(s){
  return game==='wolf'&&['night','witch'].includes(s?.phase)&&$('paPrivate').hidden;
}
function hideSecret(){
  $('paPeek').setAttribute('aria-expanded','false');
  $('paPrivate').hidden=true;
  $('paPrivate').replaceChildren();
  $('paPeek').textContent=game==='spy'?'翻看我的词卡':'翻看身份牌与夜间行动';
  $('paActions').hidden=hiddenNight(data?.state);
}
$('paPeek').onclick=()=>{if($('paPrivate').hidden)showSecret(data?.state);else hideSecret();};
$('paShowSeats').onclick=()=>{
  $('paRoster').focus({preventScroll:true});
  $('paRoster').scrollIntoView({block:'nearest'});
};
function expandLog(full){
  $('paLog').classList.toggle('pa-open',full);
  $('paExpand').textContent=full?'收起记录':'展开全部';
  $('paExpand').setAttribute('aria-expanded',String(full));
}
$('paExpand').onclick=()=>expandLog(!$('paLog').classList.contains('pa-open'));
function renderLog(s){
  const log=s?.log||[];
  $('paFeed').hidden=!log.length;
  $('paExpand').hidden=log.length<3;
  const list=$('paLog');
  const stamp=JSON.stringify(log);
  if(list.dataset.stamp===stamp)return;
  list.dataset.stamp=stamp;
  const pinned=list.scrollTop<8;
  list.replaceChildren(...log.slice().reverse().map(text=>{
    const li=make('li');
    const i=s.players.findIndex(p=>text.startsWith(p.name+'：')||text.startsWith(p.name+' 猜了 ')||text.startsWith(p.name+' 超时自动猜了 '));
    if(i<0){li.textContent=text;return li;}
    const p=s.players[i],speech=text.startsWith(p.name+'：');
    const copy=make('span',null,'pa-line-copy');
    copy.append(make('b',p.name),document.createTextNode(text.slice(p.name.length+(speech?1:0))));
    li.className='pa-speaker';li.append(seat(i),copy);
    return li;
  }));
  if(pinned)list.scrollTop=0;
}
function roundRibbon(s){
  const el=$('paSteps');
  el.hidden=!s||s.ended;
  if(el.hidden)return;
  const chapters=game==='wolf'?[['夜晚','night','witch'],['发言','speech'],['投票','ballot','runoff']]:
    game==='spy'?[['轮流描述','speech'],['匿名投票','ballot'],['平票加投','runoff']]:null;
  el.replaceChildren();
  if(chapters){
    for(const [label,...phases]of chapters){
      if(game==='spy'&&label==='平票加投'&&s.phase!=='runoff')continue;
      el.append(make('span',label,phases.includes(s.phase)?'pa-here':''));
    }
    if(s.phase==='hunter')el.append(make('span','猎人','pa-here'));
  }else{
    el.classList.add('pa-dots');
    for(let j=1;j<=(game==='bomb'?3:5);j++)el.append(make('span','',j===s.round?'pa-here':j<s.round?'pa-done':''));
  }
}
function spotlight(s){
  const box=$('paSpot');
  box.replaceChildren();box.hidden=true;
  if(!s)return;
  if(game==='vote'&&s.players.some(p=>p.votes!=null)){
    const total=s.players.reduce((n,p)=>n+p.votes,0);
    box.append(make('h2','本题票数 · '+total+' 票'));
    for(const p of s.players.slice().sort((a,b)=>b.votes-a.votes)){
      const row=make('div',null,'pa-vote-row'),bar=make('progress');
      bar.max=total||1;bar.value=p.votes;bar.setAttribute('aria-label',p.name+' 的票数');
      row.append(seat(s.players.indexOf(p)),make('span',p.name),bar,make('b',p.votes+' 票'));
      box.append(row);
    }
  }else if(s.ended&&['wolf','spy'].includes(game)){
    const cards=make('div',null,'pa-reveal-grid');
    for(const p of s.players){
      const card=make('div'),cap=make('div');
      const avatar=game==='wolf'?portrait(p.status):seat(s.players.indexOf(p));
      cap.append(make('strong',p.status),make('small',p.name));card.append(avatar,cap);
      cards.append(card);
    }
    box.append(make('h2','身份揭晓'),cards);
  }else if(s.phase==='guess'&&s.bounds){
    const [low,high]=s.bounds;
    const meter=make('div',null,'pa-meter'),inside=make('span');
    inside.style.left=(low-1)+'%';inside.style.width=(high+1-low)+'%';meter.append(inside);
    const ends=make('div',null,'pa-ends');
    ends.append(make('span','01'),make('b','剩余 '+(high-low+1)+' 个数'),make('span','100'));
    box.append(meter,ends);
  }else if(['speech','question','runoff','ballot'].includes(s.phase)){
    const current=s.players.find(p=>p.status==='发言中');
    const submitted=s.players.filter(p=>p.status==='已提交');
    if(current){
      const floor=make('div',null,'pa-floor');
      floor.append(seat(s.players.indexOf(current)),make('strong',current.id===auth.user.id?'轮到你发言':current.name+' 正在发言'),make('span',null,'pa-waves'));
      box.append(floor);
    }else if(!s.actions.length&&submitted.length){
      const row=make('div',null,'pa-voters');
      for(const [i,p]of s.players.entries()){
        if(p.out)continue;
        const a=seat(i);
        a.title=p.name+' · '+p.status;
        a.classList.toggle('pa-muted',p.status!=='已提交');
        row.append(a);
      }
      box.append(row);
    }
  }
  box.hidden=!box.childElementCount;
}
function guessControl(form,input,a){
  const slider=make('input',null,'pa-slider');
  slider.type='range';slider.min=a.min;slider.max=a.max;
  slider.value=Math.floor((a.min+a.max)/2);
  slider.setAttribute('aria-label','拖动选择要猜的数');
  const rail=make('div',null,'pa-rail');
  const choose=n=>{input.value=slider.value=Math.min(a.max,Math.max(a.min,n));};
  slider.oninput=()=>choose(slider.value);
  slider.onpointerup=()=>choose(slider.value);
  input.oninput=()=>{if(input.value&&input.validity.valid)slider.value=input.value;};
  if(a.min===a.max){input.value=a.min;return;}
  const lo=button(String(a.min),()=>choose(a.min)),hi=button(String(a.max),()=>choose(a.max));
  rail.append(lo,slider,hi);
  form.insertAdjacentElement('beforebegin',rail);
}


const backToTurn=button('回到操作区',()=>{
  document.querySelector('.pa-room-head').scrollIntoView({block:'start'});
});
backToTurn.id='paBackToTurn';backToTurn.hidden=true;
$('paRoom').append(backToTurn);
let aboveFold=false;
if(token&&window.IntersectionObserver){
  const observe=new IntersectionObserver(([entry])=>{
    aboveFold=!entry.isIntersecting&&entry.boundingClientRect.bottom<=0;
    updateReturn();
  });
  observe.observe(document.querySelector('.pa-play'));
}
function updateReturn(){
  const s=data?.state;
  backToTurn.hidden=!aboveFold||!s||s.ended;
  if(!backToTurn.hidden){
    const urgent=s.actions.length&&!hiddenNight(s);
    backToTurn.textContent=(urgent?'轮到你了':'回到操作区')+' ↑   '+$('paTime').textContent;
  }
}

$('paCopy').onclick=async()=>{
  const url=location.origin+roomUrl(token);
  try{await navigator.clipboard.writeText(url);toast('邀请链接已复制，发给朋友就能加入');}
  catch{
    ask('分享房间号 '+data.code,'也可以长按下面的链接复制',()=>{});
    const field=make('input');field.value=url;field.readOnly=true;
    $('paConfirmBody').append(field);field.select();
  }
};
$('paTake').onclick=()=>post({op:'takeover'});
$('paCreate').onclick=()=>post({op:'create'});
$('paJoin').onsubmit=e=>{
  e.preventDefault();
  const code=$('paCode').value.trim();
  if(/^\d{6}$/.test(code))return post({op:'join',code});
  const found=code.match(/\/(wolf|spy|vote|bomb)\/([a-f0-9]{32})(?![a-f0-9])/);
  if(found){location.assign('/'+found[1]+'/'+found[2]);return;}
  toast('请输入 6 位房间号，或粘贴完整的聚会游戏邀请链接');
};
async function shareCode(code){
  const text='一起玩'+name+'，房间号 '+code+'。\n'+location.origin+roomUrl(token);
  if(navigator.share){
    try{await navigator.share({title:name,text});return;}
    catch(e){if(e.name==='AbortError')return;}
  }
  try{await navigator.clipboard.writeText(text);toast('房间号和邀请链接已复制');}
  catch{await $('paCopy').onclick();}
}
let queuing=false,pulsing=false,queueId=0;
function queueView(r){
  queuing=!!r;
  $('paOptions').hidden=$('paJoin').hidden=queuing;
  $('paQueue').hidden=!queuing;
  $('paWaiting').textContent=queuing?(r.waiting?'正在匹配 '+r.waiting+' / '+r.min+' 人，满员开局':'正在匹配…'):'';
}
async function match(op){
  if(!auth.user)return login(()=>match('queue'));
  if(op==='pulse'&&(!queuing||pulsing||document.hidden))return;
  const seq=++queueId,uid=auth.user.id;
  pulsing=true;
  if(op==='queue'){queueView({});$('paStop').disabled=true;}
  if(op==='cancel')$('paStop').disabled=true;
  try{
    const result=await api({op});
    if(seq!==queueId||uid!==auth.user?.id)return;
    if(result.matched){queuing=false;location.assign(roomUrl(result.matched));return;}
    queueView(result.cancelled?null:result);
    if(result.cancelled&&op==='pulse')toast('匹配已结束，可重新排队');
  }catch(e){
    if(seq!==queueId||uid!==auth.user?.id)return;
    if(e.status){queueView(null);toast(e.message);}
    else toast('连接中断，正在确认匹配进度');
    if(e.status===401)await auth.refresh();
  }finally{if(seq===queueId){pulsing=false;$('paStop').disabled=false;}}
}
$('paFast').onclick=()=>ask('匹配 '+min+' 人局？','和其他在线玩家一起玩，凑齐 '+min+' 人自动开始。等待时请保持页面打开。',()=>match('queue'));
$('paStop').onclick=()=>match('cancel');
if(!token)setInterval(()=>match('pulse'),2600);
window.addEventListener('pagehide',()=>{
  if(!queuing||!auth.user)return;
  fetch(base,{method:'POST',keepalive:true,headers:{'Content-Type':'application/json','X-SJ-CSRF':auth.csrf},body:JSON.stringify({op:'cancel'})}).catch(()=>{});
});


function init(){
  document.body.dataset.party=game;document.body.classList.toggle('pa-in-room',!!token);
  $('paFast').textContent='快速匹配 · '+min+' 人';
  document.title=name+' · 随手记';
  $('paName').textContent=$('partyTitle').textContent=name;
  $('paLead').textContent=lead;
  $('paKind').textContent=kind;
  $('paCount').textContent=min+'–12 人';
  $('paBack').href=home;
  if(token)$('paSceneArt').src='/assets/tableau-'+game+'.webp';else $('paArt').src=art(game);
  $('paLobby').hidden=!!token;$('paRoom').hidden=!token;
  for(const id of ['paRules','paHelp'])$(id).replaceChildren(...rules.map(r=>make('li',r)));
  for(const [key,[label,n]]of Object.entries(games)){
    if(key===game)continue;
    const a=make('a'),img=make('img'),span=make('span',label);
    span.append(make('small',n+'–12 人'));
    img.alt='';img.src=art(key);a.href='/'+key;a.append(img,span);$('paMore').append(a);
  }
  $('paFeed').querySelector('h2').textContent=({bomb:'猜数记录',spy:'发言与票数',wolf:'村庄纪事',vote:'往期揭晓'})[game];
}
async function api(payload){
  const res=await fetch(base+(token?'/'+token:''),{
    method:payload?'POST':'GET',credentials:'same-origin',cache:'no-store',
    headers:payload?{'Content-Type':'application/json','X-SJ-CSRF':auth.csrf}:{},
    body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout?.(10000)
  });
  const result=await res.json();
  if(!res.ok)throw Object.assign(Error(result.error||'请求失败'),{status:res.status});
  return result;
}
function login(resume){
  auth.open({purpose:'登录后即可和朋友一起玩'+name+'。',resume});
}
async function post(payload){
  if(busy)return;
  if(!auth.user)return login(()=>post(payload));
  const n=++serial;busy=true;
  $('paActions').setAttribute('aria-busy','true');
  try{
    const result=await api(payload);
    if(n!==serial)return;
    if(result.left){location.replace(home);return;}
    if(!token){location.assign(roomUrl(result.token));return;}
    render(result);
  }catch(e){
    if(n!==serial)return;
    toast(e.status?e.message:'发送失败，正在同步房间');
    if(e.status===401)await auth.refresh();
    else if(token)setTimeout(refresh,60);
  }finally{busy=false;$('paActions').removeAttribute('aria-busy');}
}
function recent(items){
  const area=$('paRecent');
  area.replaceChildren(...items.map(item=>{
    const a=make('a'),title=make('strong',item.host+' 的房间');
    a.href=roomUrl(item.token);
    title.append(make('small',item.code+' · '+item.count+' 人'));
    a.append(title,make('span',({playing:'继续对局',waiting:'等待开局',ended:'查看结果'})[item.status]+' →'));
    return a;
  }));
  if(!items.length)area.append(make('p',auth.user?'还没有房间。开房后可从这里返回，连续 3 小时没有行动的房间会自动关闭。':'登录后可查看最近的房间，掉线也能回来。'));
}
function preview(title,info,action){
  data=null;actionKey=sceneKey='';
  $('paRoom').dataset.phase='preview';$('paShowSeats').hidden=true;
  $('paSteps').hidden=$('paClock').hidden=true;spotlight(null);renderLog(null);expandLog(false);
  $('paRoom').classList.add('pa-preview');
  $('paConfirm').close();
  hideSecret();$('paSecret').hidden=true;
  $('paPrivate').replaceChildren();
  $('paTurn').textContent=name+' · '+min+'–12 人';
  $('paQuestion').textContent=title;$('paInfo').textContent=info;
  $('paCopy').hidden=$('paFeed').hidden=true;
  for(const id of ['paTime','paRoomCode','paPlayers','paLog'])$(id).replaceChildren();
  $('paActions').replaceChildren(action||button('返回分厅',()=>location.replace(home),'pa-primary'));
}
async function refresh(){
  if(loading||busy||document.hidden||!auth.user)return;
  loading=true;
  const n=++serial;
  try{
    const result=await api();
    if(n!==serial)return;
    if(token)render(result);else recent(result.items);
  }catch(e){
    if(n!==serial)return;
    if(e.status===401){await auth.refresh();return;}
    if(token&&[410,404,403].includes(e.status)){
      preview('这个房间无法加入',e.message);
      clearInterval(poller);
    }else toast(e.status?e.message:'连接中断，正在重试');
  }finally{loading=false;}
}
function render(r){
  if(r.preview){
    const {host,count,canJoin}=r.preview;
    const previewKey=JSON.stringify(r.preview);
    if(sceneKey===previewKey)return;
    preview(host+' 邀你一起玩',count+' / 12 人 · '+(canJoin?lead:'房间已满或正在游戏中，请等下一局。'),
      canJoin?button('加入房间',()=>post({op:'join'}),'pa-primary'):null);
    sceneKey=previewKey;
    return;
  }
  offset=r.now-Date.now();
  const s=r.state,host=auth.user.id===r.host;
  const key=JSON.stringify([r.match,r.revision,r.canTakeOver,r.offline]);
  const changed=r.match!==data?.match||s?.step!==data?.state?.step;
  data=r;
  if(sceneKey===key)return;
  sceneKey=key;
  $('paRoom').dataset.phase=s?.phase||'waiting';
  $('paShowSeats').hidden=!s;
  if(changed){hideSecret();expandLog(false);$('paLog').scrollTop=0;}
  roundRibbon(s);spotlight(s);
  $('paRoom').classList.remove('pa-preview');
  $('paRoomCode').textContent='房间号 '+r.code;$('paCopy').hidden=r.status!=='waiting';
  $('paTake').hidden=!r.canTakeOver;
  $('paLeave').textContent=r.status==='playing'?'暂离 · 保留座位':'离开房间';
  $('paLeave').onclick=()=>r.status==='playing'?
    ask('暂时离开？','倒计时会继续，可以从最近房间返回。',()=>location.assign(home)):
    ask('离开房间？',host?'下一位玩家将接任房主。没人留下时房间关闭。':'退出后需要重新加入。',()=>post({op:'leave'}));
  const seats=r.members.length;
  $('paMembersTitle').textContent=s?.ended&&s.players.some(p=>p.score!=null)?'最终排名':'房间成员';
  $('paSeats').textContent=s?(s.ended?'本局 '+s.players.length+' 人':s.players.filter(p=>!p.out).length+' 人在场'):seats+' / 12';
  let members=s?[...s.players]:[...r.members];
  if(s?.ended)members.sort((a,b)=>(b.score||0)-(a.score||0));
  $('paPlayers').replaceChildren(...members.map(p=>{
    const me=p.id===auth.user.id;
    const li=make('li',null,(me?'pa-me ':'')+(p.out?'pa-out':''));
    const who=make('span',p.name);
    if(me)who.append(make('b','我'));
    const subtitle=[p.id===r.host?'房主':'',p.status,r.offline.includes(p.id)&&!s?.ended?'暂离':''].filter(Boolean);
    if(subtitle.length)who.append(make('small',subtitle.join(' · ')));
    li.append(seat((s?.players||r.members).findIndex(m=>m.id===p.id)),who);
    if(['发言中','猜数中','猎人行动'].includes(p.status))li.classList.add('pa-on-turn');
    if(p.score!=null)li.append(make('strong',p.score+' 分'));
    else if(!s&&host&&!me)li.append(button('移除',()=>ask('移除 '+p.name+'？','对方仍可以通过邀请重新加入。',()=>post({op:'remove',id:p.id,revision:r.revision}))));
    return li;
  }));
  $('paTurn').textContent=s?(s.actions.length&&!['night','witch'].includes(s.phase)?'请操作 · ':'')+s.turn:'好友房 · '+seats+' 人已加入';
  $('paQuestion').textContent=s?.title||(seats<min?'还差 '+(min-seats)+' 人开局':'可以开局了');
  $('paInfo').textContent=s?.description||('让朋友在「'+name+'」输入房间号，或把邀请链接发给对方。');
  if(s?.phase==='guess'&&s.bounds){
    const [a,b]=s.bounds;
    $('paQuestion').textContent=a===b?'只剩 '+a:a+' – '+b;
    $('paInfo').textContent='含两端数字，超时自动猜。';
  }
  if(s?.phase==='night')$('paQuestion').textContent='天黑请闭眼';
  if(s?.phase==='witch')$('paQuestion').textContent='等待天亮';
  $('paSecret').hidden=!s?.secret;
  if(!s?.secret)hideSecret();
  else if(!$('paPrivate').hidden)showSecret(s);
  renderLog(s);
  const controls=JSON.stringify([r.match,s?.step,s?.actions,r.status,host,s&&!s.ended?null:r.revision]);
  if(actionKey!==controls){
    $('paConfirm').close();actionKey=controls;
    const el=$('paActions');el.replaceChildren();
    if(!s||s.ended){
      if(host){
        const start=button(s?'再来一局 · 返回准备':seats<min?'等待其他玩家':'开始游戏',()=>post({op:s?'reset':'start',revision:r.revision}),'pa-primary');
        start.disabled=!s&&seats<min;
        el.append(start);
      }else el.append(make('p',s?'等待房主开启下一局，也可以离开房间。':'等待房主开始游戏。'));
      if(!s)el.prepend(button('分享房间号 '+r.code,()=>shareCode(r.code),'pa-share'));
    }else if(s.actions.length)for(const a of s.actions)action(a,s,r.match,el);
    else el.append(make('p',s.turn.includes('已提交')?'已提交，等待其他人。':'请等待下一步，页面会自动更新。'));
  }
  $('paActions').hidden=hiddenNight(s);
  timer();
}
function action(a,s,match,el){
  const send=value=>post({op:'act',match,step:s.step,type:a.type,value});
  if(a.kind==='player'){
    const grid=make('div',null,'pa-targets');
    el.append(make('h2',a.label),grid);
    for(const id of a.options){
      const i=s.players.findIndex(p=>p.id===id),p=s.players[i];
      const pick=button('',()=>ask(a.label,'确认选择 '+(i+1)+' 号 '+p.name+'？提交后不可更改。',()=>send(id)));
      pick.append(seat(i),make('span',p.name+(id===auth.user.id?' · 我':'')));grid.append(pick);
    }
  }else if(a.kind==='button'){
    el.append(button(a.label,()=>ask(a.label,'确认后本次行动结束。',()=>send()),a.type==='pass'?'pa-pass':'pa-primary'));
  }else{
    const form=make('form',null,'pa-line'),input=make('input'),submit=make('button',a.label);
    input.placeholder=a.placeholder;input.required=true;input.autocomplete='off';input.setAttribute('aria-label',a.label);
    if(a.kind==='number'){input.type='number';input.inputMode='numeric';input.min=a.min;input.max=a.max;}
    else input.maxLength=60;
    form.append(input,submit);el.append(form);
    if(a.kind==='number')guessControl(form,input,a);
    form.onsubmit=e=>{e.preventDefault();send(input.value.trim());};
  }
}
function timer(){
  const s=data?.state,t=$('paTime');
  const clock=$('paClock');
  clock.hidden=!s?.deadline||!s.duration;
  if(!s?.deadline){t.textContent='';return;}
  if(!clock.hidden){clock.max=s.duration*1000;clock.value=Math.max(0,s.deadline-Date.now()-offset);}
  const secs=Math.max(0,Math.ceil((s.deadline-Date.now()-offset)/1000));
  t.classList.toggle('pa-urgent',secs<=5);
  t.textContent=secs+' 秒';
  clock.classList.toggle('pa-urgent',secs<=5);
}
function authChanged(){
  const id=auth.user?.id||0;
  if(id===authId)return;
  authId=id;serial++;queueView(null);actionKey=sceneKey='';
  if(token)preview(id?'正在连接房间…':'有人邀你一起玩',lead,button(id?'重新连接':'登录后查看房间',()=>id?refresh():login(refresh),'pa-primary'));
  else recent([]);
  if(id)refresh();
}
init();hideSecret();
const poller=setInterval(()=>{if(token&&auth.user)refresh();},1800);
setInterval(()=>{timer();updateReturn();},350);
document.addEventListener('visibilitychange',()=>{if(document.hidden){hideSecret();$('paConfirm').close();}else auth.refresh().then(refresh);});
window.addEventListener('pagehide',hideSecret);
window.addEventListener('pageshow',e=>{if(e.persisted){auth.refresh().then(refresh);}});
document.addEventListener('sj:auth-change',authChanged);
auth.ready.then(authChanged);
})();


