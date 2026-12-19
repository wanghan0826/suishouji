/* Hand-drawn on a 24-unit grid for Suishouji; no emoji or icon library. */
(() => {
 const ns='http://www.w3.org/2000/svg';
 const paths={
  theme:["M12 3a9 9 0 0 0 0 18c5 0 0-5 4-5h1c7 0 5-13-5-13Zm-5 8h.1M10 7.5h.1M14.5 7.5h.1M17.5 11h.1"],
  account:["M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0"],
  hot:["M12 2C14 7 8 7 9 13c-2-1-3-3-3-4-6 8 1 13 6 13 6 0 10-6 7-12-1 3-2 3-2 3 1-4-1-8-5-11Z"],
  checkin:['M5.5 5.5h13v15h-15v-15h2M7.5 3.5v4M16.5 3.5v4M3.5 10h17','m8.5 15 2.5 2.5 5-5'],
  compose:['m14.5 4.5 5 5-9.5 9.5-6 1 1-6Z','m12.5 6.5 5 5M5 15l4 4'],
  inbox:['M4 4.5h16v12h-5l-3 3-3-3H4Z','M8 9h8M8 12h5'],
  home:["M4 8.5C4 5.46 6.46 3 9.5 3H16a6 6 0 0 1 6 6v3a6 6 0 0 1-6 6h-4l-5 4v-4.5A5.5 5.5 0 0 1 4 13M2 10h7l1.8-3.5 2.8 7L15.5 10H18"],
  games:["M8 6h8c3 0 4 3 5 7l.6 3c.5 3-2.2 4.1-4.1 2L15 15H9l-2.5 3c-1.9 2.1-4.6 1-4.1-2l.6-3c1-4 2-7 5-7ZM6 10.5h4M8 8.5v4m7-1h.1m2-2h.1"],
  plaza:["M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7l-6 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5"],
  space:["M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0"],
  comment:['M3.5 5h17v11h-9l-5 4v-4h-3Z','M7.5 9h9M7.5 12h5'],
  share:['M4.5 11.5v8h15v-5','M10 14 20 4M13 4h7v7'],
  collapse:['m6 12 6-6 6 6M12 6v14M5 3h14']
 };
 function create(name){const definition=paths[name];if(!definition)return null;const svg=document.createElementNS(ns,'svg');for(const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))svg.setAttribute(key,value);svg.classList.add('ui-icon');for(const d of definition){const p=document.createElementNS(ns,'path');p.setAttribute('d',d);svg.append(p);}return svg;}
 function button(element,name,label){if(!element)return;const icon=create(name),text=document.createElement('span');text.className='ui-label';text.textContent=String(label);element.replaceChildren(...(icon?[icon,text]:[text]));element.classList.add('ui-control');element.dataset.uiIcon=name;}
 function setLabel(element,label){if(!element)return;const text=element.querySelector(':scope > .ui-label');if(text)text.textContent=String(label);else if(element.dataset.uiIcon)button(element,element.dataset.uiIcon,label);else element.textContent=String(label);}
 function inbox(element,unread=0){button(element,'inbox','消息');if(unread>0){const badge=document.createElement('span');badge.className='ui-unread';badge.setAttribute('aria-hidden','true');badge.textContent=unread>99?'99+':String(unread);element.append(badge);}}
 function navigation(nav){if(!nav)return;for(const e of nav.children){const href=e.getAttribute('href')||'';const name=e.dataset.mobileReaderClose!==undefined?'collapse':e.dataset.mobileShare!==undefined?'share':href==='#commentsTitle'?'comment':e.dataset.touchCompose!==undefined||e.dataset.mobileCompose!==undefined?'compose':href==='/games'?'games':href==='/plaza'?'plaza':href==='/space'?'space':'home';const text=e.querySelector('.ui-label')?.textContent||e.querySelector('span:last-child')?.textContent||e.textContent.trim();button(e,name,text);}nav.classList.add('ui-navigation');}
 const controls={btnAppearance:['theme','主题'],btnAccount:['account','登录 / 注册'],btnHot:['hot','热门'],btnCheckin:['checkin','签到'],btnOpenPost:['compose','写一条']};
 for(const [id,[name,label]] of Object.entries(controls))button(document.getElementById(id),name,label);
 document.getElementById('btnAppearance')?.setAttribute('aria-label','选择视觉主题');
 navigation(document.getElementById('mobileNav'));
 window.SJIcons={create,button,setLabel,inbox,navigation};
})();
