(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const data = window.SHOE_DATA;
  if (!data?.episodes?.length) {
    $("error").hidden = false;
    $("error").textContent = "无法读取回放数据。请检查 media/data.js 是否与本页保存在一起。";
    return;
  }
  const width = 320, height = 240;
  const shoes = [
    {name: "左鞋", row: "下排", ink: "#06745d", bright: "#65fbd2", pale: "#edf8f2"},
    {name: "右鞋", row: "上排", ink: "#a95510", bright: "#ffc16b", pale: "#fff5e7"}
  ];
  const sourceNames = {e: "E 读图", d: "D 开环", ref: "标注参考"};
  const sourceDescriptions = {e: "当前 RGB 的估计距离", d: "从首帧递推的距离", ref: "RGB 参考标注"};
  const exampleEpisode = data.episodes.find(item => item.id === data.example.id);
  const exampleFrame = data.example.frame;
  const parts = {
    static: {ep: exampleEpisode, frame: exampleFrame, selected: null, visible: {e: true, d: true, ref: true}},
    replay: {ep: exampleEpisode, frame: exampleFrame, selected: null, visible: {e: true, d: true, ref: true}}
  };
  const replay = parts.replay;
  function svg(tag, attributes) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }
  function episodeName(ep) {
    return (ep.split === "validation" ? "验证片段 " : "外部测试 ") + ep.label;
  }
  function readout(number) {
    if (!Number.isFinite(number)) return "—";
    if (number >= data.cap) return "≥" + data.cap;
    if (Number(number.toFixed(1)) >= data.cap) return "<" + data.cap;
    if (number > 0 && Number(number.toFixed(1)) === 0) return "<0.1";
    return number.toFixed(1);
  }
  function createTable(view) {
    const table = document.createElement("table");
    table.className = "measure-table";
    table.setAttribute("aria-label", view === "static" ? "示例帧的距离，单位像素" : "回放帧的距离，单位像素");
    const header = table.createTHead().insertRow();
    for (const label of ["距离特征", "E 读图", "D 开环", "参考标注"]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      header.append(th);
    }
    const body = table.createTBody();
    shoes.forEach((shoe, i) => {
      const row = body.insertRow();
      row.dataset.index = i;
      row.style.setProperty("--feature", shoe.ink);
      row.style.setProperty("--pale", shoe.pale);
      const th = document.createElement("th");
      th.scope = "row";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "feature-button";
      button.textContent = shoe.name + "中心到盒内" + shoe.row + "中心的距离";
      const coords = document.createElement("small");
      coords.textContent = "目标点 (" + data.targets[i].join(", ") + ")";
      button.append(coords);
      th.append(button);
      if (view === "static") {
        const anchor = document.createElement("span");
        anchor.className = "wire-anchor";
        th.append(anchor);
      }
      row.append(th);
      for (const key of Object.keys(sourceNames)) row.insertCell().dataset.source = key;
      row.addEventListener("click", () => {
        const state = parts[view];
        state.selected = state.selected === i ? null : i;
        refresh(view);
      });
    });
    $(view + "-table").append(table);
    for (const [key, label] of Object.entries(sourceNames)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "layer";
      btn.dataset.source = key;
      btn.title = "显示或隐藏" + sourceDescriptions[key];
      const swatch = document.createElement("span");
      swatch.className = "swatch " + key;
      swatch.ariaHidden = "true";
      btn.append(swatch, document.createTextNode(label));
      btn.addEventListener("click", () => {
        const visible = parts[view].visible;
        visible[key] = !visible[key];
        refresh(view);
      });
      $(view + "-layers").append(btn);
    }
  }
  function readableGuide(ep, frame, index) {
    const point = ep.xy?.[frame]?.[index];
    const distance = ep.ref?.[frame]?.[index];
    if (!point || !Number.isFinite(distance) || distance >= data.cap) return null;
    const [x, y] = point;
    return x >= 0 && x < width && y >= 0 && y < height ? point : null;
  }
  function paintOverlay(view) {
    const {ep, frame, visible, selected} = parts[view];
    const overlay = $(view + "-overlay");
    overlay.replaceChildren();
    shoes.forEach((shoe, i) => {
      if (selected !== null && selected !== i) return;
      const [x, y] = data.targets[i];
      const group = svg("g", {fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round"});
      for (const key of ["e", "d"]) {
        const radius = ep[key][frame][i];
        if (!visible[key] || radius <= 0) continue;
        const shape = {cx: x, cy: y, r: radius};
        if (key === "d") shape["stroke-dasharray"] = "3.5 3.8";
        group.append(svg("circle", {...shape, stroke: "#142b24", "stroke-width": key === "d" ? 2.2 : 1.8, opacity: .86}));
        group.append(svg("circle", {...shape, stroke: shoe.bright, "stroke-width": key === "d" ? 1.35 : .9}));
      }
      const point = readableGuide(ep, frame, i);
      if (visible.ref && point) {
        const [cx, cy] = point;
        const line = {x1: x, y1: y, x2: cx, y2: cy};
        group.append(svg("line", {...line, stroke: "#14251f", "stroke-width": 1.85}));
        group.append(svg("line", {...line, stroke: "#fff", "stroke-width": .95}));
        group.append(svg("circle", {cx, cy, r: 2.3, fill: "#fff", stroke: "#14251f", "stroke-width": .85}));
      }
      if (visible.e || visible.d || (visible.ref && ep.ref)) {
        const d = "M" + (x - 3.3) + " " + y + "h6.6 M" + x + " " + (y - 3.3) + "v6.6";
        group.append(svg("path", {d, stroke: "#17241d", "stroke-width": 2.45}));
        group.append(svg("path", {d, stroke: shoe.bright, "stroke-width": 1.25}));
      }
      overlay.append(group);
    });
  }
  function drawLeaders() {
    const state = parts.static;
    const root = $("measurement-layout").getBoundingClientRect();
    const frame = $("static-box").getBoundingClientRect();
    const wires = $("leaders");
    wires.setAttribute("viewBox", "0 0 " + root.width + " " + root.height);
    wires.replaceChildren();
    const defs = svg("defs", {});
    wires.append(defs);
    const stacked = matchMedia("(max-width: 710px)").matches;
    for (const row of $("static-table").querySelectorAll("tr[data-index]")) {
      const i = Number(row.dataset.index);
      if (state.selected !== null && state.selected !== i) continue;
      if (!state.visible.e && !state.visible.d && !state.visible.ref) continue;
      const anchor = row.querySelector(".wire-anchor").getBoundingClientRect();
      const ax = anchor.x + anchor.width / 2 - root.x, ay = anchor.y + anchor.height / 2 - root.y;
      const [x, y] = data.targets[i];
      // The arrow stops beside the fixed target cross, preserving the measured line and shoe-center dot.
      const tx = frame.x - root.x + x * frame.width / width + (stacked ? -5 : 5);
      const ty = frame.y - root.y + y * frame.height / height;
      const lane = 7 + i * 6;
      const edge = frame.right - root.left;
      const d = stacked ? 'M' + ax + ',' + ay + 'H' + lane + 'V' + ty + 'H' + tx
        : 'M' + ax + ',' + ay + ' C' + edge + ',' + ay + ' ' + edge + ',' + ty + ' ' + tx + ',' + ty;
      const marker = svg("marker", {id: "target-arrow-" + i, viewBox: "0 0 10 10", markerWidth: 8, markerHeight: 8,
        markerUnits: "userSpaceOnUse", orient: "auto", refX: 9, refY: 5});
      marker.append(svg("path", {d: "M1 1L9 5L1 9L3.5 5Z", fill: shoes[i].ink, stroke: "white", "stroke-width": .6}));
      defs.append(marker);
      wires.append(svg("path", {d, fill: "none", stroke: "white", "stroke-width": 3.3, opacity: .79}));
      wires.append(svg("path", {d, fill: "none", stroke: shoes[i].ink, "stroke-width": 1.35, "marker-end": "url(#target-arrow-" + i + ")"}));
    }
  }
  const plotWidth = 360, plotHeight = 44, inset = 3;
  function plotX(frame) {
    return inset + (plotWidth - 2 * inset) * frame / Math.max(1, replay.ep.count - 1);
  }
  function buildPlots() {
    const container = $("plots");
    container.replaceChildren();
    shoes.forEach((shoe, i) => {
      const plot = document.createElement("div");
      plot.className = "plot";
      plot.style.setProperty("--feature", shoe.ink);
      const name = document.createElement("span");
      name.className = "plot-label";
      name.textContent = shoe.name;
      const chart = svg("svg", {viewBox: '0 0 ' + plotWidth + ' ' + plotHeight, preserveAspectRatio: "none", role: "img",
        "aria-label": shoe.name + "在整个片段中的距离，纵轴从 0 到 100 像素，竖线为当前帧"});
      for (const key of ["ref", "e", "d"]) {
        const series = replay.ep[key];
        if (!series) continue;
        let drawing = false;
        const path = series.map((values, f) => {
          if (!Number.isFinite(values[i])) {
            drawing = false;
            return "";
          }
          const y = plotHeight - inset - values[i] * (plotHeight - 2 * inset) / data.cap;
          const cmd = drawing ? "L" : "M";
          drawing = true;
          return cmd + plotX(f).toFixed(2) + "," + y.toFixed(2);
        }).join(" ");
        const shape = {d: path, fill: "none", stroke: key === "ref" ? "#5e6862" : shoe.ink,
          "stroke-width": key === "ref" ? 1.5 : 1.25, "vector-effect": "non-scaling-stroke", "data-source": key};
        if (key !== "e") shape["stroke-dasharray"] = key === "ref" ? "1 2" : "4 3";
        if (key === "d") shape.stroke = i === 0 ? "#299f80" : "#d58835";
        chart.append(svg("path", shape));
      }
      chart.append(svg("line", {class: "cursor", y1: 0, y2: plotHeight, "vector-effect": "non-scaling-stroke"}));
      plot.append(name, chart);
      container.append(plot);
    });
  }
  function updatePlots() {
    const cursor = plotX(replay.frame);
    [...$("plots").children].forEach((plot, i) => {
      plot.classList.toggle("dim", replay.selected !== null && replay.selected !== i);
      for (const line of plot.querySelectorAll("[data-source]")) {
        line.style.display = replay.visible[line.dataset.source] ? "" : "none";
      }
      const marker = plot.querySelector(".cursor");
      marker.setAttribute("x1", cursor);
      marker.setAttribute("x2", cursor);
    });
  }
  function refresh(view) {
    const {ep, frame, visible, selected} = parts[view];
    for (const row of $(view + "-table").querySelectorAll("tr[data-index]")) {
      const i = Number(row.dataset.index);
      row.classList.toggle("selected", i === selected);
      row.querySelector("button").setAttribute("aria-pressed", String(i === selected));
      for (const cell of row.querySelectorAll("td")) {
        const value = ep[cell.dataset.source]?.[frame]?.[i];
        cell.textContent = readout(value);
        cell.title = Number.isFinite(value) ? (value >= data.cap ? "特征为 100 px，表示几何距离至少 100 px" : value + " px") : "本帧无法判读这只鞋的距离";
      }
    }
    for (const btn of $(view + "-layers").children) {
      const key = btn.dataset.source;
      btn.disabled = key === "ref" && !ep.ref;
      btn.setAttribute("aria-pressed", String(!btn.disabled && visible[key]));
    }
    paintOverlay(view);
    if (view === "static") drawLeaders();
    else updatePlots();
  }
  const sheets = new Map();
  function loadSheet(path) {
    if (sheets.has(path)) {
      const existing = sheets.get(path);
      sheets.delete(path);
      sheets.set(path, existing);
      return existing;
    }
    const image = new Image();
    const pending = new Promise((resolve, reject) => {
      image.onload = () => resolve(image);
      image.onerror = () => { sheets.delete(path); reject(new Error(path)); };
      image.src = path;
    });
    sheets.set(path, pending);
    if (sheets.size > 4) sheets.delete(sheets.keys().next().value);
    return pending;
  }
  const canvas = $("replay-image");
  const context = canvas.getContext("2d");
  let requestId = 0, playing = false, clockTimer = 0, requestedEpisode = exampleEpisode, requestedFrame = exampleFrame;
  let nextFrameTime = 0, playbackId = 0;
  function setPlaying(flag) {
    playing = flag;
    playbackId++;
    nextFrameTime = performance.now();
    clearTimeout(clockTimer);
    $("play").classList.toggle("playing", flag);
    $("play-label").textContent = flag ? "暂停" : "播放";
  }
  function showErrors(ep, frame) {
    const errors = ep.d[frame].map((pred, i) => {
      const label = ep.ref?.[frame]?.[i];
      return Number.isFinite(label) ? Math.abs(pred - label) : null;
    });
    const format = value => Number.isFinite(value) ? value.toFixed(2) : "—";
    const gt = ep.testScore ? "reader GT" : "验证标注";
    $("frame-error-label").textContent = (frame === 0 ? "首帧 E 初始化" : "开环 D 预测") + "相对" + gt + "的绝对误差（px）";
    $("left-error").textContent = format(errors[0]);
    $("right-error").textContent = format(errors[1]);
    $("mean-error").textContent = format(errors.every(Number.isFinite) ? (errors[0] + errors[1]) / 2 : null);
  }
  function describeEpisode(ep) {
    $("replay-table").querySelector("thead th:last-child").textContent = ep.testScore ? "Reader GT" : "参考标注";
    $("reader-links").hidden = !ep.testScore;
    if (ep.testScore) {
      const s = ep.testScore;
      $("score-video").href = s.video;
      $("score-csv").href = s.csv;
      $("label-csv").href = "../test_reader/" + ep.label + "/labels.csv";
      $("reader-evidence").href = "../test_reader/" + ep.label + "/evidence.jpg";
      const mean = Number.isFinite(s.mae) ? s.mae.toFixed(2) + " px" : "—";
      $("replay-note").textContent = "独立 reader 根据测试 RGB 标注。每只鞋的误差取开环预测与同帧标注之差的绝对值，按 100 px 封顶后的距离计算。整条轨迹的两鞋平均误差为 " + mean + "，计入首帧之后两项都可读的 " + s.scoredFrames + " / " + s.totalForecastFrames + " 帧。";
    } else {
      $("replay-note").textContent = "验证集使用原实验保存的标注。竖线标出当前帧。";
    }
  }
  async function showFrame(ep, frame) {
    const token = ++requestId;
    requestedEpisode = ep;
    requestedFrame = Math.max(0, Math.min(ep.count - 1, frame));
    frame = requestedFrame;
    const perSheet = ep.sheetCols * ep.sheetRows, sheet = Math.floor(frame / perSheet);
    const cell = frame % perSheet;
    try {
      const image = await loadSheet(ep.sheets[sheet]);
      if (token !== requestId) return false;
      context.drawImage(image, cell % ep.sheetCols * width, Math.floor(cell / ep.sheetCols) * height, width, height, 0, 0, width, height);
      const changing = replay.ep !== ep || !$("plots").children.length;
      replay.ep = ep;
      replay.frame = frame;
      if (changing) {
        buildPlots();
        describeEpisode(ep);
      }
      $("scrubber").max = ep.count - 1;
      $("scrubber").value = frame;
      $("scrubber").setAttribute("aria-valuetext", "帧 " + frame + "，末帧 " + (ep.count - 1));
      $("current-frame").textContent = episodeName(ep) + " · 帧 " + frame + " / " + (ep.count - 1);
      $("current-time").textContent = (frame * data.dt).toFixed(2) + " s";
      $("previous").disabled = $("first").disabled = frame === 0;
      $("next").disabled = frame === ep.count - 1;
      $("raw-video").href = ep.video;
      if (ep.testScore) {
        $("reverse-frame").href = "../reverse_rollout/index.html?episode=" + ep.label + "&step=" + (ep.count - 1 - frame);
      }
      showErrors(ep, frame);
      refresh("replay");
      $("error").hidden = true;
      if (playing && cell >= perSheet - 5 && ep.sheets[sheet + 1]) loadSheet(ep.sheets[sheet + 1]).catch(() => {});
      return true;
    } catch (error) {
      if (token === requestId) {
        setPlaying(false);
        $("error").hidden = false;
        $("error").textContent = "相机帧加载失败，请检查 " + error.message + "。";
      }
      return false;
    }
  }
  function navigate(ep, frame) {
    setPlaying(false);
    $("episode").value = ep.id;
    return showFrame(ep, frame);
  }
  function schedulePlayback() {
    if (!playing) return;
    if (replay.frame >= replay.ep.count - 1) {
      setPlaying(false);
      return;
    }
    const sequence = playbackId;
    nextFrameTime = Math.max(performance.now(), nextFrameTime + data.dt * 1000);
    clearTimeout(clockTimer);
    clockTimer = setTimeout(async () => {
      if (await showFrame(requestedEpisode, requestedFrame + 1) && sequence === playbackId) schedulePlayback();
    }, nextFrameTime - performance.now());
  }
  for (const view of Object.keys(parts)) createTable(view);
  $("static-img").src = data.example.src;
  $("example-state").textContent = "[" + exampleEpisode.e[exampleFrame].map(readout).join(", ") + "]";
  $("example-label").textContent = episodeName(exampleEpisode) + " · 帧 " + exampleFrame;
  refresh("static");
  new ResizeObserver(drawLeaders).observe($("measurement-layout"));
  if (document.fonts) document.fonts.ready.then(drawLeaders);
  for (const [split, label] of [["test", "外部测试集"], ["validation", "验证集"]]) {
    const group = document.createElement("optgroup");
    group.label = label;
    data.episodes.filter(ep => ep.split === split).forEach(ep => group.append(new Option(episodeName(ep), ep.id)));
    $("episode").append(group);
  }
  $("episode").addEventListener("change", () => navigate(data.episodes.find(ep => ep.id === $("episode").value), 0));
  $("jump-example").addEventListener("click", () => navigate(exampleEpisode, exampleFrame));
  $("scrubber").addEventListener("input", () => navigate(requestedEpisode, Number($("scrubber").value)));
  $("first").addEventListener("click", () => navigate(requestedEpisode, 0));
  $("previous").addEventListener("click", () => navigate(requestedEpisode, requestedFrame - 1));
  $("next").addEventListener("click", () => navigate(requestedEpisode, requestedFrame + 1));
  $("play").addEventListener("click", async () => {
    if (playing) { setPlaying(false); return; }
    setPlaying(true);
    if (requestedFrame >= requestedEpisode.count - 1 && !await showFrame(requestedEpisode, 0)) return;
    schedulePlayback();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) setPlaying(false); });
  const query = new URLSearchParams(location.search);
  const linkEpisode = data.episodes.find(ep => ep.id === query.get("episode"));
  const start = linkEpisode || (location.hash === "#replay" && data.episodes.find(ep => ep.split === "test"));
  const frameParam = Number(query.get("frame"));
  const startFrame = linkEpisode && Number.isSafeInteger(frameParam) ? frameParam : 0;
  navigate(start || exampleEpisode, start ? startFrame : exampleFrame);
})();
