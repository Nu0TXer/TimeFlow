// Calendar arithmetic uses whole civil days. Only "today" depends on the local time zone.
const Planner = (() => {
  const DAY = 86400000;
  const pad = n => String(n).padStart(2, '0');
  const iso = day => new Date(day * DAY).toISOString().slice(0, 10);
  const localDate = now => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const dayOf = value => Date.parse(value + 'T00:00:00Z') / DAY;
  const firstDay = dayOf('0001-01-01');
  const lastDay = dayOf('9999-12-31');

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
    const day = dayOf(value);
    return day >= firstDay && day <= lastDay && iso(day) === value;
  }

  function status(task, date) {
    if (task.isCompleted) return 'done';
    if (date < task.startDate) return 'future';
    if (date > task.endDate) return 'late';
    return 'active';
  }

  function selectTasks(tasks, date, filter, query) {
    const term = query.trim().toLowerCase();
    const matches = text => text.toLowerCase().includes(term);
    return tasks.filter(task =>
      (filter === 'all' || status(task, date) === filter) &&
      (!term || matches(task.title) || task.milestones.some(m => matches(m.label)))
    ).sort((a, b) => Number(!!a.isCompleted) - Number(!!b.isCompleted));
  }

  function shiftTask(task, delta) {
    const dates = [task.startDate, task.endDate, ...task.milestones.map(m => m.date)];
    if (dates.some(date => dayOf(date) + delta < firstDay || dayOf(date) + delta > lastDay)) {
      throw new Error('移动后的日期超出范围');
    }
    const move = date => iso(dayOf(date) + delta);
    return {
      ...task, startDate: move(task.startDate), endDate: move(task.endDate),
      milestones: task.milestones.map(m => ({ ...m, date: move(m.date) }))
    };
  }

  function span(tasks, fallback) {
    if (!tasks.length) return { start: fallback, end: fallback };
    let start = lastDay, end = firstDay;
    for (const task of tasks) {
      start = Math.min(start, dayOf(task.startDate));
      end = Math.max(end, dayOf(task.endDate));
    }
    return { start, end };
  }

  function fit(tasks, width, fallback) {
    const { start, end } = span(tasks, fallback);
    return {
      center: (start + end + 1) / 2,
      zoom: tasks.length ? Math.min(100, Math.max(1, width * 0.9) / (end - start + 1)) : 35
    };
  }

  // Keep the original color identifiers so existing gantt-* records round-trip.
  const colors = {
    'bg-blue-500': ['星蓝', '#579aff'],
    'bg-purple-500': ['紫罗兰', '#ac88ff'],
    'bg-emerald-500': ['翡翠', '#34d7b2'],
    'bg-orange-500': ['橙黄', '#ffa768'],
    'bg-pink-500': ['粉红', '#f584bb'],
    'bg-cyan-500': ['青蓝', '#43cce7'],
    'bg-sky-400': ['天蓝', '#66c4ff'],
    'bg-lime-400': ['青柠', '#aad967'],
    'bg-indigo-500': ['靛蓝', '#858bff'],
    'bg-rose-500': ['玫红', '#fb7185'],
    'bg-amber-500': ['琥珀', '#f7c452'],
    'bg-teal-400': ['青绿', '#5ed3cc']
  };
  const icons = ['✨', '🚀', '🎯', '💡', '📅', '📝', '🔥', '📌', '⚡', '🏆', '🎨', '💻', '🔮', '🔨'];
  const backgrounds = {
    'bg-slate-900': ['深空蓝', '#0c1322'],
    'bg-zinc-900': ['极简黑', '#17171b'],
    'bg-blue-950': ['海王星', '#122458'],
    'bg-teal-950': ['深海青', '#073837'],
    'bg-sky-950': ['天狼星', '#0b344f'],
    'bg-gradient-to-br from-slate-900 to-emerald-900': ['翡翠星云', 'linear-gradient(135deg,#0f172a,#064e3b)'],
    'bg-gradient-to-tr from-slate-900 via-purple-900 to-slate-900': ['紫晶幻境', 'linear-gradient(45deg,#0f172a,#522177,#0f172a)'],
    'bg-gradient-to-br from-indigo-950 to-cyan-900': ['冰晶极光', 'linear-gradient(135deg,#1e1b4b,#164e63)']
  };
  const defaults = () => ({
    tasks: [], title: 'TimeFlow', details: false, zoom: 35,
    bg: { type: 'color', val: 'bg-slate-900' }
  });
  const keys = Object.keys(defaults());
  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  function background({ type, val }) {
    check(typeof val === 'string', '背景格式不正确');
    if (type === 'image') {
      check(/^https?:\/\//i.test(val), '请填写 HTTP 或 HTTPS 图片地址');
      const url = new URL(val);
      check(!url.username && !url.password, '图片地址不能包含登录信息');
      return { type, val: url.href };
    }
    if (type === 'customColor') check(/^#[a-f\d]{6}$/i.test(val), '自定义颜色无效');
    else check(type === 'color' && has(backgrounds, val), '不支持的背景');
    return { type, val };
  }

  function normalizeTasks(tasks) {
    check(Array.isArray(tasks), '活动列表格式不正确');
    const ids = new Set();
    return tasks.map((task, i) => {
      const { id, title, icon = icons[0], color = 'bg-blue-500', startDate, endDate,
        milestones = [], progress = 0, isCompleted = false } = task;
      const prefix = `第 ${i + 1} 项活动`;
      check((Number.isSafeInteger(id) || (typeof id === 'string' && id.length)) &&
        !ids.has(String(id)), prefix + '的编号无效或重复');
      ids.add(String(id));
      check(typeof title === 'string' && typeof icon === 'string' &&
        typeof color === 'string' && has(colors, color), prefix + '的名称或样式无效');
      check(validDate(startDate) && validDate(endDate) && startDate <= endDate, prefix + '的起止日期无效');
      check(typeof isCompleted === 'boolean' && Number.isInteger(progress) && progress >= 0 &&
        progress <= 100 && Array.isArray(milestones), prefix + '的进度或节点无效');
      const nodes = milestones.map(({ label, date }) => {
        check(typeof label === 'string' && validDate(date), prefix + '的节点格式无效');
        return { label, date };
      });
      return { id, title, icon, color, startDate, endDate, progress, isCompleted, milestones: nodes };
    });
  }

  function normalize(key, value) {
    if (key === 'tasks') return normalizeTasks(value);
    if (key === 'bg') return background(value);
    if (key === 'title') check(typeof value === 'string', '标题格式不正确');
    if (key === 'details') check(typeof value === 'boolean', '详细指标设置无效');
    if (key === 'zoom') check(Number.isFinite(value) && value >= 1e-7 && value <= 100, '缩放比例无效');
    return value;
  }

  function backup(state) {
    return JSON.stringify({ app: 'TimeFlow', version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2);
  }

  function parseBackup(text) {
    let file;
    try { file = JSON.parse(text); } catch { throw new Error('文件不是有效的 JSON'); }
    check(file?.app === 'TimeFlow' && file.version === 1 && file.data, '请选择 TimeFlow 版本 1 的备份');
    return Object.fromEntries(keys.map(key => [key, normalize(key, file.data[key])]));
  }

  // Keep the last known values for conflict detection and rollback. Never clear the whole origin.
  function openStore(getStorage) {
    const raw = {}, state = defaults();
    let storage, damaged = false;
    try {
      storage = getStorage();
      for (const key of keys) {
        raw[key] = storage.getItem('gantt-' + key);
        if (raw[key] === null) continue;
        try { state[key] = normalize(key, JSON.parse(raw[key])); }
        catch { damaged = true; }
      }
    } catch { storage = null; }

    let saved = { ...state };
    function save(next, mode = 'edit') {
      check(storage, '本地存储不可用，请导出备份');
      check(!damaged || mode !== 'edit', '本地数据异常，已暂停自动保存');
      const changes = keys.filter(key => mode !== 'edit' || saved[key] !== next[key]);
      const write = (key, value) => {
        if (value === null) storage.removeItem('gantt-' + key);
        else storage.setItem('gantt-' + key, value);
      };
      const pending = {};
      for (const key of changes) {
        check(storage.getItem('gantt-' + key) === raw[key], '其他页面已修改数据，请先导出再刷新');
        pending[key] = mode === 'reset' ? null : JSON.stringify(next[key]);
      }
      const applied = [];
      try {
        for (const key of changes) {
          write(key, pending[key]);
          applied.push(key);
        }
      } catch {
        try { for (const key of applied.reverse()) write(key, raw[key]); }
        catch { damaged = true; throw new Error('回滚失败，请立即导出备份'); }
        throw new Error('写入失败，请检查存储空间并导出备份');
      }
      Object.assign(raw, pending);
      saved = { ...next };
      damaged = false;
    }

    return {
      state, save, get damaged() { return damaged; },
      original: () => JSON.stringify(Object.fromEntries(keys.map(k => ['gantt-' + k, raw[k]])), null, 2),
      warning: () => !storage ? '本地存储不可用，请导出备份' : damaged ? '本地数据异常，已暂停自动保存' : ''
    };
  }

  return { pad, iso, localDate, dayOf, validDate, firstDay, lastDay, status, selectTasks,
    shiftTask, span, fit, colors, icons, backgrounds, defaults, background, backup, parseBackup, openStore };
})();

if (typeof module !== 'undefined') module.exports = Planner;
