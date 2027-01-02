(() => {
'use strict';
const $=id=>document.getElementById(id);
const endpoint='/api/quizzes/graphics/short';
const key='suishouji.quiz.v1.graphics.short';
const pad=n=>String(n).padStart(2,'0');
let theme;
try {theme=JSON.parse(localStorage.getItem('suishouji.appearance.v1')||'{}').theme} catch {}
document.documentElement.toggleAttribute('data-dark',theme?
  ['night','forest','sunset'].includes(theme):matchMedia('(prefers-color-scheme: dark)').matches);
let toastTimer;
function toast(msg){
  clearTimeout(toastTimer);
  $('toast').textContent=msg;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,2400);
}
async function load(){
  $('reload').hidden=true;
  $('message').textContent='正在加载 20 道简答题…';
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),20000);
  let bank;
  try{
    const res=await fetch(endpoint,{signal:controller.signal});
    if(!res.ok)throw Error(res.status===404?'inactive':'failed');
    bank=await res.json();
    if(bank.groups.length!==4 || bank.items.length!==20 ||
      !bank.items.every((r,i)=>r.n===i+1 && r.a.length===3 && r.keys.length &&
        r.keys.length===r.refs.length && r.keys.every(k=>/^(?:[1-9]|[1-5]\d|6[0-7])$/.test(k))))throw Error();
  }catch(e){
    $('message').textContent=e.message==='inactive'?'简答题暂未开放，可先练习上方的五专题或分章题。':'暂时无法加载题库，请检查网络后重试。';
    $('reload').hidden=false;
    return;
  }finally{clearTimeout(timer)}
  $('loading').hidden=true;
  $('session').hidden=$('practice').hidden=$('reset').hidden=false;
  start(bank);
}

function start({items,groups}){
  const valid=n=>Number.isInteger(n) && n>=1 && n<=items.length;
  const fresh=()=>items.map(()=>({draft:'',marks:[false,false,false],done:false}));
  let pos=1, rows=fresh(), trial=null, page=0, canSave=true;
  const active=()=>rows[pos-1];
  const current=()=>items[pos-1];
  const score=r=>r.marks.filter(Boolean).length;
  const missed=r=>r.done && score(r)<3;
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if(valid(saved?.pos))pos=saved.pos;
    if(Array.isArray(saved?.rows))rows.forEach((r,i)=>{
      const s=saved.rows[i];
      if(typeof s?.draft==='string')r.draft=s.draft.slice(0,4000);
      r.marks=r.marks.map((_,j)=>s?.marks?.[j]===true);
      r.done=s?.done===true;
    });
  }catch{}
  function save(){
    try{localStorage.setItem(key,JSON.stringify({pos,rows}))}catch{canSave=false}
    $('storage').textContent=canSave?'草稿和自评进度保存在当前浏览器。':'当前浏览器无法保存进度，关闭页面前请备份草稿。';
  }
  const buttons=items.map(r=>{
    const b=document.createElement('button');
    b.textContent=pad(r.n);
    b.title=r.title;
    b.onclick=()=>jump(r.n);
    return b;
  });
  groups.forEach((s,i)=>{
    const h=document.createElement('h3'),box=document.createElement('div');
    h.textContent=s;
    box.className='numbers';
    box.append(...buttons.slice(i*5,i*5+5));
    $('groups').append(h,box);
  });
  function update(){
    const done=rows.filter(r=>r.done).length,left=rows.filter(missed).length;
    $('stat').textContent='已自评 '+done+' / 20　·　待复习 '+left+' 题';
    $('progress').value=done;
    $('mastered').textContent='答全 '+(done-left)+' 题';
    $('todo').disabled=done===20;
    $('todo').textContent=done===20?'已全部自评':'继续未答题 →';
    $('retry').disabled=!left;
    $('retry').textContent=left?'重练漏答题（'+left+'）':'重练漏答题';
    buttons.forEach((b,i)=>{
      const r=rows[i],here=i+1===pos;
      b.className=(here?'here ':'')+(r.done?(missed(r)?'flagged':'answered'):'');
      b.setAttribute('aria-current',here?'step':'false');
      b.setAttribute('aria-label','第 '+(i+1)+' 题 '+items[i].title+'，'+
        (r.done?(missed(r)?'待复习':'答全'):'未自评'));
    });
    const count=trial ? trial.filter(Boolean).length : score(active());
    $('points').textContent=count+' / 3 个要点';
    $('status').textContent=count===3?'三个要点都答到了':'漏答 '+(3-count)+' 个要点';
    $('grade').textContent=trial?'完成本题重练':pos===20?'完成自评，查看题单':'完成自评，下一题';
    save();
  }
  function reveal(show){
    $('answer').hidden=!show;
    $('reveal').textContent=show?'收起参考答案':'展开答案并自评';
    $('reveal').setAttribute('aria-expanded',String(show));
    if(show)$('answer').scrollIntoView({block:'nearest'});
  }
  function jump(n,retry=false,initial=false){
    if(!valid(n))return;
    trial=retry?[false,false,false]:null;
    pos=n;
    const q=current(),r=active();
    history.replaceState(null,'','?q='+pos);
    $('title').textContent=(retry?'重练 ':'简答 ')+pad(pos)+'　/　'+q.title;
    $('question').textContent=q.q;
    $('draft').value=retry?'':r.draft;
    $('draft').placeholder=retry?'重新作答。开始输入后会替换上一次的草稿。':'写下你的答案…';
    $('refs').textContent='课件出处　'+q.ref;
    $('prev').disabled=pos===1;
    $('next').disabled=pos===items.length;
    $('steps').replaceChildren();
    q.a.forEach((a,i)=>{
      const label=document.createElement('label'),input=document.createElement('input'),span=document.createElement('span');
      label.className='rubric';
      span.textContent=a;
      input.type='checkbox';
      input.checked=(trial||r.marks)[i];
      input.onchange=()=>{(trial||r.marks)[i]=input.checked;update()};
      label.append(input,span);
      $('steps').append(label);
    });
    $('tip').textContent='提醒　'+q.note;
    reveal(false);
    update();
    if(!initial){
      $('question').focus({preventScroll:true});
      if($('task').getBoundingClientRect().top<0)$('task').scrollIntoView({block:'start'});
    }
  }
  function sheet(){
    $('sheet').focus({preventScroll:true});
    $('sheet').scrollIntoView({block:'nearest'});
  }
  // Keep the recorded result until the student submits a new self-assessment.
  const repeat=n=>jump(n,true);
  $('draft').oninput=()=>{active().draft=$('draft').value;save()};
  $('reveal').onclick=()=>reveal($('answer').hidden);
  $('prev').onclick=()=>jump(pos-1);
  $('next').onclick=()=>jump(pos+1);
  $('menu').onclick=sheet;
  $('todo').onclick=()=>jump(rows.findIndex(r=>!r.done)+1);
  $('retry').onclick=()=>repeat(rows.findIndex(missed)+1);
  $('grade').onclick=()=>{
    if(trial)active().marks=trial.slice();
    active().done=true;
    update();
    if(trial){
      const n=rows.findIndex((r,i)=>i+1!==pos && missed(r))+1;
      if(n)return repeat(n);
      trial=null;
      update();
      toast(rows.some(missed)?'本轮结束，可继续重练':'全部漏答题都已答全');
    }else if(pos<items.length)return jump(pos+1);
    sheet();
  };
  $('reset').onclick=()=>{
    if(confirm('清空这 20 道简答题的草稿和自评记录？其他题库不会受影响。')){
      rows=fresh();jump(1);toast('已重置本套进度');
    }
  };
  $('share').onclick=async()=>{
    const url=location.origin+'/review/graphics/short?q='+pos;
    try{await navigator.clipboard.writeText(url);toast('已复制第 '+pos+' 题链接')}
    catch{window.prompt('复制本题链接',url)}
  };

  function zoom(big){
    $('bigimage').classList.toggle('zoom',big);
    $('zoom').textContent=big?'适应':'放大';
    $('dlgbody').scrollTo(0,0);
  }
  function slide(i){
    const {refs,keys}=current();
    if(!refs[i])return;
    page=i;
    $('prior').disabled=!i;
    $('later').disabled=i===refs.length-1;
    $('slideName').textContent=refs[i]+'　（'+(i+1)+' / '+refs.length+'）';
    $('picerror').hidden=true;
    $('zoom').disabled=false;
    const img=$('bigimage');
    img.hidden=false;
    img.alt=refs[i]+' 页';
    zoom(false);
    img.src=endpoint+'/images/'+keys[i];
    Array.from($('pages').children).forEach((b,j)=>{
      if(j===i)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    });
  }
  $('view').onclick=()=>{
    $('pages').replaceChildren();
    current().refs.forEach((name,i)=>{
      const b=document.createElement('button');b.textContent=name;
      b.onclick=()=>slide(i);$('pages').append(b);
    });
    slide(0);$('popup').showModal();
  };
  $('bigimage').onerror=()=>{
    $('bigimage').hidden=$('zoom').disabled=true;
    $('picerror').hidden=false;
  };
  $('loadpic').onclick=()=>slide(page);
  $('zoom').onclick=$('bigimage').onclick=()=>zoom(!$('bigimage').classList.contains('zoom'));
  $('prior').onclick=()=>slide(page-1);
  $('later').onclick=()=>slide(page+1);
  $('close').onclick=()=>$('popup').close();
  $('popup').onkeydown=e=>{
    if($('bigimage').classList.contains('zoom'))return;
    if(e.key==='ArrowLeft')slide(page-1);
    if(e.key==='ArrowRight')slide(page+1);
  };
  const requested=Number(new URL(location.href).searchParams.get('q'));
  jump(valid(requested)?requested:pos,false,true);
}
$('reload').onclick=load;
load();
})();
