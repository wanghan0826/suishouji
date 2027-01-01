(() => {
'use strict';

const $=id=>document.getElementById(id);
const endpoint='/api/quizzes/graphics/focus';
const KEY='suishouji.quiz.v1.graphics.focus';
const L='ABCD';
const date=s=>String(s).padStart(2,'0');
const txt=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const shareButton='<button class="share" data-act="share" title="复制本题链接" aria-label="复制本题链接"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 15 6-6m-4.5-2 2-2a4.6 4.6 0 1 1 6.5 6.5l-2 2m-3.5 3.5-2 2A4.6 4.6 0 0 1 5 12.5l2-2"/></svg><span>复制题链</span></button>';

let theme;
try {theme=JSON.parse(localStorage.getItem('suishouji.appearance.v1')||'{}').theme} catch {}
document.documentElement.toggleAttribute('data-dark',theme?
 ['night','forest','sunset'].includes(theme):matchMedia('(prefers-color-scheme: dark)').matches);

function valid(data) {
 const {Q,T,pages}=data;
 return Array.isArray(Q) && Q.length===25 && Array.isArray(T) && T.length===5 &&
  T.every(t=>Array.isArray(t) && t.length>=4) &&
  Q.every((x,i)=>x.n===i+1 && x.cat===(i<10?Math.floor(i/2):i%5) &&
   x.kind===(i<10?i%2:Math.floor(i/5)) && x.pts===(i<10?2:i<15?6:i<20?10:0) &&
   Array.isArray(x.steps) && x.steps.length===[2,2,3,5,2][x.kind] &&
   Array.isArray(x.keys) && x.keys.length && x.keys.every(k=>/^x?[1-9][0-9]{0,2}$/.test(k) && Object.hasOwn(pages,k)) &&
   Array.isArray(x.pages) && x.pages.every(Number.isInteger) &&
   (i>=10 || Array.isArray(x.options) && x.options.length===4 && [0,1,2,3].includes(x.correct)));
}

async function load() {
 $('retry').hidden=true;
 $('main').setAttribute('aria-busy','true');
 $('message').textContent='正在加载 25 道练习题…';
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),20000);
 let data;
 try {
  const response=await fetch(endpoint,{signal:controller.signal,credentials:'same-origin'});
  if(!response.ok)throw Error();
  data=await response.json();
  if(!valid(data))throw Error();
 }catch{
  $('message').textContent='暂时无法加载五专题诊断卷。请稍后重试，或返回课程资料。';
  $('retry').hidden=false;
  return;
 }finally{
  clearTimeout(timer);
  $('main').setAttribute('aria-busy','false');
 }
 $('restart').hidden=false;
 startQuiz(data);
}

function startQuiz({Q,T,pages}){
const q=n=>Q[n-1];
let toastTimer;
async function copyQuestion(){
 const n=st.view==='start'?st.pos:st.last;
 const url=location.origin+location.pathname+'?q='+n;
 try{
  await navigator.clipboard.writeText(url);
  clearTimeout(toastTimer);
  $('toast').textContent='已复制第 '+n+' 题链接';
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>{$('toast').hidden=true},2000);
 }catch{
  dlg('复制第 '+n+' 题链接','<div class="content"><label for="share-url">长按或选中下方链接复制</label><input class="share-url" id="share-url" readonly></div>');
  $('share-url').value=url;
  $('share-url').select();
 }
}
function init(){return {view:'start',pos:1,answers:{},flags:{},locked:false,drafts:{},checked:{},solved:{},opened:{},passed:{},fixed:{},last:11}}
let st=init(),mem=true;
// Only restore expected progress fields. Drafts are assigned via textarea.value.
try {
 const saved=JSON.parse(localStorage.getItem(KEY)||'null');
 if(saved && typeof saved==='object'){
  if(['start','study','home'].includes(saved.view))st.view=saved.view;
  for(const [field,max] of [['pos',10],['last',25]]){
   const n=saved[field];
   if(Number.isInteger(n) && n>=1 && n<=max)st[field]=n;
  }
  st.locked=saved.locked===true;
  for(const {n,steps} of Q){
   const choice=saved.answers?.[n];
   if(n<=10 && [-1,0,1,2,3].includes(choice))st.answers[n]=choice;
   for(const field of ['flags','fixed','solved','opened','passed']) {
    if(saved[field]?.[n]===true) st[field][n]=true;
   }
   if(n>10 && typeof saved.drafts?.[n]==='string')st.drafts[n]=saved.drafts[n];
   if(n>10 && n<=20 && Array.isArray(saved.checked?.[n])) {
    st.checked[n]=steps.map((_,i)=>saved.checked[n][i]===true);
   }
  }
 }
}catch{mem=false}
function store(){try{localStorage.setItem(KEY,JSON.stringify(st))}catch{mem=false}$('note').textContent=mem?' 进度保存在本机浏览器。':' 本机存储不可用，请勿关闭页面。'}
const btn=(a,name,c='',disabled=false,attrs='')=>'<button data-act="'+a+'" class="'+c+'" '+(disabled?'disabled':'')+' '+attrs+'>'+name+'</button>';
const answered=n=>Object.hasOwn(st.answers,n), right=n=>st.answers[n]===q(n).correct, weak=n=>!right(n)||st.flags[n];
const totalDone=()=>Object.keys(st.answers).length, chosen=n=>st.answers[n]===-1?'不会':answered(n)?L[st.answers[n]]:'未答';
const bytopic=t=>[2*t+1,2*t+2,11+t,16+t,21+t];
const sum=(a)=>a.reduce((x,y)=>x+y,0),count=a=>a.filter(Boolean).length, getmarks=n=>n<=10?right(n)*2:n>20?0:2*count(st.checked[n]||[]);
const earned=()=>sum(Q.slice(0,20).map(r=>(r.n<=10||st.solved[r.n]?getmarks(r.n):0))),done=n=>n<=10?st.locked:Boolean(st.solved[n]), subsDone=()=>count(Q.slice(10,20).map(r=>done(r.n)));
const Img=k=>endpoint+'/images/'+encodeURIComponent(k), labels=['单选','单选','解答','计算','复测'],ranges=['1–5','6–10','11–16','17–18','19–20'];
let at=0,hide=true;
function go(view,n){
 const switching=!!document.querySelector('#main .prompt') && view!=='home';
 if($('popup').open)$('popup').close();
 st.view=view;
 if(view==='start')st.pos=n||st.pos;
 if(view==='study'){st.last=n||st.last;at=0;hide=(st.last>10)}
 paint();
 if(switching && (innerWidth<=800 || innerHeight<=800)){
  // Keep the next prompt in view rather than scrolling past the heading on each turn.
  const place=document.querySelector(view==='study'?'.tabs':'.cols');
  if(place){place.scrollIntoView({block:'start'});return}
 }
 window.scrollTo(0,0);
}
function paint(){
 let study=st.view==='study',start=st.view==='start';
 $('nav').innerHTML=btn(st.locked?'showkey':'start',st.locked?'选择结果':'10 道定位题',start?'active':'')+btn('overview',st.locked?'我的复习清单':'五个专题',st.view==='home'?'active':'')+(st.locked?btn('resume','继续做题',study?'active':''):'');
 if(start)diag();else if(study)learn();else overview();
 const query=start?'?q='+st.pos:study?'?q='+st.last:'';
 const url=location.pathname+query;
 if(location.pathname+location.search!==url){
  try{history.replaceState(null,'',url)}catch{}
 }
 store()
}
function intro(t,d,c=''){return '<div class=intro><div><h2>'+txt(t)+'</h2><p>'+txt(d)+'</p></div>'+c+'</div>'}
function dlg(title,body,tools='',big=false){
 $('popup').className=big?'big':'';$('dlgtitle').textContent=title;$('dlgtools').innerHTML=tools+btn('close','关闭');$('dlgbody').innerHTML=body;if(!$('popup').open)$('popup').showModal();$('popup').scrollTop=0
}
function diag(){
 const r=q(st.pos),n=r.n,a=st.answers[n],v=totalDone();
 if(st.locked){go('home');return}
 let opts=r.options.map((s,j)=>btn('pick:'+j,'<i>'+L[j]+'</i><span>'+txt(s)+'</span>','',false,'aria-pressed="'+(a===j)+'"')).join('');
 const sheet=Q.slice(0,10).map(({n:i})=>{
  const flagged=st.flags[i] || st.answers[i]===-1;
  const state=flagged?'待复习':answered(i)?'已答':'未答';
  const classes=(flagged?'flagged':answered(i)?'answered':'')+(i===n?' here':'');
  return btn('jump:'+i,date(i),classes,false,'aria-label="第 '+i+' 题，'+state+'"'+(i===n?' aria-current="step"':''));
 }).join('');
 let next=(v===10)?'生成复习清单':n===10?'去补未答题':'下一题 →';
 $('main').innerHTML=intro('先用 15 分钟，找出该看哪几页','每题只选一项。拿不准就勾选标记，猜对了也会提醒你回看。')+
 '<div class=cols><section class="card content"><div class="row spread topline"><span class=eyebrow>单选题　/　'+txt(T[r.cat][0])+'</span><div class=row><span class=num>'+date(n)+' / 10</span>'+shareButton+'</div></div><progress class=meter max="10" value="'+v+'" aria-label="选择题作答进度"></progress><p class=prompt>'+txt(r.q)+'</p><div class=choices>'+opts+'</div>'+
 '<div class="row spread skip"><label class=flag><input id=uncertain type=checkbox '+(st.flags[n]?'checked':'')+'>选了，但没把握</label>'+btn('skip',a===-1?'已记为不会':'暂时不会','',false,'aria-pressed="'+(a===-1)+'"')+'</div><div class="row spread thin">'+btn('prev','上一题','',n===1)+btn('forward',next,'pri',!answered(n))+'</div></section>'+
 '<aside class="card content"><div class="row spread"><h2>答题卡</h2><span class=sub>已答 '+v+' / 10</span></div><div class=numbers>'+sheet+'</div><div class=sub><span class=good>绿色为已答</span>　<span class=hot>橙色为待复习</span></div><div class=thin>'+btn('submit',v===10?'生成复习清单':'提前查看复习清单',v===10?'pri':'',!v)+'</div>'+
 '<div class=thin><h3>做完这 10 题以后</h3><ol class=stepslist><li><i>01</i><div><b>按错题回看 PPT</b><p>按错题和标记排序，点题号就能打开对应原图。</p></div></li><li><i>02</i><div><b>每个专题写两题</b><p>一道解答，一道计算。先在纸上写，再按步骤自评。</p></div></li><li><i>03</i><div><b>换一道题再试</b><p>每个专题还有一道不计分的复测题，检查能否独立做对。</p></div></li></ol></div></aside></div>';
 $('uncertain').addEventListener('change',e=>{st.flags[n]=e.target.checked;diag();store();$('uncertain').focus({preventScroll:true})});
}
function submit(){
 if(totalDone()<10){dlg('还有 '+(10-totalDone())+' 题未答','<div class=content><p>现在生成清单，未答的题会一并列为待复习。已作答的选择题将保留作为本次自测记录。</p><div class="row thin">'+btn('backfill','继续答题')+btn('commit','生成清单','pri')+'</div></div>');return}
 commit()
}
function commit(){st.locked=true;st.last=recommend(order()[0]);go('home')}
function trouble(t){
 let [a,b,c,d,e]=bytopic(t);
 if(done(e)&&st.passed[e]&&done(c)&&done(d)&&[a,b].every(n=>!weak(n)||st.fixed[n]))return 0;
 return sum([a,b].map(n=>weak(n)&&!st.fixed[n]?(right(n)?2:4):0))+sum([c,d].map(n=>done(n)?(q(n).pts-getmarks(n)):0))+(done(e)&&!st.passed[e]?5:0)
}
function recommend(t){
 let [a,b,c,d,e]=bytopic(t);
 return [a,b].find(n=>weak(n)&&!st.fixed[n])||[c,d].find(n=>!done(n))||e
}
function order(){return [0,1,2,3,4].sort((a,b)=>trouble(b)-trouble(a)||a-b)}
function overview(){
 let b=st.locked,rank=b?order():[0,1,2,3,4],mc=Q.slice(0,10).filter(r=>right(r.n)).length;
 let focus=rank.find(t=>bytopic(t).slice(0,2).some(n=>weak(n)&&!st.fixed[n])||bytopic(t).slice(2).some(n=>!done(n))||!st.passed[t+21]),next=focus==null?0:recommend(focus);
 let title=b?(next?'按这份清单复习':'五个专题都练完了'):'这一轮只看五个专题';
 let desc=b?'选择题按初次作答计分。解答与计算每个要点 2 分，复测只用来检验掌握情况。':'选择题可以先做。若已有明确的薄弱点，也可以直接点进该专题。';
 let html=intro(title,desc,b?btn('showkey','看单选对照表'):btn('start','回到定位题','pri'));
 if(b)html+='<div class=headstats><div class="stat card"><b>'+mc+' / 10</b><span>单选答对</span></div><div class="stat card"><b>'+subsDone()+' / 10</b><span>大题已自评</span></div><div class="stat card"><b>'+earned()+' / 100</b><span>已获自测分</span></div></div>';
 if(b&&next){
  const r=q(next);
  html+='<div class="callout row spread"><div><b>下一步　'+txt(T[focus][0])+' · '+txt(r.title)+'</b><p>翻到精读第 '+r.pages.join('、')+' 页。'+txt(r.look)+'</p></div>'+btn('learn:'+next,'去第 '+date(next)+' 题 →','pri')+'</div>';
 }
 html+='<div class="row spread sectionlabel"><h2>'+(b?'按需复习':'专题题单')+'</h2><span class=sub>打开题目即可查看对应的 PPT 原页。</span></div>';
 for(const t of rank){
  let ns=bytopic(t),[a,c,d,e,f]=ns,miss=ns.slice(0,2).filter(n=>weak(n)&&!st.fixed[n]),weakSub=ns.slice(2,4).filter(n=>done(n)&&getmarks(n)<q(n).pts),target=miss[0]||((!done(f)||!st.passed[f])&&weakSub[0]),going=recommend(t);
  let text=b?target?'回看精读第 '+q(target).pages.join('、')+' 页。'+q(target).look:done(f)?st.passed[f]?'已通过复测。'+T[t][3]:'复测没做对，回看第 '+q(f).pages.join('、')+' 页。':T[t][3]:T[t][2];
  let links=ns.map(n=>{
   if(!b&&n<=10)return btn('jump:'+n,date(n)+' 选择');
   const r=q(n),status=n<=10?(st.fixed[n]?'已看':!right(n)?'回看':st.flags[n]?'存疑':'答对'):done(n)?(n>20?st.passed[n]?'通过':'再练':getmarks(n)+'分'):labels[r.kind];
   let color=n<=10?weak(n)&&!st.fixed[n]?'missed':'got':done(n)?n>20?!st.passed[n]?'missed':'got':getmarks(n)===r.pts?'got':'missed':'';
   return btn('learn:'+n,date(n)+' '+status,color)
  }).join('');
  html+='<section class="card topic"><div><div class="eyebrow '+(b&&trouble(t)?'hot':'')+'">'+(b?(trouble(t)?'优先回看':done(f)&&st.passed[f]?'复测通过':'继续练习'):'专题 '+date(t+1))+'</div><h2>'+txt(T[t][0])+'</h2><p class="mini sub">精读 '+ranges[t]+' 页</p></div><div><p><b>'+txt(T[t][1])+'</b></p><p class=sub>'+txt(text)+'</p><div class=row>'+links+'</div></div><div class=actions>'+btn('learn:'+(b?going:d),b&&miss.length?'打开题目与原页':b&&going===f?(done(f)&&st.passed[f]?'查看复测':'复测一下'):'开始大题',b&&next===going?'pri':'')+'</div></section>'
 }
 $('main').innerHTML=html
}


function showkey(){
 if(!st.locked)return;
 let html='<section class=content><p class=sub>左边是你的作答，右边是参考答案。点题号看解析和课件原页。</p>';
 for(let r of Q.slice(0,10)){
  let n=r.n;
  html+='<div class="row spread keys">'+btn('learn:'+n,date(n)+'　'+txt(r.title),weak(n)&&!st.fixed[n]?'missed':'got')+'<span>'+chosen(n)+'　→　<b>'+L[r.correct]+'</b></span><span class="'+(weak(n)&&!st.fixed[n]?'hot':'good')+'">'+(st.fixed[n]?'已看':right(n)?st.flags[n]?'存疑':'正确':'回看')+'</span></div>'
 }
 dlg('单选对照表',html+'</section>')
}
const startHint=[
 '先画一张两行表。两行分别写 Gouraud、Phong，三列分别写计算位置、插值对象、计算次数。想想三角形放大后哪一列的数会变。',
 '先在 xz 平面上画出视点和近面的中点，连成一条射线。第二个点离视点是第一个点的几倍？',
 '把一个未知点 X 代入甲的矩阵。从最右边开始，什么样的 X 能在第一次平移后落到原点？',
 '先在数轴上标出旧下臂中心和旧关节的位置。从中心向两侧各量新杆长的一半，与目标位置比较。',
 '沿圆筒走一圈，分别写出 s 略小于 1 和略大于 0 时取到的颜色。改变寻址方式后，源图的左右两列会变吗？',
 '写两行算式分别代入 d=2 和 d=4。先算衰减系数，再把环境项与受衰减的两项分开。',
 '先用 w=−z 写矩阵第四行。近面上，横向两端除以 w 后要变成 −1 和 1。用这两个条件找第一行。',
 '先算 P−C，再转动这个差向量并加回 C。接下来由眼睛指向目标的反方向定相机的正 z 轴。',
 '先把两次绕同一方向的相对转角相加，画出第二段在世界坐标里的方向。由中心退回半段就到肘。',
 '先将负数坐标写成 s−⌊s⌋，再在数轴上标出四个中心。采样点在哪两个中心之间？'
];
function learn(){
 const n=st.last,r=q(n),t=r.cat,a=st.answers[n],mc=n<=10,redo=n>20;
 if(mc&&!st.locked)return go('start',n);
 let nav=bytopic(t).map(k=>btn(!st.locked&&k<=10?'jump:'+k:'learn:'+k,date(k)+' '+labels[q(k).kind],k===n?'active':'')).join('');
 let h=intro(T[t][0],T[t][1],btn('overview',st.locked?'返回复习清单':'返回专题'))+'<div class=tabs>'+nav+'</div>';
 h+='<div class=practice><section class="card content"><div class="row spread topline"><span class=eyebrow>'+labels[r.kind]+' '+date(n)+'　/　'+txt(r.title)+'</span><div class=row><span class=pill>'+(redo?'复测不计分':done(n)?getmarks(n)+' / '+r.pts+' 分':r.pts+' 分')+'</span>'+shareButton+'</div></div><p class=prompt>'+txt(r.q)+'</p>';
 let slideLink=btn('unhide','看 PPT 原页');
 if(mc){
  h+='<div class="sub '+(weak(n)?'hot':'good')+'">你的作答　'+chosen(n)+(st.flags[n]?'（没把握）':'')+'　　 参考答案　'+L[r.correct]+'</div>';
  h+=r.options.map((s,i)=>'<div class="reviewopt '+(i===r.correct?'hit':i===a?'bad':'')+'"><strong>'+L[i]+'</strong><span>'+txt(s)+'</span>'+(i===r.correct?'<b>正确</b>':a===i?'<b>你的选择</b>':'')+'</div>').join('');
  h+='<div class=explain><h3>怎么判断</h3>'+r.steps.map(z=>'<p>'+txt(z)+'</p>').join('')+'</div><div class=tip>'+txt(r.tip)+'</div>';
  let pending=bytopic(t).slice(0,2).find(k=>k!==n&&weak(k)&&!st.fixed[k]);
  h+='<div class="thin row spread">'+slideLink+btn('fixed',pending?'看懂了，接着看第 '+pending+' 题 →':'看懂了，去做解答题 →','pri')+'</div>';
 }else{
  h+='<label class=sub for=draft>可以在纸上写，也可以在这里留草稿。</label><textarea id=draft class=draft placeholder="写下你的判断、算式或卡住的地方。"></textarea>';
  if(!st.opened[n]){
   if(!redo)h+='<details><summary>卡住了，先看一步提示</summary><p class=tip>'+txt(startHint[n-11])+'</p></details>';
   h+='<div class="row spread">'+slideLink+btn('open',redo?'核对答案':'展开解析并自评','pri')+'</div>'
  }else{
   h+='<div class="row spread">'+slideLink+btn('collapse','收起解析','plain')+'</div>';
   if(redo){
    h+='<div class="explain thin" id=mark><h3>独立复测</h3>'+r.steps.map(z=>'<p>'+txt(z)+'</p>').join('')+'</div><div class=tip>'+txt(r.tip)+'</div>';
    h+='<div class="row thin">'+btn('pass:0','还没掌握，回看原页',done(n)&&!st.passed[n]?'missed':'')+btn('pass:1','能独立做对，返回清单','pri')+'</div>';
    if(done(n)&&!st.passed[n])h+='<div class="thin row">'+btn('learn:'+(t+11),'回看解答题')+btn('learn:'+(t+16),'回看计算题')+btn('collapse','再试一次')+'</div>'
   }else{
    h+='<div class="explain thin" id=mark><div class="row spread"><h3>只勾自己独立写对的步骤</h3><b id=points class=good>'+getmarks(n)+' / '+r.pts+' 分</b></div><p class=sub>每步 2 分。看完解析才会的，先留空。</p>'+r.steps.map((s,i)=>'<label class=rubric><input type=checkbox data-step="'+i+'" '+((st.checked[n]||[])[i]?'checked':'')+'><span><strong>'+date(i+1)+'</strong>'+txt(s)+'</span></label>').join('')+'</div><div class=tip>'+txt(r.tip)+'</div>';
    h+='<div class="row spread thin">'+btn('gradehome','保存自评并返回')+btn('grade',r.kind===2?'完成自评，去计算 →':'完成自评，去复测 →','pri')+'</div>';
   }
  }
 }
 $('main').innerHTML=h+'</section><aside id=slidebox class="card pcard"></aside></div>';slide();
 if(!mc)$('draft').value=st.drafts[n]||''
}
function slide(){
 let r=q(st.last),k=r.keys[at],p=pages[k];
 let html='<div class=ptop><div class="row spread"><span class=eyebrow>课件原页　·　'+(at+1)+' / '+r.keys.length+'</span><span class=sub>'+txt(p.full)+'</span></div><h3>'+txt(p.name)+'　'+txt(p.title)+'</h3><p class=sub>'+txt(r.look)+'</p></div>';
 html+=hide?btn('unhide','先试着写出思路<br>点此打开课件原页','stage closed'):btn('zoom','<img alt="'+txt(p.title)+'" src="'+Img(k)+'">','stage');
 html+='<div class=pagebar>'+r.keys.map((v,i)=>btn('page:'+i,txt(pages[v].name),'',false,'aria-pressed="'+(i===at)+'"')).join('')+'</div>';
 if(!hide)html+='<div class="pictool row spread">'+btn('hide','收起课件')+btn('zoom','放大看图')+'</div>';
 $('slidebox').innerHTML=html
}
function zoom(){
 let r=q(st.last),k=r.keys[at],p=pages[k];
 let tools=(r.keys.length>1?btn('zoomstep:-1','上一页','',at===0)+btn('zoomstep:1','下一页','',at===r.keys.length-1):'')+btn('scale','切换大小');
 dlg(p.name+'　'+p.title+'　·　'+p.full,'<img id=bigimage alt="'+txt(p.title)+'" src="'+Img(k)+'">',tools,true);
 $('bigimage').addEventListener('click',e=>e.currentTarget.classList.toggle('zoom'));
 $('dlgbody').scrollTo(0,0)
}
function openPage(){hide=false;slide();if(window.innerWidth<=800)$('slidebox').scrollIntoView({block:'start'})}
function reset(){dlg('要清空本轮记录吗？','<div class=content><p>清空之后会回到第一题。本机这份练习里的作答、草稿和自评都会被删除。</p><div class="row thin">'+btn('close','保留进度')+btn('erase','确认清空','danger')+'</div></div>')}
document.addEventListener('input',e=>{if(e.target.id==='draft'){st.drafts[st.last]=e.target.value;store()}});
document.addEventListener('change',e=>{
 if(!e.target.hasAttribute('data-step'))return;
 let n=st.last,i=Number(e.target.dataset.step);
 (st.checked[n]??=[])[i]=e.target.checked;
 $('points').textContent=getmarks(n)+' / '+q(n).pts+' 分';
 if(done(n))document.querySelector('.pill').textContent=$('points').textContent;
 store()
});
document.addEventListener('click',e=>{
 const node=e.target.closest('button[data-act]');if(!node||node.disabled)return;
 const [act,arg]=node.dataset.act.split(':'),a=Number(arg),n=st.last,t=q(n).cat;
 switch(act){
 case 'close':$('popup').close();break;
 case 'share':copyQuestion();break;
 case 'showkey':showkey();break;
 case 'overview':go('home');break;
 case 'resume':go('study',st.last);break;
 case 'start':go('start');break;
 case 'jump':go(st.locked?'study':'start',a);break;
 case 'learn':go('study',a);break;
 case 'pick':
  st.answers[st.pos]=a;diag();store();
  document.querySelector('.choices [aria-pressed=true]').focus({preventScroll:true});
  break;
 case 'skip':st.answers[st.pos]=-1;st.flags[st.pos]=false;diag();store();break;
 case 'prev':go('start',Math.max(1,st.pos-1));break;
 case 'forward':if(totalDone()===10){submit();break}if(st.pos<10){go('start',st.pos+1);break}
 // Continue with the first unanswered question.
 case 'backfill':go('start',Q.slice(0,10).find(r=>!answered(r.n))?.n||1);break;
 case 'submit':submit();break;
 case 'commit':commit();break;
 case 'reset':reset();break;
 case 'erase':st=init();go('start',1);break;
 case 'fixed':st.fixed[n]=true;go('study',bytopic(t).slice(0,2).find(v=>weak(v)&&!st.fixed[v])||t+11);break;
 case 'unhide':openPage();if(innerWidth>800&&$('slidebox').getBoundingClientRect().bottom<innerHeight*.45)$('slidebox').scrollIntoView({block:'start'});break;
 case 'page':at=a;hide=false;slide();break;
 case 'hide':hide=true;slide();break;
 case 'zoom':zoom();break;
 case 'retry-image':slide();if($('popup').open)zoom();break;
 case 'scale':$('bigimage')?.classList.toggle('zoom');break;
 case 'zoomstep':at+=a;slide();zoom();break;
 case 'open':st.opened[n]=true;paint();if($('mark').getBoundingClientRect().top>innerHeight*.65)$('mark').scrollIntoView({block:'start'});break;
 case 'collapse':st.opened[n]=false;paint();window.scrollTo(0,0);break;
 case 'grade':case 'gradehome':st.solved[n]=true;go(act==='grade'?'study':'home',n+5);break;
 case 'pass':st.solved[n]=true;st.passed[n]=!!a;if(a)go('home');else{paint();openPage()}break;
 }
});

document.addEventListener('error',e=>{
 const image=e.target;
 if(!(image instanceof HTMLImageElement) || !image.isConnected)return;
 if(!image.closest('.stage') && image.id!=='bigimage')return;
 const target=image.closest('.stage') || image;
 target.outerHTML='<div class="errorbox"><p>课件原页加载失败</p>'+btn('retry-image','重试')+'</div>';
},true);
$('popup').addEventListener('keydown',e=>{
 if(!$('popup').classList.contains('big'))return;
 if(e.key==='ArrowLeft' && at>0){e.preventDefault();at--;slide();zoom()}
 if(e.key==='ArrowRight' && at+1<q(st.last).keys.length){e.preventDefault();at++;slide();zoom()}
});

// Shared URLs contain only a question number. Answers and drafts stay in this browser.
const target=Number(new URLSearchParams(location.search).get('q'));
if(Number.isInteger(target) && target>=1 && target<=25){
 go(target<=10 && !st.locked?'start':'study',target);
}else{
 go(st.view);
}
}

$('retry').addEventListener('click',load);
load();
})();
