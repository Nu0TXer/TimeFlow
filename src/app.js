(function () {
  'use strict';
  const P = Planner;
  const $ = selector => document.querySelector(selector);
  const store = P.openStore(() => window.localStorage);
  let state = store.state;
  let today = P.localDate(new Date());
  let filter = 'all', visible = [], undoStack = [];
  const timeline = new Timeline(updateFocus, moveTask, openTask);
  const editor = $('#editor'), fileDialog = $('#files'), themes = $('#themes');
  // Tasks are updated immutably. Searching and undoing can reuse unchanged rows.
  let rowCache = new WeakMap();
  const zoom = $('#zoom'), query = $('#query');
  let toastTimer;

  function notify(message) {
    clearTimeout(toastTimer);
    $('#toast').textContent = message;
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3000);
  }

  function storageStatus(error = '') {
    $('#storage').textContent = error ? '未保存 · 请导出' : '已在本地保存';
    $('#storage').classList.toggle('warning', !!error);
    $('#storage').title = error || '查看数据管理';
    $('#storage-warning').textContent = error;
    $('#raw').hidden = !store.damaged;
  }

  function persist(patch) {
    state = { ...state, ...patch };
    try {
      store.save(state);
      storageStatus();
    } catch (error) {
      storageStatus(error.message);
      notify(error.message);
    }
  }

  function changeTasks(tasks, center) {
    undoStack.push(state.tasks);
    if (undoStack.length > 20) undoStack.shift();
    persist({ tasks });
    render(center);
  }

  function updateTask(task, patch, center) {
    changeTasks(state.tasks.map(t => t.id === task.id ? { ...t, ...patch } : t), center);
  }

  function moveTask(task, delta) {
    try {
      updateTask(task, P.shiftTask(task, delta));
      notify(`已${delta > 0 ? '推迟' : '提前'} ${Math.abs(delta)} 天，可撤销`);
    } catch (error) { notify(error.message); }
  }

  function clearFilters() {
    filter = 'all';
    query.value = '';
  }

  function undo() {
    if (!undoStack.length) return;
    clearFilters();
    persist({ tasks: undoStack.pop() });
    render();
    notify('已撤销上一次活动修改');
  }
  $('#undo').onclick = undo;

  function updateFocus(day) {
    const date = P.iso(day);
    const active = state.tasks.filter(task => P.status(task, date) === 'active');
    const names = active.map(task => task.title).join('、');
    $('#focus strong').textContent = (date === today ? '今天' : '选中') + '  ' + date;
    $('#focus span').textContent = active.length ? `${active.length} 项进行中 · ${names}` : '暂无进行中的活动';
    $('#focus').title = names || '定位到选中日期';
    $('#focus').classList.toggle('selected', date !== today);
  }

  function render(center) {
    const counts = { all: state.tasks.length, active: 0, late: 0, future: 0, done: 0 };
    for (const task of state.tasks) counts[P.status(task, today)]++;
    for (const tab of $('#filters').children) {
      const key = tab.dataset.filter;
      tab.setAttribute('aria-pressed', key === filter);
      tab.querySelector('b').textContent = counts[key];
    }
    $('#completion').textContent = counts.all ?
      `已完成 ${counts.done} / ${counts.all} 项活动 · ${Math.round(100 * counts.done / counts.all)}%` : '暂无活动';
    $('#undo').disabled = undoStack.length === 0;
    $('#details').checked = state.details;
    $('#board').classList.toggle('detailed', state.details);
    zoom.value = state.zoom;
    visible = P.selectTasks(state.tasks, today, filter, query.value);
    $('#count').textContent = visible.length;
    const allEmpty = !state.tasks.length;
    $('#empty').hidden = visible.length > 0;
    $('#empty h2').textContent = allEmpty ? '安排你的第一项活动' : '没有符合条件的活动';
    $('#empty p').textContent = allEmpty ? '设置起止日期，就能在时间轴上查看和调整计划。' : '试试其他关键词，或查看全部活动。';
    $('#starter').hidden = !allEmpty;
    $('#clear-filters').hidden = allEmpty;
    $('#sheet').classList.toggle('blank', !visible.length);
    const rows = $('#rows');
    const nextRows = new Set(visible.map(task => {
      if (!rowCache.has(task)) rowCache.set(task, createRow(task));
      return rowCache.get(task);
    }));
    for (const row of Array.from(rows.children)) {
      if (!nextRows.has(row)) row.remove();
    }
    let cursor = rows.firstElementChild;
    for (const row of nextRows) {
      if (row !== cursor) rows.insertBefore(row, cursor);
      else cursor = cursor.nextElementSibling;
    }
    timeline.update(state.tasks, P.dayOf(today), state.zoom, center);
  }

  function inline(button, value, type, commit) {
    button.onclick = () => {
      const input = document.createElement('input');
      input.type = type;
      input.className = 'inline';
      input.value = value;
      input.setAttribute('aria-label', button.title);
      if (type === 'date') {
        input.min = '0001-01-01';
        input.max = '9999-12-31';
      }
      const finish = save => {
        input.onblur = null;
        const next = input.value.trim();
        input.replaceWith(button);
        if (save && next && next !== value) commit(next);
      };
      input.onkeydown = event => {
        if (event.isComposing || !['Escape', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        finish(event.key === 'Enter');
        button.focus({ preventScroll: true });
      };
      input.onblur = () => finish(true);
      button.replaceWith(input);
      input.focus();
      if (type === 'text') input.select();
    };
  }

  function renderTitle() {
    $('#title').textContent = state.title || 'TimeFlow';
    document.title = (state.title || 'TimeFlow') + ' · 时间规划';
    inline($('#title'), state.title, 'text', title => {
      persist({ title });
      renderTitle();
    });
  }

  function progressOf(task) { return task.isCompleted ? 100 : task.progress; }

  function createRow(task) {
    const row = $('#row-template').content.firstElementChild.cloneNode(true);
    const part = selector => row.querySelector(selector);
    const done = part('.complete'), progress = part('.progress'), bar = part('.bar');
    const percent = part('.percent');
    const duration = P.dayOf(task.endDate) - P.dayOf(task.startDate) + 1;
    row.style.setProperty('--color', P.colors[task.color][1]);
    row.classList.toggle('completed', task.isCompleted);
    row.classList.toggle('overdue', P.status(task, today) === 'late');
    done.checked = task.isCompleted;
    done.title = (task.isCompleted ? '取消完成' : '标记完成') + ' · ' + task.title;
    done.onchange = () => {
      const isCompleted = done.checked;
      done.checked = task.isCompleted;
      updateTask(task, { isCompleted, progress: !isCompleted && task.progress === 100 ? 0 : task.progress });
    };
    part('.icon').textContent = task.icon;
    part('.icon').title = '修改颜色和图标 · ' + task.title;
    part('.edit').title = '编辑或删除 · ' + task.title;
    part('.edit').onclick = part('.icon').onclick = () => openTask(task);
    part('.name').textContent = task.title || '未命名活动';
    part('.name').title = '修改名称 · ' + task.title;
    inline(part('.name'), task.title, 'text', title => updateTask(task, { title }));
    for (const [key, cls, label] of [['startDate', '.start', '开始日期'], ['endDate', '.end', '结束日期']]) {
      const button = part(cls);
      button.textContent = task[key];
      button.title = label + ' · ' + task.title;
      inline(button, task[key], 'date', value => {
        const next = { ...task, [key]: value };
        const error = dateError(next);
        if (error) return notify(error);
        updateTask(task, next, P.dayOf(value) + 0.5);
      });
    }

    function showProgress(value) {
      row.style.setProperty('--progress', value + '%');
      percent.textContent = value + '%';
    }
    showProgress(progressOf(task));
    progress.value = progressOf(task);
    progress.setAttribute('aria-label', '进度 · ' + task.title);
    progress.oninput = () => showProgress(progress.value);
    progress.onchange = () => {
      const value = Number(progress.value);
      const focused = document.activeElement === progress;
      progress.value = progressOf(task);
      showProgress(progressOf(task));
      updateTask(task, { progress: value, isCompleted: value === 100 });
      if (focused) {
        const current = state.tasks.find(t => t.id === task.id);
        rowCache.get(current)?.querySelector('.progress').focus({ preventScroll: true });
      }
    };
    part('.node-add').onclick = () => openTask(task, 'new');
    bar.task = task;
    bar.start = P.dayOf(task.startDate);
    bar.days = duration;
    part('.bar-body span').textContent = task.title;
    part('.bar-body').title = `${task.title} · ${task.startDate} 至 ${task.endDate}（${duration} 天）`;
    part('.bar-body').setAttribute('aria-label', '编辑活动 · ' + task.title);

    // Older versions allowed out-of-range nodes. Keep them editable at the nearest edge.
    const groups = new Map();
    task.milestones.forEach((node, index) => {
      if (!groups.has(node.date)) groups.set(node.date, { index, labels: [] });
      groups.get(node.date).labels.push(node.label);
    });
    for (const [date, { index, labels }] of groups) {
      const pin = document.createElement('button');
      pin.className = 'milestone';
      const ratio = (P.dayOf(date) - P.dayOf(task.startDate) + 0.5) / duration;
      pin.style.left = Math.min(1, Math.max(0, ratio)) * 100 + '%';
      pin.title = date + ' · ' + labels.join('、');
      pin.setAttribute('aria-label', '里程碑 · ' + pin.title);
      pin.onclick = () => openTask(task, index);
      bar.append(pin);
    }
    return row;
  }

  function dateError(task) {
    if (!P.validDate(task.startDate) || !P.validDate(task.endDate)) return '请输入有效的日期';
    if (task.startDate > task.endDate) return '开始日期不能晚于结束日期';
    if (task.milestones.some(m => !P.validDate(m.date) || m.date < task.startDate || m.date > task.endDate)) {
      return '里程碑应在活动日期内，请在编辑窗口中一并调整';
    }
    return '';
  }

  function choices(container, items, current, choose) {
    container.replaceChildren();
    for (const [key, label, color] of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      if (color) button.style.background = color;
      else button.textContent = label;
      button.setAttribute('aria-pressed', key === current);
      button.onclick = () => {
        for (const item of container.children) item.setAttribute('aria-pressed', item === button);
        choose(key);
      };
      container.append(button);
    }
  }

  function addNode(label, date) {
    const row = document.createElement('div');
    row.className = 'node';
    const name = document.createElement('input');
    name.type = 'text';
    name.required = true;
    name.placeholder = '节点名称';
    name.setAttribute('aria-label', '节点名称');
    name.value = label;
    const when = document.createElement('input');
    when.type = 'date';
    when.required = true;
    when.min = '0001-01-01';
    when.max = '9999-12-31';
    when.setAttribute('aria-label', '节点日期');
    when.value = date;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'square danger';
    remove.title = '删除节点';
    remove.append($('#editor [data-close] svg').cloneNode(true));
    remove.onclick = () => row.remove();
    row.append(name, when, remove);
    $('#nodes').append(row);
    return name;
  }

  function newTask() {
    const n = state.tasks.length;
    const colors = Object.keys(P.colors);
    let id = Date.now();
    const ids = new Set(state.tasks.map(t => String(t.id)));
    while (ids.has(String(id))) id++;
    return {
      id, title: '', icon: P.icons[n % P.icons.length], color: colors[n % colors.length],
      startDate: P.iso(timeline.day), endDate: P.iso(Math.min(P.lastDay, timeline.day + 6)),
      progress: 0, isCompleted: false, milestones: []
    };
  }

  function openTask(existing, node) {
    const task = existing || newTask();
    let color = task.color, icon = task.icon;
    $('#edit-heading').textContent = existing ? '编辑活动' : '添加新活动';
    $('#submit').textContent = existing ? '保存修改' : '添加活动';
    $('#delete').hidden = !existing;
    $('#editor .error').textContent = '';
    $('#task-title').value = task.title;
    $('#start').value = task.startDate;
    $('#end').value = task.endDate;
    choices($('#colors'), Object.entries(P.colors).map(([key, pair]) => [key, ...pair]), color, key => color = key);
    choices($('#icons'), P.icons.map(i => [i, i]), icon, key => icon = key);
    const slider = $('#task-progress');
    slider.value = progressOf(task);
    slider.oninput = () => { $('#editor output').value = slider.value + '%'; };
    slider.oninput();
    $('#nodes').replaceChildren();
    for (const m of task.milestones) addNode(m.label, m.date);
    $('#new-node').onclick = () => addNode('', $('#end').value).focus();
    $('#delete').onclick = () => {
      if (!confirm(`删除“${task.title}”及其里程碑？`)) return;
      editor.close();
      changeTasks(state.tasks.filter(t => t.id !== task.id));
      notify('活动已删除，可撤销');
    };
    $('#task-form').onsubmit = event => {
      event.preventDefault();
      const title = $('#task-title').value.trim();
      const milestones = Array.from($('#nodes').children, row => ({
        label: row.children[0].value.trim(), date: row.children[1].value
      }));
      const changedProgress = Number(slider.value) !== progressOf(task);
      const next = {
        ...task, title, color, icon, milestones, startDate: $('#start').value, endDate: $('#end').value,
        progress: changedProgress ? Number(slider.value) : task.progress,
        isCompleted: changedProgress ? Number(slider.value) === 100 : task.isCompleted
      };
      const error = !title || milestones.some(m => !m.label) ? '请填写活动和节点名称' : dateError(next);
      if (error) {
        $('#editor .error').textContent = error;
        return;
      }
      editor.close();
      if (existing) {
        const moved = next.startDate !== task.startDate;
        updateTask(task, next, moved ? P.dayOf(next.startDate) + 0.5 : undefined);
      } else {
        clearFilters();
        changeTasks([...state.tasks, next], P.dayOf(next.startDate) + 0.5);
        timeline.bars.find(b => b.task.id === next.id)?.closest('.row')
          .querySelector('.label').scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    };
    editor.showModal();
    editor.scrollTop = 0;
    if (node === 'new') $('#new-node').click();
    else if (typeof node === 'number') $('#nodes').children[node].firstElementChild.focus();
    else $('#task-title').select();
  }

  $('#add').onclick = $('#first').onclick = () => openTask();
  $('#sample').onclick = () => {
    if (state.tasks.length) return;
    clearFilters();
    const base = P.dayOf(today);
    const items = [
      ['需求调研与访谈', '📝', -6, 1, 85, '访谈汇总'],
      ['交互原型设计', '🎨', -3, 5, 45, '原型评审'],
      ['应用开发', '💻', -1, 9, 20, '功能联调'],
      ['可用性测试', '🎯', 5, 10, 0],
      ['整理演示材料', '✨', 7, 12, 0],
      ['项目发布', '🚀', 13, 13, 0, '发布'],
      ['项目立项', '📌', -8, -5, 100]
    ];
    const samples = items.map(([title, icon, start, end, progress, label], i) => ({
      id: Date.now() + i, title, icon, color: Object.keys(P.colors)[i],
      startDate: P.iso(base + start), endDate: P.iso(base + end), isCompleted: progress === 100,
      progress, milestones: label ? [{ label, date: P.iso(base + end) }] : []
    }));
    changeTasks(samples);
    fit();
    notify('已添加 7 项示例活动，可撤销');
  };

  $('#filters').onclick = event => {
    const tab = event.target.closest('[data-filter]');
    if (!tab) return;
    filter = tab.dataset.filter;
    render();
    timeline.scroll.scrollTop = 0;
  };
  query.oninput = () => { render(); timeline.scroll.scrollTop = 0; };
  $('#clear-filters').onclick = () => { clearFilters(); render(); };
  $('#details').onchange = event => {
    persist({ details: event.target.checked });
    $('#board').classList.toggle('detailed', state.details);
  };
  $('#list-mode').onclick = () => {
    const list = $('#board').classList.toggle('list-view');
    $('#list-mode').setAttribute('aria-pressed', list);
    $('#list-mode').title = list ? '切换甘特图视图' : '切换列表视图';
    if (!list) timeline.layout(timeline.day + 0.5);
  };

  function setZoom(value) {
    zoom.value = value;
    timeline.zoomTo(value);
    persist({ zoom: value });
  }

  function fit() {
    const range = P.fit(visible, timeline.measure(), timeline.day);
    zoom.value = range.zoom;
    timeline.layout(range.center, range.zoom);
    persist({ zoom: range.zoom });
  }
  $('#fit').onclick = fit;
  zoom.oninput = () => timeline.zoomTo(Number(zoom.value));
  zoom.onchange = () => persist({ zoom: Number(zoom.value) });
  $('#zoom-in').onclick = () => setZoom(Math.min(100, state.zoom * 1.25));
  $('#zoom-out').onclick = () => setZoom(Math.max(0.001, state.zoom / 1.25));
  $('#today').onclick = () => timeline.go(P.dayOf(today));
  $('#focus').onclick = () => timeline.go(timeline.day);

  function monthStep(direction) {
    const date = new Date(Math.floor(timeline.center()) * 86400000);
    date.setUTCDate(15);
    date.setUTCMonth(date.getUTCMonth() + direction);
    const day = Math.max(P.firstDay, Math.min(P.lastDay, date.getTime() / 86400000));
    timeline.layout(day + 0.5);
  }
  $('#previous').onclick = () => monthStep(-1);
  $('#next-month').onclick = () => monthStep(1);
  $('#month').onclick = () => {
    $('#target-date').value = P.iso(Math.floor(timeline.center()));
    $('#jump').showModal();
  };
  function yearStep(direction) {
    const target = $('#target-date');
    if (!P.validDate(target.value)) return;
    const year = Math.min(9999, Math.max(1, Number(target.value.slice(0, 4)) + direction));
    const value = String(year).padStart(4, '0') + target.value.slice(4);
    target.value = P.validDate(value) ? value : value.slice(0, -2) + '28';
  }
  $('#last-year').onclick = () => yearStep(-1);
  $('#next-year').onclick = () => yearStep(1);
  $('#jump form').onsubmit = event => {
    event.preventDefault();
    timeline.go(P.dayOf($('#target-date').value));
    $('#jump').close();
  };

  function paintBackground() {
    const { type, val } = state.bg;
    const value = type === 'color' ? P.backgrounds[val][1] :
      type === 'image' ? `url("${val.replaceAll('"', '%22')}") center/cover` : val;
    document.body.style.background = value;
    document.body.classList.toggle('custom-bg', type !== 'color');
  }
  function chooseBackground(bg) {
    persist({ bg });
    paintBackground();
    themes.close();
  }
  $('#appearance').onclick = () => {
    $('#themes .error').textContent = '';
    const options = Object.entries(P.backgrounds).map(([key, pair]) => [key, ...pair]);
    choices($('#presets'), options, state.bg.val, val => chooseBackground({ type: 'color', val }));
    $('#custom').value = state.bg.type === 'customColor' ? state.bg.val : '#0f172a';
    $('#image').value = state.bg.type === 'image' ? state.bg.val : '';
    themes.showModal();
  };
  $('#custom').onchange = event => chooseBackground({ type: 'customColor', val: event.target.value });
  $('#themes form').onsubmit = event => {
    event.preventDefault();
    try { chooseBackground(P.background({ type: 'image', val: $('#image').value.trim() })); }
    catch { $('#themes .error').textContent = '请填写有效的 HTTP 或 HTTPS 图片地址'; }
  };

  function download(text, kind) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `TimeFlow-${kind}-${today}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  $('#manage').onclick = $('#storage').onclick = () => {
    $('#file-error').textContent = '';
    fileDialog.showModal();
  };
  $('#export').onclick = () => download(P.backup(state), 'backup');
  $('#raw').onclick = () => download(store.original(), 'recovery');
  $('#import').onclick = () => $('#file').click();

  function replaceState(next, mode) {
    try {
      store.save(next, mode);
    } catch (error) {
      $('#file-error').textContent = error.message;
      return;
    }
    state = next;
    undoStack = [];
    clearFilters();
    storageStatus();
    renderTitle();
    paintBackground();
    timeline.selected = null;
    render(initialCenter());
    timeline.scroll.scrollTop = 0;
    fileDialog.close();
    notify(mode === 'reset' ? '已恢复初始设置' : `已导入 ${state.tasks.length} 项活动`);
  }

  $('#file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    $('#file-error').textContent = '';
    try {
      const next = P.parseBackup(await file.text());
      if (!fileDialog.open) return;
      const external = next.bg.type === 'image' ? `\n外链背景将访问 ${new URL(next.bg.val).origin}。` : '';
      if (confirm(`导入 ${next.tasks.length} 项活动和设置？这会替换现有的 ${state.tasks.length} 项活动，无法撤销。${external}`)) {
        replaceState(next, 'import');
      }
    } catch (error) {
      $('#file-error').textContent = '未导入。' + error.message;
    }
  };
  $('#reset').onclick = () => {
    if (confirm('确定重置 TimeFlow 的全部活动和设置？此操作无法撤销，建议先导出备份。')) {
      replaceState(P.defaults(), 'reset');
    }
  };
  document.querySelectorAll('[data-close]').forEach(button => {
    button.onclick = () => button.closest('dialog').close();
  });

  document.addEventListener('keydown', event => {
    if (event.isComposing || $('dialog[open]') || event.target.matches('input, textarea')) return;
    if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      query.focus();
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undo();
    }
  });

  function tick() {
    const now = new Date(), date = P.localDate(now);
    $('#clock').textContent = [now.getHours(), now.getMinutes(), now.getSeconds()].map(P.pad).join(':');
    $('#date').textContent = `${now.getMonth() + 1}月${now.getDate()}日 周${'日一二三四五六'[now.getDay()]}`;
    if (date !== today) {
      today = date;
      rowCache = new WeakMap();
      render();
    }
  }

  const SENTENCES = [
    "天空没有极限，我的星空没有极限 ——《天空没有极限》",
    "我已无所畏惧，让未来也畏惧我 ——《句号》",
    "有没有一种爱，能跨越时间与距离 ——《光年之外》",
    "全都是泡沫，只一刹的花火 ——《泡沫》",
    "风雨中逆行着，做自己唯一的英雄 ——《孤独》",
    "不怕前路漫长，至少我们在发光 ——《萤火》",
    "用尽全力，直到再也没有遗憾 ——《新的心跳》",
    "我是我的护城河，谁也别想改变我 ——《岩石里的花》",
    "时光的列车，呼啸着带走错过的 ——《画》",
    "逆风飞行，也要骄傲地翱翔 ——《骄傲的少年》",
    "黑夜之所以黑，是为了给你满天繁星 ——《星光》",
    "把遗憾揉碎，散落进昨夜的梦里 ——《回忆的沙漏》",
    "就算世界与我为敌，我也绝不委屈自己 ——《摩天动物园》",
    "只要有心跳，就有未知的期待 ——《新的心跳》",
    "不要放弃，未来有无数种可能 ——《启示录》"
  ];
  let quote = 0;
  $('#quote').textContent = SENTENCES[quote];
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setInterval(() => {
      quote = (quote + 1) % SENTENCES.length;
      $('#quote').textContent = SENTENCES[quote];
    }, 12000);
  }

  // Open near the closest activity if the entire plan is in another month or year.
  function initialCenter() {
    const day = P.dayOf(today);
    if (!state.tasks.length) return day + 0.5;
    let closest = null;
    for (const task of state.tasks) {
      const candidate = Math.min(P.dayOf(task.endDate), Math.max(day, P.dayOf(task.startDate)));
      if (closest === null || Math.abs(candidate - day) < Math.abs(closest - day)) closest = candidate;
    }
    return closest + 0.5;
  }

  storageStatus(store.warning());
  renderTitle();
  paintBackground();
  render(initialCenter());
  tick();
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
})();
