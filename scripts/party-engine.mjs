import {randomInt} from 'node:crypto';

export const games = {
  wolf: {name:'狼人杀', min:6, max:12},
  spy: {name:'谁是卧底', min:4, max:12},
  bomb: {name:'数字炸弹', min:2, max:12},
  vote: {name:'谁最可能', min:3, max:12}
};

const pairs = [
  '火锅 串串香','奶茶 咖啡','可乐 雪碧','蛋糕 面包','麻辣烫 冒菜','豆浆 牛奶',
  '烧烤 烤肉','布丁 果冻','汉堡 三明治','薯条 薯片','煎饼 手抓饼','水饺 馄饨',
  '汤圆 元宵','冰淇淋 雪糕','橙子 橘子','草莓 樱桃','菠萝 榴莲','西瓜 哈密瓜',
  '柠檬 蜂蜜','酱油 醋','白菜 生菜','辣椒 芥末','拉面 米粉','年糕 糍粑',
  '早餐 夜宵','食堂 餐厅','超市 便利店','图书馆 自习室','旅馆 民宿','海边 泳池',
  '电影院 剧院','游乐园 动物园','医院 药店','操场 体育馆','教室 会议室','厨房 餐厅',
  '猫 狗','狮子 老虎','海豚 鲸鱼','蜜蜂 蝴蝶','熊猫 北极熊','企鹅 鸭子',
  '太阳 月亮','闪电 雷声','下雨 下雪','台风 龙卷风','湖泊 河流','森林 公园',
  '手机 平板','键盘 鼠标','相机 手机','耳机 音箱','冰箱 空调','电梯 扶梯',
  '耳环 项链','帽子 头盔','口罩 围巾','雨伞 雨衣','手表 闹钟','拖鞋 凉鞋',
  '钢笔 铅笔','日记 作文','漫画 小说','演唱会 音乐节','吉他 小提琴','钢琴 电子琴',
  '篮球 排球','羽毛球 网球','足球 橄榄球','滑板 滑雪','跑步 竞走','跳绳 踢毽子',
  '公交车 地铁','火车 高铁','自行车 电动车','飞机 直升机','出租车 网约车','轮船 帆船',
  '红包 礼物','生日 过年','暑假 寒假','考试 面试','上班 上课','毕业 开学',
  '微信 短信','直播 视频','表情包 贴纸','点赞 收藏','群聊 私聊','密码 验证码',
  '狼人杀 谁是卧底','象棋 围棋','麻将 扑克','拼图 积木','侦探 警察','导演 演员'
];

const prompts = [
  '出门五分钟就开始想家','把宿舍钥匙锁在宿舍里','在群里发完消息才发现发错群了',
  '嘴上说随便，心里已经选好了店','一张照片拍半小时','旅行前做一份超详细的攻略',
  '背着大家偷偷练歌','在陌生城市碰见老同学','明明很困还要再玩一把',
  '说马上到，其实刚换好鞋','把冷笑话讲到自己先笑出眼泪','给小区的猫都起好名字',
  '凭一句歌词猜出歌名','吃火锅时默默给全桌人夹菜','在地铁上坐过站',
  '把最后一口好吃的留给别人','买一堆文具舍不得用','在人群里第一个发现朋友换了发型',
  '点一杯饮料就能聊一下午','因为天气好临时决定去看海','把待办事项做成表格',
  '开导航也能走反方向','看到落日就掏出手机','连续一周吃同一家店',
  '把新游戏的规则讲得最明白','在家复刻餐厅里的招牌菜','通宵追完一整部剧',
  '在合照里闭上眼睛','打游戏的时候突然开始唱歌','把自己的零食分给全桌人',
  '记得所有朋友的生日','用表情包聊完一整段对话','把奶茶摇到洒出来',
  '一个人逛完一整座美术馆','周末一觉睡到下午','在桌游里藏不住自己的身份',
  '在大家都没反应过来的时候接住梗','随身带充电宝和纸巾','比赛前超紧张，上场后超稳',
  '逛超市忘了最初想买什么','在聚会结束后把所有照片整理好','成为朋友圈里的美食地图',
  '听前奏就开始跟着打拍子','和第一次见面的人聊成朋友','在下雨天穿白鞋出门',
  '写作业时把桌面彻底收拾一遍','因为一张电影票收藏整套周边','说好早睡结果刷到凌晨',
  '看到打折就囤一大箱','在迷路时意外发现好吃的小店','提前好几天准备惊喜礼物',
  '因为拍照忘了吃饭','把植物养成一片小森林','在路边停下来听完一首歌',
  '在 KTV 点了歌却拉着别人一起唱','临出发才开始收行李','说好只逛逛，结果提着大包小包回家',
  '在厨房做出一道从没见过的新菜','坐过山车时全程面无表情','把大家的口头禅学得最像'
];

const fail = (message,status=400) => { throw Object.assign(new Error(message),{status}); };
const pick = a => a[randomInt(a.length)];
function shuffled(items) {
  const a=items.slice();
  for(let i=a.length-1;i>0;i--){
    const j=randomInt(i+1);
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}
const alive = s => s.players.filter(p=>!p.out);
const player = (s,id) => s.players.find(p=>p.id===id);
const byRole = (s,role) => alive(s).find(p=>p.role===role);
const ids = list => list.map(p=>p.id);
const names = (s,list) => list.map(id=>player(s,id).name).join('、');
function log(s,text){
  s.log.push(text);
  if(s.log.length>100)s.log.shift();
}
function enter(s,phase,seconds,now){
  s.phase=phase;
  s.step++;
  s.duration=seconds;
  s.deadline=seconds ? now+seconds*1000 : 0;
  s.answers={};
}
function finish(s,title,description){
  enter(s,'end',0,0);
  s.ended=true;
  s.result={title,description};
  log(s,title+' · '+description);
}
function leaders(s){
  const high=Math.max(...s.players.map(p=>p.score));
  return {high,top:ids(s.players.filter(p=>p.score===high))};
}
// No voter IDs are included in the tally. Missing votes and explicit passes are abstentions.
function tally(s,candidates){
  const counts=new Map(candidates.map(id=>[id,0]));
  for(const target of Object.values(s.answers))if(counts.has(target))counts.set(target,counts.get(target)+1);
  const high=Math.max(0,...counts.values());
  const top=high?candidates.filter(id=>counts.get(id)===high):[];
  const summary=candidates.filter(id=>counts.get(id)).map(id=>player(s,id).name+' '+counts.get(id)+' 票').join('，');
  return {counts,top,high,summary:summary||'无人得票'};
}

export function startGame(game,players,now=Date.now()){
  if(typeof game!=='string'||!Object.hasOwn(games,game))fail('未知的聚会游戏');
  const {min,max,name}=games[game];
  if(!Array.isArray(players)||players.length<min||players.length>max)fail(name+'需要 '+min+'–'+max+' 人');
  if(players.some(p=>!Number.isSafeInteger(p?.id)||p.id<=0||typeof p.name!=='string'||!p.name.trim())||
     new Set(ids(players)).size!==players.length)fail('玩家信息不完整或重复');
  const s={game,players:players.map(({id,name})=>({id,name,out:false,score:0})),
    step:0,round:1,log:[],ended:false};
  const n=players.length;
  if(game==='bomb'){
    s.next=randomInt(n);
    newBomb(s,now);
  }else if(game==='vote'){
    s.prompts=shuffled(prompts).slice(0,5);
    newQuestion(s,now);
  }else if(game==='spy'){
    const [common,spy]=shuffled(pick(pairs).split(' '));
    const count=n>=8?2:1;
    shuffled(s.players).forEach((p,i)=>{
      p.role=i<count?'卧底':'平民';
      p.word=i<count?spy:common;
    });
    s.common=common;s.spy=spy;s.stalemates=0;
    log(s,'本局有 '+count+' 名卧底。只看自己的词，不要念出原词。');
    speeches(s,now);
  }else{
    const count=n===12?4:n>=9?3:2;
    const roles=[...Array(count).fill('狼人'),'预言家','女巫','猎人'];
    shuffled(s.players).forEach((p,i)=>{p.role=roles[i]||'平民';});
    s.save=true;s.poison=true;s.inspections=[];
    log(s,'本局有 '+count+' 狼、预言家、女巫、猎人各 1 人，平民 '+(n-count-3)+' 人。');
    newNight(s,now);
  }
  return s;
}

// Number bomb: inclusive bounds keep even the last remaining number playable.
function newBomb(s,now){
  s.low=1;s.high=100;s.bomb=randomInt(1,101);
  log(s,'第 '+s.round+' 轮 · '+s.players[s.next].name+' 先猜');
  enter(s,'guess',18,now);
}
function guess(s,n,now,auto=false){
  const p=s.players[s.next];
  const message=p.name+(auto?' 超时自动猜了 ':' 猜了 ')+n;
  if(n!==s.bomb){
    if(n<s.bomb)s.low=n+1;else s.high=n-1;
    log(s,message+'，'+(n<s.bomb?'偏小':'偏大')+'，还剩 '+s.low+'–'+s.high);
    s.next=(s.next+1)%s.players.length;
    enter(s,'guess',18,now);
    return;
  }
  s.reveal=message+'，踩中炸弹！';
  log(s,s.reveal);
  for(const other of s.players)if(other!==p)other.score++;
  if(s.round===3){
    const {high,top}=leaders(s);
    finish(s,'数字炸弹 · '+(top.length>1?'并列第一':'本局冠军'),s.reveal+' 最高分 '+high+' 分：'+names(s,top)+'。');
  }else enter(s,'boom',5,now);
}

function newQuestion(s,now){
  s.question='谁最可能'+s.prompts[s.round-1]+'？';
  log(s,'第 '+s.round+' 题 · '+s.question);
  enter(s,'question',25,now);
}
function countQuestion(s,now){
  const {counts,top,summary,high}=tally(s,ids(s.players));
  for(const p of s.players){
    p.votes=counts.get(p.id);
    p.score+=p.votes;
  }
  s.reveal=high?names(s,top)+' 获得最高票（'+high+' 票）':'本题无人投票';
  log(s,s.reveal+' · '+summary);
  if(s.round===s.prompts.length){
    const {high,top}=leaders(s);
    finish(s,'五题揭晓',s.question+s.reveal+'。'+(high?'累计最高：'+names(s,top)+'，共 '+high+' 票。':'本局没有有效投票。'));
  }else enter(s,'reveal',7,now);
}

// The same speaking queue and two-stage ballot are used by both deduction games.
function speeches(s,now){
  const group=alive(s);
  const first=randomInt(group.length);
  s.queue=ids([...group.slice(first),...group.slice(0,first)]);
  log(s,'第 '+s.round+' 轮 · 从 '+player(s,s.queue[0]).name+' 开始发言');
  enter(s,'speech',35,now);
}
function say(s,text,now){
  const p=player(s,s.queue.shift());
  log(s,p.name+'：'+(text||'（跳过发言）'));
  if(s.queue.length)enter(s,'speech',35,now);
  else{
    s.candidates=ids(alive(s));
    enter(s,'ballot',25,now);
  }
}
function countBallot(s,now){
  const {top,summary}=tally(s,s.candidates);
  log(s,(s.phase==='runoff'?'加投':'投票')+' · '+summary);
  if(top.length>1&&s.phase==='ballot'){
    s.candidates=top;
    log(s,'平票，请在 '+names(s,top)+' 中再投一次。');
    enter(s,'runoff',25,now);
    return;
  }
  const out=top.length===1?player(s,top[0]):null;
  if(out){
    out.out=true;
    log(s,out.name+' 被投出局'+(s.game==='spy'?'，身份是'+out.role:''));
  }else log(s,'本轮无人出局。');
  if(s.game==='spy'){
    s.stalemates=out?0:s.stalemates+1;
    const spies=alive(s).filter(p=>p.role==='卧底').length;
    const result=!spies?'平民获胜':spies*2>=alive(s).length?'卧底获胜':s.stalemates>=2?'连续两轮无人出局，平局':'';
    if(result)finish(s,result,'平民词「'+s.common+'」 · 卧底词「'+s.spy+'」 · 卧底：'+names(s,ids(s.players.filter(p=>p.role==='卧底'))));
    else{s.round++;speeches(s,now);}
  }else if(out?.role==='猎人')hunter(s,out,'night',now);
  else afterDeaths(s,'night',now);
}

function newNight(s,now){
  log(s,'第 '+s.round+' 夜 · 天黑请闭眼');
  enter(s,'night',30,now);
}
function resolveNight(s,now){
  const targets=ids(alive(s).filter(p=>p.role!=='狼人'));
  const oracle=byRole(s,'预言家');
  if(oracle&&s.answers[oracle.id]){
    const target=player(s,s.answers[oracle.id]);
    s.inspections.push({id:target.id,result:target.role==='狼人'?'狼人':'好人'});
  }
  // Seer inspections must never be counted as a wolf's choice.
  if(oracle)delete s.answers[oracle.id];
  const {top}=tally(s,targets);
  s.victim=pick(top.length?top:targets);
  if(byRole(s,'女巫')&&(s.save||s.poison))enter(s,'witch',20,now);
  else dawn(s,'pass',null,now);
}
function dawn(s,choice,target,now){
  const deaths=[];
  if(choice==='save')s.save=false;
  else deaths.push(s.victim);
  if(choice==='poison'){
    s.poison=false;
    if(!deaths.includes(target))deaths.push(target);
  }
  // Order cannot expose which player was attacked or poisoned.
  const out=s.players.filter(p=>deaths.includes(p.id));
  for(const p of out)p.out=true;
  log(s,'天亮了 · '+(out.length?names(s,ids(out))+' 出局':'昨晚是平安夜'));
  const shot=out.find(p=>p.role==='猎人'&&p.id!==target);
  if(shot)hunter(s,shot,'day',now);
  else afterDeaths(s,'day',now);
}
function hunter(s,p,next,now){
  s.hunter=p.id;s.afterShot=next;
  log(s,p.name+' 是猎人，可带走一名玩家。');
  enter(s,'hunter',20,now);
}
function shoot(s,target,now){
  if(target){player(s,target).out=true;log(s,'猎人开枪，'+player(s,target).name+' 出局。');}
  else log(s,'猎人放弃开枪。');
  afterDeaths(s,s.afterShot,now);
}
function afterDeaths(s,next,now){
  const wolves=alive(s).filter(p=>p.role==='狼人').length;
  if(!wolves||wolves*2>=alive(s).length){
    const roles=s.players.map(p=>p.name+'（'+p.role+'）').join('、');
    finish(s,!wolves?'好人获胜':'狼人获胜',roles);
  }else if(next==='night'){s.round++;newNight(s,now);}
  else speeches(s,now);
}

// A single allow-list drives both the screen and server-side validation. Night
// actions and the persons having acted at night never enter shared player data.
const button=(type,label)=>({type,label,kind:'button'});
const target=(type,label,options)=>({type,label,kind:'player',options});
const isVote=s=>['ballot','runoff','question'].includes(s.phase);
const submitted=(s,p)=>Object.hasOwn(s.answers,p.id);
function actionsFor(s,p){
  if(s.ended||submitted(s,p))return [];
  if(s.phase==='hunter'&&s.hunter===p.id)return [
    target('shoot','开枪带走',ids(alive(s))),button('pass','放弃开枪')
  ];
  if(p.out)return [];
  const others=alive(s).filter(q=>q.id!==p.id);
  switch(s.phase){
    case 'guess':
      if(s.players[s.next]===p)return [{
        type:'guess',label:'猜数字',kind:'number',placeholder:s.low+'–'+s.high,min:s.low,max:s.high
      }];
      break;
    case 'speech':
      if(s.queue[0]===p.id)return [
        {type:'say',label:'发言',kind:'text',placeholder:s.game==='wolf'?'说说你的判断（60 字以内）':'描述你的词，不能直接说出原词'},
        button('pass','跳过发言')
      ];
      break;
    case 'question':
      return [target('vote','投给谁',ids(s.players)),button('pass','弃票')];
    case 'runoff':
    case 'ballot':
      return [target('vote','投票出局',s.candidates.filter(id=>id!==p.id)),button('pass','弃票')];
    case 'night':
      if(p.role==='狼人')return [target('attack','选择袭击目标',ids(others.filter(q=>q.role!=='狼人')))];
      if(p.role==='预言家'){
        const options=ids(others.filter(q=>!s.inspections.some(r=>r.id===q.id)));
        if(options.length)return [target('inspect','查验身份',options),button('pass','暂不查验')];
      }
      break;
    case 'witch':
      if(p.role==='女巫'){
        const a=[];
        if(s.save&&(s.victim!==p.id||s.round===1))a.push(button('save','用解药救人'));
        if(s.poison)a.push(target('poison','使用毒药',ids(others)));
        return [...a,button('pass','今晚不用药')];
      }
      break;
  }
  return [];
}

function number(value){
  if(typeof value==='string'&&/^[0-9]+$/.test(value))value=Number(value);
  if(!Number.isSafeInteger(value))fail('请输入有效整数');
  return value;
}
function speechText(s,p,value){
  if(typeof value!=='string'||/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))fail('发言中请不要使用换行或隐藏字符');
  const text=value.normalize('NFKC').trim();
  if(!text||[...text].length>60)fail('请写下 1–60 字的发言');
  if(s.game==='spy'&&text.replace(/[\s\p{P}\p{S}]/gu,'').includes(p.word))fail('不能说出自己的原词，换个方式描述吧');
  return text;
}
export function act(s,userId,input,now=Date.now()){
  const p=player(s,userId);
  if(!p)fail('仅本局玩家可操作',403);
  if(s.ended||now>=s.deadline||input?.step!==undefined&&input.step!==s.step)fail('这一步已结束，请查看最新进度',409);
  const a=actionsFor(s,p).find(item=>item.type===input?.type);
  if(!a)fail('当前无法这样操作，请确认是否轮到你或已提交',409);
  let value=input.value;
  if(a.kind==='number'||a.kind==='player'){
    value=number(value);
    if(a.kind==='player'&&!a.options.includes(value))fail('请选择可选的玩家');
    if(a.kind==='number'&&(value<a.min||value>a.max))fail('请在 '+a.min+'–'+a.max+' 之间猜一个整数');
  }else if(a.kind==='text')value=speechText(s,p,value);
  else value=null;

  switch(s.phase){
    case 'guess':guess(s,value,now);break;
    case 'speech':say(s,value,now);break;
    case 'witch':dawn(s,a.type,value,now);break;
    case 'hunter':shoot(s,value,now);break;
    case 'night':
      s.answers[p.id]=value;
      if(!alive(s).some(q=>actionsFor(s,q).length))resolveNight(s,now);
      break;
    default:
      s.answers[p.id]=value;
      if(alive(s).every(q=>submitted(s,q))){
        if(s.phase==='question')countQuestion(s,now);
        else countBallot(s,now);
      }
  }
  return true;
}

// Advance from the actual expiry, so a room can catch up on reconnect even
// when none of its players kept a browser in the foreground.
export function tick(s,now=Date.now()){
  const before=s.step;
  while(!s.ended&&now>=s.deadline){
    const at=s.deadline;
    switch(s.phase){
      case 'guess':guess(s,randomInt(s.low,s.high+1),at,true);break;
      case 'boom':s.round++;newBomb(s,at);break;
      case 'question':countQuestion(s,at);break;
      case 'reveal':s.round++;newQuestion(s,at);break;
      case 'speech':say(s,null,at);break;
      case 'ballot':
      case 'runoff':countBallot(s,at);break;
      case 'night':resolveNight(s,at);break;
      case 'witch':dawn(s,'pass',null,at);break;
      case 'hunter':shoot(s,null,at);break;
      default:fail('对局阶段无效');
    }
  }
  return s.step!==before;
}

function privateInfo(s,p){
  if(s.game==='spy')return '你的词是「'+p.word+'」';
  if(s.game!=='wolf')return '';
  const info=['你的身份：'+p.role];
  if(p.role==='狼人'){
    const wolves=alive(s).filter(q=>q.role==='狼人'&&q.id!==p.id);
    if(wolves.length)info.push('在场狼队友：'+names(s,ids(wolves)));
    if(!p.out&&s.phase==='night'){
      for(const q of wolves)if(s.answers[q.id])info.push(q.name+' 选择了 '+player(s,s.answers[q.id]).name);
    }
  }else if(p.role==='预言家'){
    for(const {id,result} of s.inspections)info.push(player(s,id).name+' 是'+result);
  }else if(p.role==='女巫'){
    info.push('解药 '+(s.save?1:0)+' 瓶，毒药 '+(s.poison?1:0)+' 瓶');
    if(!p.out&&s.phase==='witch'&&s.save){
      info.push('今晚遇袭：'+player(s,s.victim).name);
      if(p.id===s.victim&&s.round!==1)info.push('仅首夜可自救');
    }
  }else if(p.role==='猎人')info.push('出局时可以开枪，中毒时不能开枪');
  if(s.phase==='night'&&s.answers[p.id])info.push('已选择 '+player(s,s.answers[p.id]).name);
  return info.join(' · ');
}
function publicPlayer(s,p){
  const entry={id:p.id,name:p.name,out:p.out};
  if(s.game==='bomb'||s.game==='vote')entry.score=p.score;
  if(s.ended&&p.role)entry.status=p.role;
  else if(s.phase==='hunter'&&p.id===s.hunter)entry.status='猎人行动';
  else if(p.out)entry.status='已出局';
  else if(isVote(s))entry.status=submitted(s,p)?'已提交':'待投票';
  else if(s.game==='vote')entry.status='本题 '+p.votes+' 票';
  else if(s.phase==='speech'&&p.id===s.queue[0])entry.status='发言中';
  else if(s.phase==='guess'&&p===s.players[s.next])entry.status='猜数中';
  return entry;
}
function heading(s){
  switch(s.phase){
    case 'end':return [s.result.title,s.result.description,'本局已结束'];
    case 'guess':return [
      s.low===s.high?'只剩 '+s.low:'猜 '+s.low+'–'+s.high+' 之间的数',
      '共 3 轮，含两端数字。踩雷者本轮不得分，其余人各得 1 分。超时自动猜。',
      '轮到 '+s.players[s.next].name
    ];
    case 'boom':return [s.reveal,'其他玩家各得 1 分，下一轮由踩雷的人先猜。','下一轮即将开始'];
    case 'question':return [s.question,'匿名投票，可以选自己。每收到一票加 1 分。','第 '+s.round+' / 5 题'];
    case 'reveal':return [s.reveal,s.question,'下一题即将开始'];
    case 'night':return [
      '第 '+s.round+' 夜 · 天黑请闭眼','狼人选择目标，预言家同时查验。狼队按多数决定，平票随机选择。','夜间行动'
    ];
    case 'witch':return ['第 '+s.round+' 夜 · 等待天亮','女巫每晚最多使用一瓶药，仅首夜可自救。','夜间行动'];
    case 'hunter':return ['猎人请决定','猎人可以带走一位在场玩家，或选择不开枪。','轮到 '+player(s,s.hunter).name];
    case 'speech':return [
      s.game==='spy'?'轮流描述':'白天发言',
      s.game==='spy'?'说出一个特征，别直接说出你的词。连续两轮无人出局将平局。':'看看昨晚的结果，分享你的推理。狼人数达到好人数时狼人获胜。',
      '轮到 '+player(s,s.queue[0]).name+' 发言'
    ];
    case 'ballot':return ['投票出局','选出最可疑的一位，不能投自己。最高票平局时再投一次。','匿名投票'];
    case 'runoff':return ['平票加投','在 '+names(s,s.candidates)+' 中再投一次，仍平票则本轮无人出局。','匿名投票'];
  }
}
export function viewGame(s,userId){
  const p=player(s,userId);
  if(!p)fail('仅本局玩家可查看',403);
  const [title,description,turn]=heading(s);
  const v={phase:s.phase,step:s.step,round:s.round,deadline:s.deadline,ended:s.ended,
    title,description,turn,players:s.players.map(q=>publicPlayer(s,q)),
    actions:actionsFor(s,p),log:s.log.slice()};
  // Only public bounds and settled counts belong in shared visualizations.
  v.duration=s.duration??null;
  if(s.phase==='guess')v.bounds=[s.low,s.high];
  if(s.game==='vote'&&(s.phase==='reveal'||s.ended)){
    for(const entry of v.players)entry.votes=player(s,entry.id).votes;
  }
  if(!s.ended){
    if(s.game==='wolf')v.myRole=p.role;
    if(isVote(s))v.turn=(submitted(s,p)?'已提交':'匿名投票')+' · '+Object.keys(s.answers).length+'/'+alive(s).length;
    if(s.phase==='night'&&submitted(s,p))v.turn='已提交 · 夜间行动';
    const round=s.game==='vote'?'第 '+s.round+' / 5 题':s.game==='bomb'?'第 '+s.round+' / 3 轮':'第 '+s.round+' 轮';
    v.turn=round+' · '+v.turn;
    if(p.out&&!v.actions.length)v.turn='你已出局 · '+v.turn;
    const secret=privateInfo(s,p);
    if(secret)v.secret=secret;
  }
  return v;
}
