"use strict";

const {episodes, dt, pooled} = window.REVERSE_REPLAY;
const get = id => document.getElementById(id);
const video = get("video");
const selector = get("episode");
const scrubber = get("scrubber");
const names = {label: "独立标注", observed: "末帧 E 初始化", chained: "正向 D 终点初始化"};
const query = new URLSearchParams(location.search);
let id;
let episode;
let step = -1;
let pendingStep = null;
let frameCallback = null;

function cell(tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (tag === "th") element.scope = "row";
  return element;
}

function showScores() {
  const all = Object.entries(episodes).map(([id, data]) => [id, data.scores]);
  for (const [label, scores] of [...all, ["全部", pooled]]) {
    const row = document.createElement("tr");
    const title = cell("th", label);
    if (episodes[label]) {
      const link = document.createElement("a");
      link.href = "?episode=" + label;
      link.textContent = label;
      title.replaceChildren(link);
    }
    row.append(title, cell("td", scores.observed.scored_frames));
    for (const mode of ["forward", "observed", "chained"]) {
      row.append(cell("td", scores[mode].mae.toFixed(2)));
    }
    get("scores").append(row);
  }
}

const currentCells = {};
for (const [mode, name] of Object.entries(names)) {
  const row = document.createElement("tr");
  row.className = mode;
  const cells = Array.from({length: 4}, () => cell("td", "—"));
  row.append(cell("th", name), ...cells);
  get("current-values").append(row);
  currentCells[mode] = cells;
}

function boundedStep(candidate) {
  return Math.min(Math.max(Math.round(candidate) || 0, 0), episode.frames - 1);
}

function displayActions() {
  const panel = get("action");
  const values = episode.actions[step];
  if (!values) {
    panel.textContent = "初始化步，尚未送入指令。";
    return;
  }
  const groups = ["左臂", "右臂"].map((name, i) => {
    const line = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = name;
    const code = document.createElement("code");
    code.textContent = values.slice(i * 7, i * 7 + 7).map(x => x.toFixed(4)).join("  ");
    line.append(title, code);
    return line;
  });
  panel.replaceChildren(...groups);
}

function displayStep(candidate) {
  const k = boundedStep(candidate);
  if (k === step) return;
  step = k;
  const last = episode.frames - 1;
  const t = last - k;
  scrubber.value = k;
  get("step-label").textContent = `逆序步 ${k} / ${last} · ${(k * dt).toFixed(2)} s`;
  get("frame-label").textContent = `原帧 ${t} · ${(t * dt).toFixed(2)} s`;
  get("command-label").textContent = k ? `输入原指令 a[${t}]` : "初始化";
  get("first").disabled = get("prev").disabled = k === 0;
  get("last").disabled = get("next").disabled = k === last;
  const labels = episode.values.label[k];
  for (const mode of Object.keys(names)) {
    const pair = episode.values[mode][k];
    const errors = pair.map((v, i) => mode === "label" || labels[i] === null ? null : Math.abs(v - labels[i]));
    [...pair, ...errors].forEach((value, i) => {
      currentCells[mode][i].textContent = value === null ? "—" : value.toFixed(2);
    });
  }
  if (get("action").parentElement.open) displayActions();
}

function seek(candidate) {
  const k = boundedStep(candidate);
  video.pause();
  displayStep(k);
  if (!video.readyState) {
    pendingStep = k;
    return;
  }
  pendingStep = null;
  // Step seeks land inside the target frame even on players that round timestamps.
  video.currentTime = k === 0 ? 0 : (k + .25) * dt;
}

function sourceStep(seconds) {
  return Math.floor(seconds / dt + .00001);
}

function updateFromClock() {
  if (pendingStep === null && !video.seeking) displayStep(sourceStep(video.currentTime));
}

function onVideoFrame(_, metadata) {
  frameCallback = null;
  if (video.paused) return;
  if (!video.seeking) displayStep(sourceStep(metadata.mediaTime));
  frameCallback = video.requestVideoFrameCallback(onVideoFrame);
}

function selectEpisode(label, targetStep) {
  video.pause();
  id = label;
  episode = episodes[id];
  step = -1;
  selector.value = id;
  scrubber.max = episode.frames - 1;
  pendingStep = boundedStep(targetStep);
  displayStep(pendingStep);
  get("video-link").href = episode.video;
  get("labels-link").href = `../test_reader/${id}/labels.csv`;
  get("evidence-link").href = `../test_reader/${id}/evidence.jpg`;
  if (video.getAttribute("src") !== episode.video) {
    video.src = episode.video;
    video.load();
  } else if (video.readyState) {
    seek(pendingStep);
  }
}

video.addEventListener("loadedmetadata", () => {
  if (pendingStep !== null) seek(pendingStep);
});
video.addEventListener("seeked", updateFromClock);
video.addEventListener("ended", updateFromClock);
if (video.requestVideoFrameCallback) {
  video.addEventListener("play", () => {
    if (frameCallback === null) frameCallback = video.requestVideoFrameCallback(onVideoFrame);
  });
  video.addEventListener("pause", () => {
    if (frameCallback !== null) video.cancelVideoFrameCallback(frameCallback);
    frameCallback = null;
    updateFromClock();
  });
} else {
  video.addEventListener("timeupdate", updateFromClock);
}
get("action").parentElement.addEventListener("toggle", () => {
  if (episode && get("action").parentElement.open) displayActions();
});
selector.addEventListener("change", () => {
  selectEpisode(selector.value, 0);
  const url = new URL(location.href);
  url.searchParams.set("episode", id);
  url.searchParams.delete("step");
  history.replaceState(null, "", url);
});
scrubber.addEventListener("input", () => seek(Number(scrubber.value)));
get("prev").addEventListener("click", () => seek(step - 1));
get("next").addEventListener("click", () => seek(step + 1));
get("first").addEventListener("click", () => seek(0));
get("last").addEventListener("click", () => seek(episode.frames - 1));

showScores();
const initialId = Object.hasOwn(episodes, query.get("episode")) ? query.get("episode") : "000";
selectEpisode(initialId, Number(query.get("step")));
