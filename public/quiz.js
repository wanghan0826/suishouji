(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const course = document.body.dataset.course;
  const endpoint = '/api/quizzes/' + course;
  const prefix = 'suishouji.quiz.v1.' + course + '.';
  const storageWarning = '浏览器未允许保存，进度和作答仅在此页面有效。';
  const memory = new Map();
  function read(key) {
    if (!memory.has(key)) {
      try { memory.set(key, localStorage.getItem(prefix + key) || ''); }
      catch { $('saveHint').textContent = storageWarning; }
    }
    return memory.get(key) || '';
  }
  function save(key, value) {
    memory.set(key, value);
    try {
      if (value) localStorage.setItem(prefix + key, value);
      else localStorage.removeItem(prefix + key);
    } catch { $('saveHint').textContent = storageWarning; }
  }
  let theme;
  try { theme = JSON.parse(localStorage.getItem('suishouji.appearance.v1') || '{}').theme; } catch {}
  document.documentElement.toggleAttribute('data-dark', theme ?
    ['night', 'forest', 'sunset'].includes(theme) : matchMedia('(prefers-color-scheme: dark)').matches);

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  const press = (button, value) => button.setAttribute('aria-pressed', String(value));
  let toastTimer;
  function tell(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2000);
  }

  let bank, order, matches, current, filter = '', shuffled = false;
  const states = {'': '全部', new: '未标记', flag: '待重练', done: '已掌握'};
  const marks = new Map();
  const markOf = item => marks.get(item.id) || 'new';
  const graphics = course === 'graphics';
  const sourceName = graphics ? '讲义原页' : '课件原页';
  const imageUrl = key => endpoint + '/images/' + key;
  if (graphics) {
    $('viewSource').lastChild.textContent = sourceName;
    $('viewSource').title = '查看对应的复习讲义';
    $('imageError').textContent = '讲义加载失败，请重新打开。';
    $('closeViewer').setAttribute('aria-label', '关闭讲义');
    document.querySelector('.title p').textContent = '期末复习　/　自编练习 120 题';
  }
  const draftKey = item => 'note.' + item.id;

  // A question can have several source slides or separate cropped figures.
  function view(keys, index = 0) {
    const stage = $('imageStage');
    const picture = $('picture');
    function zoom(large) {
      picture.classList.toggle('big', large);
      press($('zoom'), large);
      $('zoom').textContent = large ? '还原' : '放大';
      stage.scrollTo(0, 0);
    }
    function show(i) {
      const key = keys[i];
      $('pictureTitle').textContent = (key.startsWith('p-') ? sourceName : '课件图') +
        ' · P' + key.split('-')[2] + '　' + (i + 1) + ' / ' + keys.length;
      picture.alt = $('pictureTitle').textContent;
      $('imageError').hidden = true;
      picture.hidden = false;
      zoom(false);
      picture.src = imageUrl(key);
      Array.from($('thumbnails').children).forEach((button, n) => press(button, n === i));
    }
    $('thumbnails').replaceChildren(...keys.map((key, i) => {
      const button = el('button', 'P' + key.split('-')[2]);
      button.onclick = () => show(i);
      return button;
    }));
    $('thumbnails').hidden = keys.length < 2;
    picture.onerror = () => { picture.hidden = true; $('imageError').hidden = false; };
    $('zoom').onclick = picture.onclick = () => zoom(!picture.classList.contains('big'));
    $('viewer').showModal();
    show(index);
  }
  function extras(item, before) {
    const target = $(before ? 'before' : 'after');
    target.replaceChildren();
    if (item.table.length && item.tableBefore === before) {
      const wrap = el('div', undefined, 'table-wrap');
      wrap.tabIndex = 0;
      const table = el('table');
      item.table.forEach((cells, n) => {
        const tr = table.insertRow();
        cells.forEach(text => tr.append(el(n ? 'td' : 'th', text)));
      });
      wrap.append(table);
      target.append(wrap);
    }
    if (!before && item.flow.length) target.append(el('pre', item.flow.join('\n')));
    if (item.figBefore === before) {
      item.figs.forEach((key, i) => {
        const button = el('button', undefined, 'figure');
        const image = el('img');
        image.src = imageUrl(key);
        image.alt = '课件图 ' + (i + 1);
        button.append(image, el('span', '点击放大 · P' + key.split('-')[2]));
        button.onclick = () => view(item.figs, i);
        target.append(button);
      });
    }
  }
  function solution(show) {
    $('reveal').setAttribute('aria-expanded', String(show));
    $('reveal').textContent = show ? '收起解析' : '查看解析';
    $('solution').hidden = !show;
    if (!show || $('answer').childElementCount) return;
    const steps = current.answer;
    if (current.options?.length) {
      const i = current.correct;
      $('answer').append(el('strong', '正确答案为 ' + 'ABCD'[i] + '　' + current.options[i], 'prose'));
    }
    if (steps.length > 1) {
      const list = el('ol');
      steps.forEach(text => list.append(el('li', text, 'prose')));
      $('answer').append(list);
    } else $('answer').append(el('p', steps[0], 'prose'));
    $('tip').replaceChildren(el('b', '记忆提示'), document.createTextNode(current.tip));
    extras(current, false);
  }
  function choices(item) {
    const panel = $('choices');
    panel.replaceChildren();
    panel.hidden = !item.options?.length;
    $('verdict').hidden = true;
    $('feedback').textContent = '';
    if (panel.hidden) return;
    const key = 'choice.' + item.id;
    const buttons = item.options.map((text,i) => {
      const b = el('button');
      b.append(el('b','ABCD'[i]),el('span',text));
      press(b, false);
      b.onclick = () => {
        if (b.getAttribute('aria-disabled') === 'true') return;
        save(key, String(i));
        const missed = i !== item.correct && markOf(item) !== 'flag';
        if (missed) mark('flag');
        report(i, missed);
        $('verdict').scrollIntoView({block:'nearest'});
      };
      panel.append(b);
      return b;
    });
    function report(pick, missed) {
      buttons.forEach((b,i) => {
        press(b, i === pick);
        b.setAttribute('aria-disabled','true');
        if (i === item.correct) b.dataset.result = 'right';
        else if (i === pick) b.dataset.result = 'wrong';
      });
      const ok = pick === item.correct;
      $('verdict').hidden = false;
      $('feedback').dataset.result = ok ? 'right' : 'wrong';
      $('feedback').textContent = ok ? '答对了！可展开解析核对思路。' :
        '你选了 ' + 'ABCD'[pick] + '，正确答案为 ' + 'ABCD'[item.correct] + '。' + (missed ? '已加入待重练。' : '');
    }
    const prior = read(key);
    if (/^[0-3]$/.test(prior)) report(Number(prior), false);
    $('retryChoice').onclick = () => {
      save(key, '');
      solution(false);
      choices(item);
      panel.firstElementChild.focus();
    };
  }
  function drawQuestion(item) {
    current = item;
    $('empty').hidden = !!item;
    $('card').hidden = !item;
    if (!item) return;
    $('qid').textContent = item.id;
    $('itemKind').textContent = item.kind;
    $('topicLabel').textContent = item.topic;
    // Short-answer review titles are answer keys in the original workbook.
    const short = item.kind === '简答改练';
    $('questionTitle').textContent = short ? item.q : item.title;
    $('stem').hidden = short;
    $('stem').textContent = short ? '' : item.q;
    $('reference').textContent = item.ref;
    $('notes').value = read(draftKey(item));
    $('draft').open = Boolean($('notes').value);
    $('answer').replaceChildren();
    $('after').replaceChildren();
    $('tip').replaceChildren();
    solution(false);
    choices(item);
    extras(item, true);
    save('last', item.id);
    try { history.replaceState(null, '', '#' + item.id); } catch {}
  }
  function progress() {
    const count = bank.filter(q => markOf(q) === 'done').length;
    $('meter').max = bank.length;
    $('meter').value = count;
    $('doneText').textContent = '已掌握 ' + count + ' / ' + bank.length + ' 题';
    $('percent').textContent = Math.round(count * 100 / bank.length) + '%';
  }
  function navigation() {
    $('resultCount').textContent = '共 ' + matches.length + ' 题';
    const index = matches.indexOf(current);
    const label = index < 0 ? '剩余 ' + matches.length + ' 题' : (index + 1) + ' / ' + matches.length;
    $('mobileCount').textContent = (shuffled ? '随机 · ' : '') + label;
    $('position').textContent = label;
    $('apply').textContent = matches.length ? '返回练习（' + matches.length + ' 题）' : '返回练习';
    $('sheet').replaceChildren(...matches.map(item => {
      const button = el('button', course === 'security' ? item.id : item.id.slice(1));
      button.dataset.mark = markOf(item);
      button.setAttribute('aria-label', item.id + ' · ' + states[markOf(item)]);
      if (item === current) button.setAttribute('aria-current', 'true');
      button.onclick = () => {
        if ($('picker').open) $('picker').close();
        move(item);
      };
      return button;
    }));
    if (!matches.length) $('sheet').append(el('p', '没有符合条件的题目'));
    if (!current) return;
    press($('again'), markOf(current) === 'flag');
    press($('mastered'), markOf(current) === 'done');
    $('previous').disabled = index === 0 || !matches.length;
    $('next').disabled = !matches.length || (index === 0 && matches.length === 1);
    $('next').querySelector('span').textContent = index > 0 && index === matches.length - 1 ? '回到首题' : '下一题';
    const active = $('sheet').querySelector('[aria-current]');
    if (active) {
      const sheet = $('sheet');
      const top = active.offsetTop;
      if (top < sheet.scrollTop || top + active.offsetHeight > sheet.scrollTop + sheet.clientHeight)
        sheet.scrollTop = Math.max(0, top - sheet.clientHeight / 2);
    }
  }
  function move(item) {
    if (!item) return;
    drawQuestion(item);
    navigation();
    $('questionTitle').focus({preventScroll: true});
    if ($('practice').getBoundingClientRect().top < 0) $('practice').scrollIntoView();
  }
  function step(change) {
    const at = order.indexOf(current);
    const pool = change > 0 ? matches : matches.slice().reverse();
    move(pool.find(q => change * (order.indexOf(q) - at) > 0) || pool[0]);
  }
  function refresh(preferred = current, keep = false) {
    const needle = $('searchBox').value.trim().toLowerCase();
    const candidates = order.filter(item =>
      (!$('topic').value || item.topic === $('topic').value) &&
      (!$('kind').value || item.kind === $('kind').value) &&
      (!needle || item.keywords.includes(needle)));
    for (const button of $('statuses').children) {
      const state = button.dataset.filter;
      const count = candidates.filter(item => !state || markOf(item) === state).length;
      button.replaceChildren(states[state], el('span', count));
      press(button, state === filter);
    }
    matches = candidates.filter(item => !filter || markOf(item) === filter);
    // Keep the explanation visible when marking a question out of its current filter.
    const item = (keep || matches.includes(preferred)) ? preferred : matches[0];
    if (item !== current || !item) drawQuestion(item);
    navigation();
  }
  function mark(state) {
    const id = current.id;
    const value = markOf(current) === state ? '' : state;
    marks.set(id, value);
    save('mark.' + id, value);
    progress();
    refresh(current, true);
    if (filter && !matches.includes(current)) tell(matches.length ? '已移出当前筛选' : '本组练完了，可以重新选题');
  }
  function reset(preferred) {
    $('topic').value = $('kind').value = $('searchBox').value = filter = '';
    refresh(preferred);
  }
  function shuffle() {
    shuffled = !shuffled;
    order = bank.slice();
    if (shuffled) {
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    press($('shuffle'), shuffled);
    $('shuffle').querySelector('span').textContent = shuffled ? '恢复顺序' : '随机顺序';
    refresh(shuffled ? null : current);
  }
  function bind() {
    const topics = Array.from(new Set(bank.map(item => item.topic)));
    if (course === 'security') topics.sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)));
    $('topic').add(new Option(course === 'security' ? '全部章节' : '全部专题', ''));
    topics.forEach(value => $('topic').add(new Option(value, value)));
    $('kind').add(new Option('全部题型', ''));
    new Set(bank.map(item => item.kind)).forEach(value => $('kind').add(new Option(value, value)));
    $('topic').onchange = $('kind').onchange = $('searchBox').oninput = () => refresh();
    for (const button of $('statuses').children) {
      button.onclick = () => { filter = button.dataset.filter; refresh(); };
    }
    $('reset').onclick = $('showAll').onclick = () => reset();
    $('shuffle').onclick = shuffle;
    $('again').onclick = () => mark('flag');
    $('mastered').onclick = () => mark('done');
    $('previous').onclick = () => step(-1);
    $('next').onclick = () => step(1);
    $('notes').oninput = () => save(draftKey(current), $('notes').value);
    $('reveal').onclick = () => {
      const show = $('solution').hidden;
      solution(show);
      const target = $(show ? 'solution' : 'practice');
      const box = target.getBoundingClientRect();
      if (box.top < 0 || (show && box.bottom > innerHeight - 90)) target.scrollIntoView({block: 'start'});
    };
    $('viewSource').onclick = () => view(current.pages);
    $('closeViewer').onclick = () => $('viewer').close();
    $('openTools').onclick = () => {
      $('smallTools').append($('tools'));
      $('picker').showModal();
      $('picker').scrollTop = 0;
      navigation();
    };
    $('apply').onclick = $('closePicker').onclick = () => $('picker').close();
    $('picker').onclose = () => { $('wideTools').append($('tools')); navigation(); };
    $('share').onclick = async () => {
      const url = location.origin + '/review/' + course + '/quiz#' + current.id;
      try { await navigator.clipboard.writeText(url); tell('已复制本题链接'); }
      catch { window.prompt('复制本题链接', url); }
    };
    addEventListener('keydown', e => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !current ||
          e.target.closest('input,textarea,select,dialog') || document.querySelector('dialog[open]')) return;
      if (e.key === 'ArrowRight') $('next').click();
      if (e.key === 'ArrowLeft') $('previous').click();
    });
    addEventListener('hashchange', () => {
      const item = bank.find(item => item.id === location.hash.slice(1));
      if (item) { reset(item); move(item); }
    });
  }

  async function start() {
    try {
      const response = await fetch(endpoint);
      if (!response.ok) throw Error('unavailable');
      const data = await response.json();
      if (!data.items?.length || data.course !== course) throw Error('invalid quiz');
      bank = data.items;
      order = bank;
      for (const item of bank) {
        const mark = read('mark.' + item.id);
        if (mark === 'flag' || mark === 'done') marks.set(item.id, mark);
        item.keywords = [item.id, item.topic, item.kind, item.q, item.ref, ...(item.options || []),
          item.kind === '简答改练' ? '' : item.title].join(' ').toLowerCase();
      }
      bind();
      progress();
      $('waiting').hidden = true;
      $('workspace').hidden = false;
      const last = read('last');
      refresh(bank.find(q => q.id === location.hash.slice(1)) || bank.find(q => q.id === last));
    } catch {
      $('workspace').hidden = true;
      $('doneText').textContent = '题库暂时不可用';
      $('waiting').hidden = false;
      const retry = el('button', '重新加载', 'primary');
      retry.onclick = () => location.reload();
      const back = el('a', '返回课程资料');
      back.href = '/review/' + course;
      $('waiting').replaceChildren('暂时无法打开题库，请稍后再试。', retry, back);
    }
  }
  start();
})();
