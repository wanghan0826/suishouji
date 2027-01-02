(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const id=location.pathname.split('/')[3];
  const api='/api/reviews/'+id, file=api+'/preview';
  const root=$('content'), panel=$('scroll');
  const aborter=new AbortController(), {signal}=aborter;
  const opts={cache:'no-store',signal,credentials:'same-origin'};
  const node=(tag,text,cls)=>{
    const n=document.createElement(tag);
    if(text!=null)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  };
  const makeLink=(href,text)=>{
    const a=node('a',text);a.href=href;return a;
  };
  let toastTimer;
  function toast(text){
    clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;
    toastTimer=setTimeout(()=>$('toast').hidden=true,2600);
  }
  function fail(msg){
    $('notice').hidden=false;$('notice').textContent=msg;
    const retry=node('button','重新加载');retry.onclick=()=>location.reload();$('notice').append(retry);
  }
  async function read(url){
    const reply=await fetch(url,opts);
    if(!reply.ok)throw Error('无法读取资料');
    return reply;
  }
  addEventListener('pagehide',e=>{if(!e.persisted)aborter.abort();});
  addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  let pageNo=1,scale=1;
  $('share').onclick=async()=>{
    const url=new URL(location.href);
    if(root.classList.contains('pages'))url.hash='page='+pageNo;
    try{await navigator.clipboard.writeText(url.href);toast('已复制当前链接');}
    catch{window.prompt('复制预览链接',url.href);}
  };
  function setupZoom(adjust,min=.65){
    $('tools').hidden=false;
    const zoomTo=v=>{
      scale=Math.max(min,Math.min(3,Math.round(v*100)/100));
      $('scale').textContent=scale===1?'适宽':Math.round(scale*100)+'%';
      $('plus').disabled=scale>=3;$('minus').disabled=scale<=min;
      adjust();
    };
    $('plus').onclick=()=>zoomTo(scale+.25);
    $('minus').onclick=()=>zoomTo(scale-.25);
    $('scale').onclick=()=>zoomTo(1);
    let pending;
    addEventListener('resize',()=>{clearTimeout(pending);pending=setTimeout(adjust,140);});
  }
  async function photo(meta){
    const img=node('img');img.alt=meta.title;img.src=file;
    await img.decode();
    root.className='photo';root.append(img);
    const width=()=>{img.style.width=Math.round(scale*Math.min(panel.clientWidth-22,img.naturalWidth))+'px';};
    setupZoom(width);width();
  }
  async function questions(meta){
    const focused=meta.quizPath==='/review/graphics/focus';
    const short=meta.quizPath==='/review/graphics/short';
    const suffix=focused?'/focus':short?'/short':'';
    const data=await (await read('/api/quizzes/'+meta.course+suffix)).json();
    const rows=focused?data.Q:data.items;
    root.className='bank';
    const filter=node('input',null,'filter');filter.type='search';
    filter.placeholder='搜索这 '+rows.length+' 道题的题干或专题';filter.setAttribute('aria-label','搜索题目');
    root.append(filter);
    const articles=rows.map((r,i)=>{
      const article=node('article'),header=node('div');
      const topic=focused?data.T[r.cat][0]:short?r.title:r.topic;
      const kind=focused?['单选','单选','解答','计算','复测'][r.kind]:short?'简答':r.kind;
      const url=meta.quizPath+(focused||short?'?q='+r.n:'#'+encodeURIComponent(r.id));
      header.append(node('h2',String(i+1).padStart(2,'0')+'　'+kind+' · '+topic),makeLink(url,'做这题 →'));
      article.append(header,node('p',r.q));
      if(r.options?.length){
        const list=node('ol');
        for(const choice of r.options)list.append(node('li',choice));
        article.append(list);
      }
      root.append(article);
      return article;
    });
    const empty=node('p','没有找到相关题目，换个关键词试试。');empty.hidden=true;root.append(empty);
    filter.oninput=()=>{
      const q=filter.value.trim().toLowerCase();let n=0;
      for(const card of articles){
        card.hidden=!card.textContent.toLowerCase().includes(q);
        if(!card.hidden)n++;
      }
      empty.hidden=!!n;
    };
  }
  async function handout(){
    const raw=await (await read(file)).text();
    const frame=node('iframe');frame.setAttribute('sandbox','');frame.title='静态讲义预览';
    // Only the byte-verified static handout is returned here. No scripts or active navigation.
    frame.srcdoc=raw.replace('</head>','<style>nav,button,.screen,.onlyweb,.answerstrip{display:none!important}body{padding-top:0!important}body main{margin-top:0!important}</style></head>');
    root.className='legacy';root.append(frame);
    toast('当前为静态预览，下载原件后可使用计时功能');
  }
  async function pdf(){
    const lib=await import('/vendor/pdfjs-5.4.624/pdf.min.js');
    lib.GlobalWorkerOptions.workerSrc='/vendor/pdfjs-5.4.624/pdf.worker.min.js';
    const worker=lib.getDocument({url:file,isEvalSupported:false,enableXfa:false,useWasm:false,
      isOffscreenCanvasSupported:false,rangeChunkSize:262144,maxImageSize:32*1024*1024,
      cMapUrl:location.origin+'/vendor/pdfjs-5.4.624/cmaps/',cMapPacked:true,useSystemFonts:true});
    signal.addEventListener('abort',()=>worker.destroy(),{once:true});
    worker.onPassword=(update,reason)=>{
      const pass=prompt(reason===lib.PasswordResponses.INCORRECT_PASSWORD?'密码不正确，请重新输入':'请输入文档密码');
      if(pass==null){worker.destroy();fail('文档已加密，请输入密码后预览或下载原件。');}
      else update(pass);
    };
    const doc=await worker.promise;
    const first=await doc.getPage(1),natural=first.getViewport({scale:1});
    const total=doc.numPages;
    if(!Number.isSafeInteger(total)||total<1||total>10000)throw Error('文件页数过多');
    root.className='pages';$('paging').hidden=false;$('tools').hidden=false;
    $('count').textContent='/ '+total;
    $('notice').hidden=true;
    const ratio=natural.height/natural.width;
    const sheets=[],active=new Map();
    let width,epoch=0;
    const pending=new Set();
    let running=0;
    const firstVisible=()=> {
      let lo=0,hi=total-1;
      const y=panel.getBoundingClientRect().top+panel.clientHeight*.28;
      while(lo<hi){
        const mid=Math.floor((lo+hi)/2);
        if(sheets[mid].getBoundingClientRect().bottom<y)lo=mid+1;
        else hi=mid;
      }
      return lo+1;
    };
    function sync(n){
      pageNo=n;
      if(document.activeElement!==$('number'))$('number').value=n;
      $('prev').disabled=n===1;$('next').disabled=n===total;
    }
    function go(n){
      n=Math.min(total,Math.max(1,Math.round(Number(n)||1)));
      const target=sheets[n-1];
      panel.scrollTop+=target.getBoundingClientRect().top-panel.getBoundingClientRect().top-8;
      panel.scrollLeft=0;sync(n);$('number').value=n;
    }
    function links(page,wrap,viewport,rec){
      page.getAnnotations({intent:'display'}).then(annotations=>{
        if(active.get(wrap)!==rec)return;
        for(const entry of annotations.slice(0,300)){
          if(entry.subtype!=='Link'||!entry.dest||!Array.isArray(entry.rect))continue;
          const [x1,y1,x2,y2]=viewport.convertToViewportRectangle(entry.rect);
          const link=node('button',null,'inside');
          link.title='跳转到文档内对应页面';link.setAttribute('aria-label',link.title);
          Object.assign(link.style,{left:Math.min(x1,x2)+'px',top:Math.min(y1,y2)+'px',
            width:Math.abs(x2-x1)+'px',height:Math.abs(y2-y1)+'px'});
          link.onclick=async()=>{
            try{
              const d=typeof entry.dest==='string'?await doc.getDestination(entry.dest):entry.dest;
              const index=Number.isInteger(d[0])?d[0]:await doc.getPageIndex(d[0]);
              if(index>=0&&index<total)go(index+1);
            }catch{toast('无法跳转到该页');}
          };
          wrap.append(link);
        }
      }).catch(()=>{});
    }
    function forget(wrap){
      pending.delete(wrap);
      const rec=active.get(wrap);
      if(!rec)return;
      active.delete(wrap);rec.task?.cancel();
      wrap.replaceChildren();
      if(rec.canvas)rec.canvas.width=rec.canvas.height=0;
      rec.page?.cleanup();
    }
    async function render(wrap){
      const rec={};active.set(wrap,rec);
      try{
        const page=await doc.getPage(+wrap.dataset.page);
        if(active.get(wrap)!==rec)return;
        rec.page=page;
        const unit=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(width/unit.width,6800/unit.height)});
        const dpr=Math.min(Math.max(devicePixelRatio,1.5),2.5,6900/viewport.width,6900/viewport.height,
          Math.sqrt(5000000/(viewport.width*viewport.height)));
        if(!Number.isFinite(dpr)||dpr<=0)throw Error();
        wrap.style.aspectRatio=unit.width+'/'+unit.height;
        wrap.style.width=viewport.width+'px';
        wrap.dataset.ratio=unit.height/unit.width;
        const canvas=rec.canvas=node('canvas');
        canvas.width=Math.ceil(viewport.width*dpr);canvas.height=Math.ceil(viewport.height*dpr);
        canvas.setAttribute('aria-label','第 '+page.pageNumber+' 页');
        rec.task=page.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport,transform:[dpr,0,0,dpr,0,0]});
        await rec.task.promise;
        if(active.get(wrap)!==rec)return;
        wrap.replaceChildren(canvas);links(page,wrap,viewport,rec);
      }catch{
        if(active.get(wrap)!==rec)return;
        const retry=node('button','本页加载失败，点此重试');
        retry.onclick=()=>{forget(wrap);pending.add(wrap);pump();};wrap.replaceChildren(retry);
      }
    }
    function pump(){
      while(pending.size&&running<2){
        const wrap=pending.values().next().value;pending.delete(wrap);
        if(active.has(wrap))continue;
        running++;render(wrap).finally(()=>{running--;pump();});
      }
    }
    let observer;
    function layout(){
      const n=pageNo,run=++epoch;
      observer?.disconnect();pending.clear();for(const wrap of active.keys())forget(wrap);
      width=Math.max(150,Math.floor(Math.min(panel.clientWidth-(innerWidth>680?22:12),natural.width>natural.height?1200:920)*scale));
      for(const wrap of sheets){
        wrap.style.width=Math.min(width,6800/+wrap.dataset.ratio)+'px';
      }
      go(n);
      observer=new IntersectionObserver(rows=>{
        if(run!==epoch)return;
        for(const {target,isIntersecting} of rows){
          if(isIntersecting)pending.add(target);else forget(target);
        }
        pump();
      },{root:panel,rootMargin:'380px 0px'});
      for(const sheet of sheets)observer.observe(sheet);
    }
    const fragment=document.createDocumentFragment();
    for(let i=1;i<=total;i++){
      const wrap=node('div',null,'sheet');
      wrap.dataset.page=i;wrap.dataset.ratio=ratio;
      wrap.setAttribute('aria-label','第 '+i+' 页');wrap.style.aspectRatio=natural.width+'/'+natural.height;
      sheets.push(wrap);fragment.append(wrap);
    }
    root.append(fragment);
    setupZoom(layout);
    $('prev').onclick=()=>go(pageNo-1);$('next').onclick=()=>go(pageNo+1);
    $('number').onfocus=e=>e.target.select();
    $('number').onchange=e=>go(e.target.value);
    $('number').onkeydown=e=>{if(e.key==='Enter'){go(e.target.value);e.target.blur();}};
    document.addEventListener('keydown',e=>{
      if(e.target.matches('input,button')||e.altKey||e.ctrlKey||e.metaKey)return;
      if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();go(pageNo+(e.key==='ArrowRight'?1:-1));}
    });
    let tick=false;
    panel.addEventListener('scroll',()=>{
      if(!tick){tick=true;requestAnimationFrame(()=>{tick=false;sync(firstVisible());});}
    },{passive:true});
    pageNo=Math.max(1,Math.min(total,Number(/^#page=(\d+)$/.exec(location.hash)?.[1])||1));
    layout();
    addEventListener('hashchange',()=>go(/^#page=(\d+)$/.exec(location.hash)?.[1]||1));
  }
  async function show(){
    const res=await fetch(api+'/info',opts);
    if(res.status===404){
      $('name').textContent='资料暂不可用';$('notice').textContent='资料未公开、已下架或不存在。';return;
    }
    if(!res.ok)throw Error();
    const {item:m}=await res.json();
    document.body.dataset.course=m.course;
    document.title=m.title+' · 随手记预览';
    $('name').textContent=m.title;$('name').title=m.filename;
    $('type').textContent=m.courseName+'　/　'+m.ext.toUpperCase()+'　·　'+(m.size>=1048576?(m.size/1048576).toFixed(1)+' MB':Math.ceil(m.size/1024)+' KB');
    $('back').href='/review/'+m.course;
    $('save').href=api+'/download';$('save').download=m.filename;
    $('share').hidden=$('save').hidden=false;
    if(m.quizPath || m.companionPath){
      $('quiz').hidden=false;$('quiz').href=m.quizPath || m.companionPath;
      if($('quiz').pathname==='/review/graphics/short')$('quiz').textContent='简答 20 题';
    }
    if(m.onlineQuiz){
      await questions(m);
    }else if(m.ext==='pdf')await pdf();
    else if(['png','jpg','jpeg','webp'].includes(m.ext))await photo(m);
    else if(['txt','md','sql'].includes(m.ext)){
      const res=await read(file);
      const pre=node(m.ext==='sql'?'pre':'article',null,'reading');
      // Append long notes on demand instead of forcing a single layout of a 50 MB text file.
      const text=await res.text(),more=node('button','继续阅读');let pos=0;
      const add=()=>{
        let end=Math.min(text.length,pos+65536);
        if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;
        pre.append(document.createTextNode(text.slice(pos,end)));pos=end;more.hidden=pos===text.length;
      };
      root.append(pre,more);more.onclick=add;add();
    }else if(m.ext==='html')await handout();
    else {
      const data=await (await read(file)).arrayBuffer();
      await window.renderOfficePreview(root,data,m.ext,signal);
      const reset=e=>{if(e.target.closest('.ofv-controls'))panel.scrollTop=0;};
      root.addEventListener('change',reset);
      root.addEventListener('click',reset);
    }
    $('notice').hidden=true;
  }
  show().catch(error=>{
    if(signal.aborted)return;
    if(!$('save').hidden){
      $('tools').hidden=true;root.replaceChildren();
      fail('无法在当前浏览器中预览这份资料。可以重试，或下载原件查看。');
    }else{$('name').textContent='未能读取资料';fail('暂时无法连接资料库，请稍后重试。');}
  });
})();
