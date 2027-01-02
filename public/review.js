(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const auth = window.SJAuth;
  const course = document.body.dataset.course;
  const overview = course==='all';
  if(course==='graphics'){
    $('quizLabel').textContent='分章 120 题';
    document.querySelector('.course-trail').insertBefore($('copyPage'),$('switchCourse'));
  }
  const labels = {notes:'笔记',slides:'课件',exercises:'习题',other:'其他'};
  const statuses = {pending:'待审核',approved:'已通过',rejected:'已退回',archived:'已下架'};
  const list = $('reviewRows');
  let category = '', page = 1, revision = 0, delay, toastTimer, mine=false;
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text!==undefined) node.textContent = text;
    return node;
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','ri');
    svg.setAttribute('aria-hidden','true');
    const use = document.createElementNS(svg.namespaceURI,'use');
    use.setAttribute('href','#i-'+name);
    svg.append(use);
    return svg;
  }
  const formatSize = size => size<1024 ? size+' B' : size<1048576 ? Math.ceil(size/1024)+' KB' : (size/1048576).toFixed(1)+' MB';
  const formatDate = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  function toast(text) {
    $('notice').textContent=text;
    $('notice').hidden=false;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>$('notice').hidden=true,3200);
  }
  const courseLink=id=>id==='all'?'/review':'/review/'+encodeURIComponent(id);
  $('copyPage').onclick = async () => {
    const link = location.origin+courseLink(course);
    try { await navigator.clipboard.writeText(link); toast('链接已复制，可以发给同学了'); }
    catch { window.prompt('复制资料链接',link); }
  };

  const shelf=$('courseGrid');
  const courseIcons={security:'shield',database:'data',cognition:'brain',graphics:'book'};
  let courses=Array.from(shelf.children,a=>({id:a.pathname.split('/').pop(),name:a.textContent}));
  if (!overview && !courses.some(c=>c.id===course)) courses.push({id:course,name:$('courseTitle').textContent});
  let courseRequest=0;
  const courseOptions=()=>courses.map(c=>new Option(c.name,c.id));
  function expandCourses(expanded){
    const more=$('moreCourses');
    more.hidden=courses.length<=8;
    more.textContent=expanded?'收起课程':'查看全部 '+courses.length+' 门课程';
    more.setAttribute('aria-expanded',String(expanded));
    shelf.classList.toggle('compact',!expanded);
  }
  $('moreCourses').onclick=()=>expandCourses($('moreCourses').getAttribute('aria-expanded')!=='true');
  function showCourses() {
    const chosen=$('uploadCourse').value;
    $('uploadCourse').replaceChildren(new Option('选择课程',''),new Option('＋ 添加新课程','new'),...courseOptions());
    $('uploadCourse').value=chosen;
    $('switchCourse').replaceChildren(...courseOptions());
    $('switchCourse').value=course;
    if (!overview) return;
    expandCourses($('moreCourses').getAttribute('aria-expanded')==='true');
    $('collectionStats').textContent=courses.length+' 门课程 · '+courses.reduce((n,c)=>n+c.count,0)+' 份资料';
    shelf.replaceChildren(...courses.map(c=>{
      const card=el('div','course-card');
      card.dataset.id=c.id;
      const link=el('a','course-link');
      link.href=courseLink(c.id);
      link.append(icon(courseIcons[c.id]||'book'),el('b','',c.name),el('small','',c.count+' 份资料'));
      card.append(link);
      if(c.hasQuiz){
        const quiz=el('a','quick-quiz','刷题');
        quiz.href=link.pathname+'/quiz';
        quiz.setAttribute('aria-label',c.name+'在线刷题');
        card.append(quiz);
      }
      return card;
    }));
  }
  async function loadCourses() {
    const id=++courseRequest;
    try {
      const res=await fetch('/api/reviews/courses',{cache:'no-store'});
      if (!res.ok) throw Error();
      const data=await res.json();
      if(id!==courseRequest)return;
      courses=data.courses;
      if(!overview && !courses.some(c=>c.id===course) && !mine) {
        location.replace('/review');return;
      }
      $('courseError').hidden=true;
      showCourses();
    } catch {
      if(id===courseRequest)$('courseError').hidden=false;
    }
  }
  $('switchCourse').replaceChildren(...courseOptions());
  $('switchCourse').value=course;
  $('switchCourse').onchange=e=>location.assign(courseLink(e.target.value));
  $('reloadCourses').onclick=loadCourses;

  async function noteText(id) {
    const res=await fetch('/api/reviews/'+id+'/text',{cache:'no-store'});
    const body=await res.json();
    if(!res.ok)throw Error(body.error||'笔记暂时无法打开，请稍后再试');
    return body.text;
  }
  let reading=0;
  async function preview(item) {
    const id=++reading;
    $('readTitle').textContent=item.title;
    $('readContent').textContent='正在打开笔记…';
    $('readDialog').showModal();
    $('readDialog').scrollTop=0;
    try {
      const text=await noteText(item.id);
      if (reading===id) $('readContent').textContent=text;
    } catch(err) {if (reading===id) $('readContent').textContent=err.message;}
  }
  $('closeRead').onclick=()=>$('readDialog').close();
  $('readDialog').onclose=()=>{reading++;$('readTitle').textContent='';$('readContent').textContent='';};

  function row(data) {
    const card = el('article','material');
    const format = el('span','filetype',data.ext.toUpperCase());
    format.dataset.ext = data.ext;
    const info = el('div','info');
    const heading = el('div','file-heading');
    const published=data.status==='approved';
    if (mine) {
      const state=el('span','submission-state',statuses[data.status]);
      state.dataset.status=data.status;
      heading.append(state);
    }
    heading.append(el('h3','',data.title),el('span','file-category',labels[data.category]));
    info.append(heading);
    if (data.description) info.append(el('p','description',data.description));
    if (mine && data.reason) info.append(el('p','return-reason','审核意见 · '+data.reason));
    const source=el('p','file-meta');
    if(overview || mine) {
      const label=el(published?'a':'span','source-course',data.courseName);
      if(published)label.href=courseLink(data.course);
      source.append(label,' · ');
    }
    source.append(data.isNote?'文字笔记':data.filename,' · '+formatSize(data.size));
    info.append(source);
    const details = el('p','file-meta');
    if(!mine){
      const author = el('a','author','@'+data.author);
      author.href='/u/'+encodeURIComponent(data.author);
      details.append(author,' · ');
    }
    details.append(formatDate.format(data.createdAt));
    if(published)details.append(' · '+data.downloads+' 次下载');
    info.append(details);
    const actions = el('div','file-actions');
    if (data.canDelete) {
      const remove = el('button','rc remove','撤回');
      remove.setAttribute('aria-label','撤回 '+data.title);
      remove.onclick=()=>confirmWithdrawal(data);
      actions.append(remove);
    }
    if (published && (data.onlineQuiz || data.companionPath)) {
      const path=data.quizPath || data.companionPath || courseLink(data.course)+'/quiz';
      const quiz = el('a','rc primary',path==='/review/graphics/short'?'简答 20 题':'在线刷题');
      quiz.setAttribute('aria-label',quiz.textContent+' · '+data.title);
      quiz.prepend(icon('quiz'));
      quiz.href=path;
      actions.append(quiz);
    }
    if (data.ext==='txt' && data.size<=131072 && !published && data.canDelete && data.status!=='archived') {
      const read=el('button','rc get','阅读');
      read.onclick=()=>preview(data);
      actions.append(read);
    }
    if (published) {
      const view=el('a','rc get','预览');
      view.href='/review/preview/'+data.id;
      view.setAttribute('aria-label','预览 '+data.filename);
      view.prepend(icon('book'));
      actions.append(view);
      const download = el('a','rc get','下载');
      download.prepend(icon('down'));
      download.href='/api/reviews/'+data.id+'/download';
      download.download=data.filename;
      download.setAttribute('aria-label','下载 '+data.filename);
      actions.append(download);
    } else if (data.status==='rejected' && data.canDelete) {
      const retry=el('button','rc primary','修改重投');
      retry.onclick=()=>startUpload(false,data);
      actions.append(retry);
    }
    card.append(format,info,actions);
    return card;
  }
  function empty(failed=false) {
    const filtered = category || $('query').value.trim();
    const block = el('div','empty');
    const glyph = el('div','empty-icon');
    glyph.append(icon(filtered||failed?'find':'folder'));
    block.append(glyph);
    if (failed) {
      block.append(el('h3','','暂时无法加载资料'));
      const retry = el('button','inline-action','重新加载');
      retry.onclick=load;
      block.append(retry);
    } else if (filtered) {
      block.append(el('h3','','没有找到符合条件的资料'));
      const reset = el('button','inline-action','清除筛选，查看全部');
      reset.onclick=resetList;
      block.append(reset);
    } else {
      block.append(el('h3','',mine?'你还没有投稿':overview?'暂无公开资料':'这门课还没有资料'));
      const first = el('button','inline-action','分享第一份资料');
      first.onclick=()=>startUpload();
      block.append(first);
    }
    list.replaceChildren(block);
  }
  async function load() {
    clearTimeout(delay);
    const current = ++revision;
    const params = new URLSearchParams({course:mine?'all':course,category,page,q:$('query').value.trim(),sort:$('sort').value});
    if (mine) params.set('mine','1');
    list.setAttribute('aria-busy','true');
    try {
      const response = await fetch('/api/reviews?'+params,{cache:'no-store'});
      if (current!==revision) return;
      if (response.status===401 && mine) {
        viewMine(false);toast('登录已过期，请重新登录查看投稿');await auth.refresh();return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (current!==revision) return;
      const pages = Math.max(1,Math.ceil(data.total/data.pageSize));
      if (page>pages) {page=pages;return load();}
      $('total').textContent=data.total+' 份';
      if (data.items.length) list.replaceChildren(...data.items.map(row));
      else empty();
      $('pages').hidden=pages<=1;
      $('prev').disabled=page<=1;
      $('next').disabled=page>=pages;
      $('pageNumber').textContent=page+' / '+pages;
    } catch {
      if (current!==revision) return;
      $('pages').hidden=true;
      $('total').textContent='';
      empty(true);
    } finally {
      if(current===revision) list.setAttribute('aria-busy','false');
    }
  }
  function choose(value) {
    category=value;
    for (const b of $('categories').children) b.setAttribute('aria-pressed',String(b.dataset.value===value));
    page=1;load();
  }
  function resetList() {
    $('query').value='';
    $('sort').value='new';
    choose('');
  }
  function viewMine(active) {
    mine=active;
    history.replaceState(null,'',courseLink(course)+(mine?'?mine=1':''));
    document.body.classList.toggle('my-reviews',mine);
    $('myHeading').hidden=!mine;
    $('listTitle').textContent=mine?'投稿记录':overview?'全部资料':'复习资料';
    list.replaceChildren();
    $('pages').hidden=true;
    $('total').textContent='';
    window.scrollTo(0,0);
    resetList();
  }
  function openMine(){
    auth.open({purpose:'登录后查看自己的投稿和审核意见。',resume:()=>viewMine(true)});
  }
  $('openMine').onclick=$('mySubmissions').onclick=openMine;
  $('backToLibrary').onclick=()=>{viewMine(false);loadCourses();};
  for (const b of $('categories').children) b.onclick=()=>choose(b.dataset.value);
  $('query').oninput=()=>{ clearTimeout(delay); revision++; page=1; delay=setTimeout(load,200); };
  $('sort').onchange=()=>{page=1;load();};
  for (const delta of [-1,1]) $(delta===1?'next':'prev').onclick=()=>{
    page+=delta;
    load();
    $('listHeading').scrollIntoView({block:'start'});
  };

  const dialog = $('uploadDialog'), form = $('uploadForm');
  let selected=null,lastAutoTitle='',sending=false,draftOwner=null,categoryChanged=false;
  let editing=null,textMode=false;
  function selectFile(file) {
    selected=null;
    const reuse=editing&&!editing.isNote;
    $('fileName').textContent=reuse?editing.filename:'点击选择或拖入文件';
    $('fileDetails').textContent=reuse?'保留原文件，点击可替换':'每份最多 50 MB';
    $('uploadError').textContent='';
    if (!file) return;
    if (file.size<1 || file.size>50*1024*1024) { $('uploadError').textContent='请选择非空文件，每份最多 50 MB';return; }
    const ext=file.name.split('.').pop().toLowerCase();
    if (!$('file').accept.split(',').includes('.'+ext)) { $('uploadError').textContent='不支持这种文件类型，请按下方格式选择';return; }
    selected=file;
    $('fileName').textContent=file.name;
    $('fileDetails').textContent=formatSize(file.size)+' · 点击更换';
    if (!$('uploadName').value.trim() || $('uploadName').value===lastAutoTitle) {
      lastAutoTitle=file.name.replace(/\.[^.]+$/,'').slice(0,80);
      $('uploadName').value=lastAutoTitle;
    }
    if (!category && !categoryChanged && !editing) $('uploadCategory').value=ext==='pptx'?'slides':/习题|练习|试卷|真题/.test(file.name)?'exercises':'notes';
  }
  function changeCourse(){
    const isNew=$('uploadCourse').value==='new';
    $('newCourseFields').hidden=!isNew;
    $('courseName').required=isNew;
    $('courseName').disabled=!isNew;
  }
  $('uploadCourse').onchange=changeCourse;
  $('uploadCategory').onchange=()=>{categoryChanged=true;};
  for(const btn of document.querySelectorAll('.suggestions button'))btn.onclick=()=>{
    $('courseName').value=btn.textContent;
    $('courseName').focus();
  };
  function showText(active){
    textMode=active;
    $('fileMode').hidden=active;
    $('textMode').hidden=!active;
    $('noteBody').required=active;
    $('byFile').setAttribute('aria-pressed',String(!active));
    $('byText').setAttribute('aria-pressed',String(active));
    $('uploadName').placeholder=active?'例如：二叉树的三种遍历方式':'选择文件后自动填写，可修改';
    $('uploadError').textContent='';
  }
  $('byFile').onclick=()=>showText(false);
  $('byText').onclick=()=>showText(true);
  $('noteBody').oninput=()=>$('bodyCount').textContent=$('noteBody').value.length+' / 20000';
  function clearForm() {
    form.reset();lastAutoTitle='';draftOwner=null;categoryChanged=false;editing=null;
    $('editReason').hidden=true;$('editReason').textContent='';
    selectFile(null);showText(false);$('noteBody').oninput();
  }
  function startUpload(newCourse=false,item=null) {
    const originalOwner=auth.user?.id;
    auth.open({purpose:'登录后可以分享文件或直接写笔记，管理员审核通过后公开。',resume:async()=>{
      if(item && originalOwner!==auth.user.id)return;
      if (draftOwner!==auth.user.id) {
        clearForm();
        const owner=auth.user.id;
        let text='';
        if(item?.isNote) {
          try {text=await noteText(item.id);}
          catch (e) {toast(e.message);return;}
        }
        if(owner!==auth.user?.id || dialog.open)return;
        draftOwner=owner;editing=item;
        $('uploadTitle').textContent=item?'修改后重新投稿':'分享复习资料';
        $('uploadCourse').replaceChildren(new Option('选择课程',''),new Option('＋ 添加新课程','new'),...courseOptions());
        let target=newCourse?'new':overview?'':course;
        if(item) {
          target=courses.some(c=>c.id===item.course)?item.course:'new';
          $('courseName').value=item.courseName;
          $('uploadName').value=item.title;
          $('uploadDescription').value=item.description;
          $('editReason').hidden=!item.reason;
          $('editReason').textContent='退回原因 · '+item.reason;
          $('noteBody').value=text;$('noteBody').oninput();
          selectFile(null);
          showText(item.isNote);
        }
        $('uploadCourse').value=target;
        changeCourse();
        $('uploadCategory').value=item?.category || category || 'notes';
      }
      dialog.showModal();dialog.scrollTop=0;
    }});
  }
  $('openUpload').onclick=$('shareAgain').onclick=()=>startUpload();
  $('addCourse').onclick=()=>startUpload(true);
  $('closeUpload').onclick=$('cancelUpload').onclick=()=>{if(!sending){dialog.close();clearForm();}};
  dialog.oncancel=e=>{if(sending)e.preventDefault();else clearForm();};
  $('file').onchange=e=>selectFile(e.target.files[0]);
  const drop = $('drop');
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('dragover');};
  drop.ondragleave=()=>drop.classList.remove('dragover');
  drop.ondrop=e=>{
    e.preventDefault();drop.classList.remove('dragover');
    if(sending)return;
    if(e.dataTransfer.files.length!==1){selectFile(null);$('uploadError').textContent='每次请选择一份资料';return;}
    selectFile(e.dataTransfer.files[0]);
  };
  const chunkSize=768*1024;
  async function sendFile(body) {
    const file=body.get('file');
    if (!file) return sendPart(body,null,0,1,1);
    if (file.size<=chunkSize) return sendPart(body,null,0,file.size,file.size);
    const id=crypto.randomUUID();
    // Only replace the file after each acknowledgement, keeping the original metadata.
    for (let start=0;start<file.size;start+=chunkSize) {
      const end=Math.min(start+chunkSize,file.size);
      body.set('file',file.slice(start,end,file.type),file.name);
      if (!(await sendPart(body,id,start,end,file.size))) return false;
    }
    return true;
  }
  function sendPart(body,id,start,end,total) {
    return new Promise((resolve,reject)=>{
      const req=new XMLHttpRequest();
      req.open('POST','/api/reviews');
      req.setRequestHeader('X-SJ-CSRF',auth.csrf);
      if (id) {
        req.setRequestHeader('X-Review-Id',id);
        req.setRequestHeader('Content-Range',`bytes ${start}-${end-1}/${total}`);
      }
      req.responseType='json';
      req.timeout=300000;
      req.upload.onprogress=e=>{
        if(!e.lengthComputable || !e.total)return;
        const sent=start+(end-start)*(e.loaded/e.total);
        const pct=Math.floor(100*sent/total);
        $('uploadProgress').value=pct;
        $('submitUpload').textContent=pct===100?'正在保存…':('上传中 '+pct+'%');
      };
      req.onerror=req.ontimeout=req.onabort=()=>reject(Error('网络异常，请检查网络后重试'));
      req.onload=()=>{
        if(req.status===401) {resolve(false);return;}
        if (end<total) {
          if (req.status===202 && req.response?.received===end) return resolve(true);
        } else if ((id ? req.status===201 : req.status>=200 && req.status<300) && req.response?.item) {
          return resolve(true);
        }
        reject(Error(req.response?.error || (req.status===413?'文件过大，请压缩后再试':'上传失败，请稍后重试')));
      };
      req.send(body);
    });
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if(sending || auth.user?.id!==draftOwner)return;
    const body=new FormData(form);
    body.delete('file');body.delete('body');
    if(!body.get('title').trim()){ $('uploadError').textContent='请填写资料标题';return; }
    if(body.get('course')==='new' && Array.from(body.get('courseName').trim()).length<2) {
      $('uploadError').textContent='请填写至少 2 字的课程名称';return;
    }
    if(editing)body.set('resubmit',String(editing.id));
    if(textMode) {
      if(!$('noteBody').value.trim()) { $('uploadError').textContent='请写下笔记正文';return; }
      body.set('body',$('noteBody').value);
    } else if(selected)body.set('file',selected);
    else if(!editing || editing.isNote){ $('uploadError').textContent='请先选择文件';return; }
    sending=true;
    $('uploadError').textContent='';
    $('uploadProgress').value=0;$('uploadProgress').hidden=false;
    $('uploadFields').disabled=$('submitUpload').disabled=$('closeUpload').disabled=$('cancelUpload').disabled=true;
    $('submitUpload').textContent='正在提交…';
    try {
      if (!(await sendFile(body))) {
        dialog.close();await auth.refresh();startUpload();return;
      }
      dialog.close();clearForm();viewMine(true);toast('已提交审核，可在「我的投稿」查看进度');
    } catch (err) { $('uploadError').textContent=err.message; }
    finally {
      sending=false;
      $('uploadFields').disabled=$('submitUpload').disabled=$('closeUpload').disabled=$('cancelUpload').disabled=false;
      $('uploadProgress').hidden=true;$('submitUpload').textContent='提交审核';
    }
  };

  function confirmWithdrawal(data) {
    const modal=$('withdrawDialog');
    $('withdrawName').textContent=data.title;
    $('cancelWithdraw').onclick=()=>modal.close();
    $('withdraw').onclick=async()=>{
      $('withdraw').disabled=true;
      try {
        const res=await fetch('/api/reviews/'+data.id,{method:'DELETE',headers:{'X-SJ-CSRF':auth.csrf}});
        const result=await res.json();
        toast(res.ok?'已撤回这份资料':result.error);
        if(res.ok)loadCourses();
      } catch { toast('撤回失败，请刷新后重试'); }
      finally { modal.close();$('withdraw').disabled=false;load(); }
    };
    modal.showModal();
  }
  let viewer;
  function authChanged() {
    if(viewer===auth.user?.id)return;
    viewer=auth.user?.id;
    for(const modal of [dialog,$('readDialog'),$('withdrawDialog')])if(modal.open)modal.close();
    $('withdrawName').textContent='';
    if (viewer && draftOwner && viewer!==draftOwner)clearForm();
    if(mine)viewMine(false);
    else load();
  }
  document.addEventListener('sj:logout',clearForm);
  document.addEventListener('sj:auth-change',authChanged);
  window.addEventListener('pageshow',async e=>{if(e.persisted){await auth.refresh();loadCourses();load();}});
  if(overview){
    $('listTitle').textContent='全部资料';
  }
  const params=new URLSearchParams(location.search);
  loadCourses();load();
  if(params.get('upload')==='1'){
    history.replaceState(null,'',courseLink(course));
    startUpload(params.get('new')==='1');
  } else if(params.get('mine')==='1')openMine();
})();
