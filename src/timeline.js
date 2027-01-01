class Timeline {
  constructor(onSelect, onMove, onEdit) {
    this.scroll = document.getElementById('scroll');
    this.sheet = document.getElementById('sheet');
    this.ruler = document.getElementById('ruler');
    this.onSelect = onSelect;
    this.onMove = onMove;
    this.onEdit = onEdit;
    this.zoom = 35;
    this.width = 0;
    this.bars = [];
    this.grid = document.getElementById('grid');
    this.cursor = document.getElementById('cursor');
    this.todayLine = document.getElementById('now-line');
    this.selected = null;

    let frame;
    this.scroll.addEventListener('scroll', () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        this.paintHeader();
      });
    });
    new ResizeObserver(() => {
      if (this.width !== this.measure()) this.layout(this.center());
    }).observe(this.scroll);

    this.ruler.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      this.ruler.setPointerCapture(event.pointerId);
      this.pick(event.clientX);
    };
    this.ruler.onpointermove = event => {
      if (this.ruler.hasPointerCapture(event.pointerId)) this.pick(event.clientX);
    };
    this.ruler.onkeydown = event => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -7, ArrowUp: 7 }[event.key];
      if (step) {
        event.preventDefault();
        this.go(this.day + step);
      }
    };
    this.sheet.addEventListener('pointerdown', event => this.beginMove(event));
    this.sheet.addEventListener('click', event => {
      const bar = event.target.closest('.bar-body');
      if (!bar) return;
      if (!this.moved || !event.detail) this.onEdit(bar.closest('.bar').task);
      this.moved = false;
    });
  }

  get day() { return this.selected ?? this.today; }
  measure() {
    return Math.max(1, this.scroll.clientWidth - this.sheet.querySelector('.corner').offsetWidth);
  }

  center() {
    return this.origin + (this.scroll.scrollLeft + this.width / 2) / this.zoom;
  }

  update(tasks, today, zoom, center) {
    this.today = today;
    this.bounds = Planner.span(tasks, today);
    this.bars = Array.from(this.sheet.querySelectorAll('.bar'));
    this.layout(center ?? (this.width ? this.center() : this.day + 0.5), zoom);
  }

  // The cursor and viewport are calendar positions. Pixel coordinates are derived after every zoom.
  layout(center, zoom = this.zoom) {
    const { firstDay, lastDay } = Planner;
    this.width = this.measure();
    const left = Math.min(this.bounds.start, this.today, this.day, Math.floor(center));
    const right = Math.max(this.bounds.end, this.today, this.day, Math.floor(center));
    // Keep even extreme imported ranges within the browser's maximum layout width.
    this.zoom = Math.max(this.width / (lastDay - firstDay + 1),
      Math.min(zoom, 12000000 / (right - left + 1)));
    const buffer = Math.max(370, Math.ceil(this.width / this.zoom));
    this.origin = Math.max(firstDay, left - buffer);
    this.limit = Math.min(lastDay, right + buffer);
    this.sheet.style.setProperty('--axis', (this.limit - this.origin + 1) * this.zoom + 'px');
    this.sheet.style.setProperty('--day', this.zoom + 'px');
    this.sheet.style.setProperty('--week-offset', ((2 - this.origin) % 7) * this.zoom + 'px');
    this.sheet.classList.toggle('compact', this.zoom < 18);
    for (const bar of this.bars) {
      const task = bar.task;
      bar.style.left = (bar.start - this.origin) * this.zoom + 'px';
      const width = bar.days * this.zoom;
      bar.style.width = Math.max(1, width) + 'px';
      bar.classList.toggle('narrow', width < (task.milestones.length ? 86 : 55));
    }
    this.scroll.scrollLeft = (center - this.origin) * this.zoom - this.width / 2;
    this.ruler.setAttribute('aria-valuemin', this.origin);
    this.ruler.setAttribute('aria-valuemax', this.limit);
    this.mark(true);
  }

  zoomTo(zoom) {
    const center = this.center();
    const offset = this.day + 0.5 - center;
    // Anchor to the cursor when visible, otherwise to the viewport center.
    const visible = Math.abs(offset * this.zoom) < this.width / 2;
    this.layout(visible ? this.day + 0.5 - offset * this.zoom / zoom : center, zoom);
  }

  go(day) {
    day = Math.max(Planner.firstDay, Math.min(Planner.lastDay, day));
    this.selected = day === this.today ? null : day;
    this.layout(day + 0.5);
  }

  pick(clientX) {
    const x = clientX - this.ruler.getBoundingClientRect().left;
    const day = Math.max(this.origin, Math.min(this.limit, this.origin + Math.floor(x / this.zoom)));
    if (day !== this.day) {
      this.selected = day === this.today ? null : day;
      this.mark();
    }
  }

  mark(rebuild = false) {
    const position = day => (day - this.origin + 0.5) * this.zoom + 'px';
    this.todayLine.style.setProperty('--today', position(this.today));
    this.cursor.style.setProperty('--picked', position(this.day));
    this.cursor.hidden = this.day === this.today;
    this.ruler.setAttribute('aria-valuenow', this.day);
    this.ruler.setAttribute('aria-valuetext', Planner.iso(this.day));
    if (rebuild) this.paintHeader(true);
    else {
      for (const tick of this.ruler.children) {
        tick.classList.toggle('picked', this.day !== this.today && tick.start <= this.day && this.day < tick.end);
      }
    }
    this.onSelect(this.day);
  }

  // Only mount cells within a viewport of the visible range, even for decade-long projects.
  paintHeader(force = false) {
    const middle = Planner.iso(Math.floor(this.center()));
    const month = middle.slice(0, 7);
    if (this.month !== month) {
      this.month = month;
      document.querySelector('#month span').textContent = month.slice(0, 4) + '年' + Number(month.slice(5)) + '月';
    }
    const x = this.scroll.scrollLeft;
    if (!force && Math.abs(this.headerX - x) < this.width * 0.6) return;
    this.headerX = x;
    const from = Math.max(this.origin, this.origin + Math.floor((x - this.width) / this.zoom));
    const to = Math.min(this.limit, this.origin + Math.ceil((x + 2 * this.width) / this.zoom));
    const cells = document.createDocumentFragment();
    const lines = document.createDocumentFragment();
    const cell = (day, end, top, bottom, weekend = false) => {
      const el = document.createElement('div');
      el.className = 'tick';
      el.start = day;
      el.end = end;
      el.style.left = (day - this.origin) * this.zoom + 'px';
      el.style.width = (end - day) * this.zoom + 'px';
      if (weekend) el.classList.add('weekend');
      if (day <= this.today && end > this.today) el.classList.add('today');
      if (this.day !== this.today && day <= this.day && end > this.day) el.classList.add('picked');
      const small = document.createElement('small'), label = document.createElement('b');
      small.textContent = top;
      label.textContent = bottom;
      el.append(small, label);
      cells.append(el);
      if (this.zoom < 18) {
        const line = document.createElement('i');
        line.style.left = el.style.left;
        lines.append(line);
      }
    };

    if (this.zoom >= 18) {
      for (let day = from; day <= to; day++) {
        const date = new Date(day * 86400000), week = date.getUTCDay();
        const top = date.getUTCDate() === 1 ? (date.getUTCMonth() + 1) + '月' : '日一二三四五六'[week];
        cell(day, day + 1, top, date.getUTCDate(), week === 0 || week === 6);
      }
    } else if (this.zoom >= 5) {
      for (let day = from - ((from + 3) % 7 + 7) % 7; day <= to; day += 7) {
        const date = new Date(day * 86400000);
        cell(day, day + 7, day <= this.today && day + 7 > this.today ? '本周' : '周一', (date.getUTCMonth() + 1) + '/' + date.getUTCDate());
      }
    } else {
      const date = new Date(from * 86400000);
      const stride = [1, 3, 6, 12, 60, 120, 600, 1200, 6000, 12000, 60000, 120000]
        .find(n => n * 28 * this.zoom >= 46) || 120000;
      const month = (date.getUTCFullYear() - 1) * 12 + date.getUTCMonth();
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() - month % stride);
      while (date.getTime() / 86400000 <= to) {
        const start = date.getTime() / 86400000;
        const year = date.getUTCFullYear(), mark = date.getUTCMonth() + 1;
        date.setUTCMonth(date.getUTCMonth() + stride);
        const end = Math.min(this.limit + 1, date.getTime() / 86400000);
        if (stride > 12) {
          cell(start, end, year + ' 至', Math.min(9999, year + stride / 12 - 1));
        } else if (stride === 12) {
          cell(start, end, '年份', year);
        } else {
          cell(start, end, year, stride === 1 ? mark + '月' : mark + '–' + (mark + stride - 1) + '月');
        }
      }
    }
    this.ruler.replaceChildren(cells);
    this.grid.replaceChildren(lines);
  }

  beginMove(event) {
    const handle = event.target.closest('.bar-body');
    this.moved = false;
    if (!handle || event.button !== 0 || !event.isPrimary) return;
    const bar = handle.closest('.bar'), originX = event.clientX;
    const label = handle.firstElementChild, original = label.textContent;
    let delta = 0;
    handle.setPointerCapture(event.pointerId);
    const move = e => {
      if (e.pointerId !== event.pointerId || (!this.moved && Math.abs(e.clientX - originX) < 5)) return;
      this.moved = true;
      delta = Math.round((e.clientX - originX) / this.zoom);
      bar.style.transform = 'translateX(' + delta * this.zoom + 'px)';
      bar.classList.add('moving');
      label.textContent = (delta > 0 ? '+' : '') + delta + ' 天';
    };
    const finish = e => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      if (e.pointerId !== undefined && e.pointerId !== event.pointerId) return;
      handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
      document.removeEventListener('keydown', finish);
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      bar.style.transform = '';
      bar.classList.remove('moving');
      label.textContent = original;
      if (e.type === 'pointerup' && delta) this.onMove(bar.task, delta);
    };
    handle.onpointermove = move;
    handle.onpointerup = handle.onlostpointercapture = finish;
    document.addEventListener('keydown', finish);
  }
}
