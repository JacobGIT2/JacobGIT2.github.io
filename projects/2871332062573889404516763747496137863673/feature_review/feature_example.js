function createFeatureExample(prefix = '') {
  const $ = id => document.getElementById(prefix + id);
  const colors = ['#007967', '#b34e23', '#3565b2', '#795395', '#9a6b08'];
  const svgNS = 'http://www.w3.org/2000/svg';
  const table = $('feature-rows'), map = $('measurement-map'), photo = $('evidence-photo');
  const groups = $('feature-groups'), layers = $('feature-layers'), wires = $('feature-wires');
  let example, rows = [], pinned = null, preview = null, repaint = 0;

  function svg(name, attributes) {
    const node = document.createElementNS(svgNS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function highlight() {
    const active = preview ?? pinned;
    rows.forEach((_, i) => {
      const row = table.rows[i];
      row.querySelector('button').setAttribute('aria-pressed', String(pinned === i));
      row.classList.toggle('selected', active === i);
      layers.children[i].classList.toggle('dim', active !== null && active !== i);
      wires.querySelector('[data-wire="'+i+'"]')?.classList.toggle('dim', active !== null && active !== i);
    });
    if (active !== null) {
      const selected = wires.querySelector('[data-wire="'+active+'"]');
      if (selected) wires.append(selected);
    }
  }

  function drawWires() {
    if (!example || !rows.length) return;
    const box = map.getBoundingClientRect(), frame = photo.getBoundingClientRect();
    if (!box.width || !frame.width) return;
    const stacked = getComputedStyle(map).display === 'flex';
    wires.setAttribute('viewBox', '0 0 '+box.width+' '+box.height);
    const defs = svg('defs', {});
    wires.replaceChildren(defs);
    rows.forEach((field, i) => {
      const anchor = table.rows[i].querySelector('.wire-start').getBoundingClientRect();
      const x = anchor.left + anchor.width / 2 - box.left;
      const y = anchor.top + anchor.height / 2 - box.top;
      const tx = frame.left - box.left + field.target[0] * frame.width / example.width;
      const ty = frame.top - box.top + field.target[1] * frame.height / example.height;
      const marker = svg('marker', {id:prefix+'arrow-'+i, viewBox:'0 0 12 10', refX:10.7, refY:5,
        markerWidth:11, markerHeight:9, markerUnits:'userSpaceOnUse', orient:'auto'});
      marker.append(svg('path',{d:'M1 1 L11 5 L1 9 L3.3 5 Z',fill:colors[i],stroke:'#fff','stroke-width':0.8}));
      defs.append(marker);
      let route;
      if (stacked) {
        // Keep the vertical runs in a dedicated gutter, outside all table text.
        const lane = box.width - 30 + i*4.8;
        route = 'M'+x+','+y+' H'+lane+' V'+ty+' H'+tx;
      } else {
        const gap = frame.left - box.left - x;
        const startBend = x + Math.max(7, gap * .55);
        const endBend = frame.left - box.left + (tx - frame.left + box.left) * .44;
        route = 'M'+x+','+y+' C'+startBend+','+y+' '+endBend+','+ty+' '+tx+','+ty;
      }
      const group = svg('g', {'data-wire':i});
      group.append(svg('path',{d:route,fill:'none',stroke:'#fff','stroke-opacity':.86,'stroke-width':3.5,'stroke-linejoin':'round'}));
      group.append(svg('path',{d:route,fill:'none',stroke:colors[i],'stroke-width':1.65,'stroke-linejoin':'round','marker-end':'url(#'+prefix+'arrow-'+i+')'}));
      wires.append(group);
    });
    highlight();
  }

  function scheduleDraw() {
    cancelAnimationFrame(repaint);
    repaint = requestAnimationFrame(drawWires);
  }

  function showColumnRuler(group) {
    const ruler = group.columnRuler;
    $('column-guide').hidden = !ruler;
    if (!ruler) return;
    const {left, right, center, supported} = ruler;
    const lo = supported[0], hi = supported[supported.length - 1];
    const span = supported.length ? hi - lo + 1 : 0;
    $('ruler-title').textContent = group.label+'的跨度和列数为什么不同？';
    $('ruler-left').textContent = 'x = '+left;
    $('ruler-center').textContent = '盒心 '+center;
    $('ruler-right').textContent = 'x = '+right;
    const spanStrip = $('span-strip'), countStrip = $('count-strip');
    for (const strip of [spanStrip, countStrip]) {
      strip.replaceChildren();
      strip.setAttribute('viewBox', left+' 0 '+(right-left+1)+' 10');
    }
    if (span) spanStrip.append(svg('rect', {x:lo, y:2, width:span, height:6, fill:colors[0]}));
    for (const x of supported) {
      countStrip.append(svg('rect', {x:x+.08, y:1, width:.84, height:8, fill:colors[2]}));
    }
    for (const strip of [spanStrip, countStrip]) {
      strip.append(svg('line', {x1:center+.5, y1:0, x2:center+.5, y2:10,
        stroke:'#273d3f', 'stroke-dasharray':'3 2', 'vector-effect':'non-scaling-stroke'}));
    }
    $('ruler-caption').textContent = span
      ? '绿色横条从第 '+lo+' 列连到第 '+hi+' 列，共 '+span+' 列。逐列检查，蓝色的 '+supported.length+
        ' 列各有至少 4 个鞋材候选像素，其间另有 '+(span-supported.length)+' 列未达标。'
      : '这条带没有达标列，E 将跨度、偏移和列数都记为 0。';
  }

  function showRuleComparison(comparison) {
    $('rule-guide').hidden = !comparison;
    if (!comparison) return;
    $('rule-title').textContent = comparison.title || '同一个 E 在不同帧如何给分？';
    $('rule-note').textContent = comparison.note || '';
    const frames = $('rule-frames');
    frames.replaceChildren();
    comparison.rows.forEach((values, i) => {
      const card = document.createElement('section'), title = document.createElement('h4');
      title.textContent = comparison.headers[0]+'　'+values[0];
      card.append(title);
      const photo = comparison.images?.[i];
      if (photo) {
        const img = document.createElement('img');
        img.src = photo.src; img.alt = photo.alt;
        card.append(img);
      }
      const details = document.createElement('dl');
      values.slice(1).forEach((value, j) => {
        const term = document.createElement('dt'), desc = document.createElement('dd');
        term.textContent = comparison.headers[j + 1]; desc.textContent = value;
        details.append(term, desc);
      });
      card.append(details);
      frames.append(card);
    });
  }

  function setGroup(index) {
    for (const [n, b] of [...groups.children].entries()) b.setAttribute('aria-pressed', String(index === n));
    const group = example.groups[index];
    rows = group.rows;
    if (!prefix) showColumnRuler(group);
    pinned = preview = null;
    layers.replaceChildren();
    table.replaceChildren();
    rows.forEach((field, i) => {
      const tr = table.insertRow();
      tr.style.setProperty('--field', colors[i]);
      const heading = document.createElement('th');
      heading.scope = 'row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'field-button';
      button.textContent = field.name;
      button.setAttribute('aria-label', field.name+'，'+field.value+'，突出显示对应测量');
      heading.append(button); tr.append(heading);
      const value = tr.insertCell(), how = tr.insertCell();
      value.className = 'field-value'; value.textContent = field.value;
      how.className = 'field-how'; how.textContent = field.how;
      const anchor = document.createElement('span'); anchor.className = 'wire-start'; how.append(anchor);
      const layer = document.createElement('img'); layer.alt = ''; layer.src = field.layer;
      layers.append(layer);
      tr.onclick = () => { pinned = pinned === i ? null : i; preview = null; highlight(); };
      tr.onpointerenter = e => { if (e.pointerType === 'mouse' && pinned === null) { preview = i; highlight(); } };
      tr.onpointerleave = () => { preview = null; highlight(); };
    });
    drawWires();
    scheduleDraw();
  }

  function setTask(taskData) {
    example = taskData.example;
    if (!prefix) {
      $('feature-title').textContent = example.title;
      $('feature-summary').textContent = example.summary;
      showRuleComparison(example.ruleComparison);
      $('example-caption').textContent = example.frame+' · 原始 RGB 局部放大 · 读数按原图像素计算';
    }
    const base = $('frame-photo');
    base.src = example.image;
    base.alt = taskData.name+'的单帧 RGB，表中每个数值用箭头连接到对应测量依据。';
    base.onload = scheduleDraw;
    photo.style.aspectRatio = example.width+' / '+example.height;
    photo.style.maxWidth = 'min(100%, '+(example.width/example.height*(prefix ? 210 : 405))+'px)';
    groups.replaceChildren();
    if (example.groups.length > 1) {
      example.groups.forEach((group, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = group.label; b.onclick = () => setGroup(i);
        groups.append(b);
      });
    }
    setGroup(0);
  }

  new ResizeObserver(scheduleDraw).observe(map);
  window.addEventListener('resize', scheduleDraw);
  document.fonts?.ready.then(scheduleDraw);
  return {setTask};
}
