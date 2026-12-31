import { projects } from './catalog.js';
import { createRanking } from './ranking.js?v=backup';

const el = selector => document.querySelector(selector);
const board = el('#leaderboard');
const matchup = el('#matchup');
const preview = el('#preview');
const key = 'marvel-ranker:released-projects:v1';
const storage = {
  getItem: (...args) => localStorage.getItem(...args),
  setItem: (...args) => localStorage.setItem(...args),
};
const ranking = createRanking(projects, storage, key);
const openingPair = ['avengers_infinity_war', 'loki'];
let state = ranking.current(openingPair);
let filter = 'All';
let activeTitle = null;
let pinned = false;

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function poster(project) {
  const frame = make('div', 'poster');
  frame.dataset.kind = project.kind;
  frame.append(make('span', 'poster-fallback', project.title));
  if (project.poster) {
    const image = make('img');
    image.alt = project.title + ' poster';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = project.poster;
    frame.append(image);
  }
  return frame;
}

function hidePreview() {
  if (activeTitle) activeTitle.setAttribute('aria-expanded', 'false');
  preview.hidden = true;
  activeTitle = null;
  pinned = false;
}

function showPreview(button, project) {
  if (activeTitle === button) return;
  hidePreview();
  const score = project.score === null ? 'Unrated' : project.score + '%';
  const body = make('div', 'preview-body');
  const meter = make('div', 'meter', score);
  meter.dataset.fresh = project.score >= 60;
  const elo = make('div', 'elo', Math.round(state.elo.get(project.id)).toLocaleString());
  const comparisons = state.comparisons.get(project.id);
  const index = state.leaderboard.indexOf(project);
  const neighbors = [state.leaderboard[index - 1], state.leaderboard[index + 1]].filter(Boolean);
  const gap = Math.min(...neighbors.map(neighbor => Math.abs(state.elo.get(project.id) - state.elo.get(neighbor.id))));
  body.append(
    make('strong', '', project.title),
    make('p', '', 'Rotten Tomatoes · Tomatometer'),
    meter,
    make('p', '', 'Elo rating'),
    elo,
    make('p', '', 'Total matchups'),
    make('div', 'elo', comparisons.toLocaleString()),
    make('p', '', 'Elo gap to nearest neighbor'),
    make('div', 'elo', gap.toLocaleString(undefined, { maximumFractionDigits: 1 })),
  );
  preview.replaceChildren(poster(project), body);
  preview.hidden = false;
  activeTitle = button;
  button.setAttribute('aria-expanded', 'true');
  const rect = button.getBoundingClientRect();
  const { width, height } = preview.getBoundingClientRect();
  const beside = rect.right + width + 20 <= window.innerWidth;
  preview.style.left = Math.max(8, beside ? rect.right + 9 : Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
  preview.style.top = Math.max(8, Math.min(beside ? rect.top : rect.bottom + 6, window.innerHeight - height - 8)) + 'px';
}

function isInRankPool(project) {
  return el('#active-filter').checked || !state.retired.has(project.id);
}

function matchesFilter(project) {
  const retired = state.retired.has(project.id);
  if (!isInRankPool(project)) return false;
  return filter === 'All' ||
      (filter === 'Retired' && retired) ||
      (filter === 'Extras' && ['Special', 'Short'].includes(project.kind)) ||
      filter === project.kind;
}

function renderBoard() {
  hidePreview();
  const rows = state.leaderboard.filter(isInRankPool).flatMap((project, index) => {
    if (!matchesFilter(project)) {
      return [];
    }
    const retired = state.retired.has(project.id);
    const row = make('li', 'row');
    row.dataset.kind = project.kind;
    const number = make('span', 'rank', String(index + 1).padStart(2, '0'));
    const button = make('button', 'project', project.title);
    button.type = 'button';
    button.setAttribute('aria-controls', 'preview');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' && !pinned) showPreview(button, project);
    });
    button.addEventListener('pointerleave', () => {
      if (!pinned) hidePreview();
    });
    button.addEventListener('focus', () => showPreview(button, project));
    button.addEventListener('blur', hidePreview);
    button.addEventListener('click', () => {
      if (pinned && activeTitle === button) hidePreview();
      else {
        showPreview(button, project);
        pinned = true;
      }
    });
    row.append(number, button);
    if (retired) {
      const restore = make('button', 'restore', 'Restore');
      restore.type = 'button';
      restore.setAttribute('aria-label', 'Restore ' + project.title + ' to matchups');
      restore.addEventListener('click', () => {
        state = ranking.restore(project.id);
        render();
        el('#retired-filter').focus({ preventScroll: true });
        announce(project.title + ' is back in the matchup pool.');
      });
      row.append(restore);
    } else {
      row.append(make('span', 'year', String(project.year)));
    }
    return [row];
  });
  board.replaceChildren(...rows);
  if (filter === 'Retired' && rows.length === 0) {
    const message = el('#active-filter').checked ? 'No retired projects.' : 'Check Active to show retired projects.';
    board.append(make('li', 'empty-list', message));
  }
}

function render() {
  el('#votes').textContent = state.votes;
  el('#equal').hidden = state.pair.length === 0;
  if (!state.pair.length) {
    matchup.replaceChildren(make('p', 'empty-matchup', 'Restore projects from the leaderboard to get back to at least two contenders.'));
    renderBoard();
    renderCharts();
    return;
  }
  const cards = state.pair.map((project, index) => {
    const card = make('article', 'card');
    const cover = poster(project);
    cover.append(make('span', 'side', index === 0 ? 'A' : 'B'));
    const details = make('div', 'card-details');
    const heading = make('h2', '', project.title);
    heading.id = 'contender-' + index;
    const button = make('button', 'choose', project.title);
    button.type = 'button';
    button.setAttribute('aria-label', 'Vote for ' + project.title);
    button.append(make('span', 'arrow', '↗'));
    button.lastChild.setAttribute('aria-hidden', 'true');
    button.addEventListener('click', () => cast(index === 0 ? 1 : 0, index));
    const retire = make('button', 'retire', 'Haven’t seen');
    retire.type = 'button';
    retire.setAttribute('aria-label', 'Haven’t seen ' + project.title);
    retire.addEventListener('click', () => {
      state = ranking.retire(state.pair.map(contender => contender.id), project.id);
      render();
      (matchup.querySelectorAll('.retire')[index] ?? el('#retired-filter')).focus({ preventScroll: true });
      announce(state.retired.has(project.id) ? project.title + ' retired from matchups.' : 'Matchup updated.');
    });
    details.append(make('p', 'meta', project.kind + ' · ' + project.year), heading, button, retire);
    card.append(cover, details);
    return card;
  });
  const versus = make('span', 'versus', 'VS');
  versus.setAttribute('aria-hidden', 'true');
  matchup.replaceChildren(cards[0], versus, cards[1]);
  renderBoard();
  renderCharts();
}

function renderCharts() {
  if (!el('#rating-plot').hidden) drawPlot();
  drawConvergence();
}

function cast(outcome, focusIndex) {
  state = ranking.vote(state.pair.map(project => project.id), outcome);
  render();
  if (focusIndex !== undefined) matchup.querySelectorAll('.choose')[focusIndex]?.focus({ preventScroll: true });
  announce('Vote recorded.');
}

function announce(message) {
  el('#status').textContent = state.persisted ? message : message + ' Browser storage is unavailable.';
}

function drawPlot() {
  const points = projects.filter(project => matchesFilter(project) && Number.isFinite(project.score));
  const canvas = el('#rating-plot canvas');
  const note = el('#plot-note');
  canvas.hidden = points.length === 0;
  if (!points.length) {
    note.textContent = 'No projects with a Rotten Tomatoes score in this filter.';
    return;
  }
  const ratings = points.map(project => state.elo.get(project.id));
  const low = Math.floor((Math.min(...ratings) - 10) / 25) * 25;
  const high = Math.ceil((Math.max(...ratings) + 10) / 25) * 25;
  const step = Math.ceil((high - low) / 100) * 25;
  const ctx = canvas.getContext('2d');
  const left = 55;
  const right = 362;
  const top = 16;
  const bottom = 208;
  const x = rating => left + (rating - low) / (high - low) * (right - left);
  const y = score => bottom - score / 100 * (bottom - top);

  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 380, 260);
  ctx.font = '12px system-ui';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ded6e6';
  ctx.strokeStyle = '#514858';
  ctx.textAlign = 'right';
  for (let score = 0; score <= 100; score += 25) {
    const row = y(score);
    ctx.fillText(score + '%', left - 6, row);
    ctx.beginPath();
    ctx.moveTo(left, row);
    ctx.lineTo(right, row);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  for (let rating = low; rating <= high; rating += step) {
    ctx.fillText(String(rating), x(rating), bottom + 15);
  }
  ctx.fillText('Elo rating', (left + right) / 2, 247);
  ctx.save();
  ctx.translate(10, (top + bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Rotten Tomatoes', 0, 0);
  ctx.restore();
  ctx.fillStyle = '#ff86a8';
  for (const project of points) {
    ctx.beginPath();
    ctx.arc(x(state.elo.get(project.id)), y(project.score), 3.5, 0, 2 * Math.PI);
    ctx.fill();
  }
  note.textContent = points.length + ' scored projects · Unrated projects omitted';
}

function drawConvergence() {
  const note = el('#convergence-note');
  if (!Array.isArray(state.rankMovement)) {
    note.textContent = 'Refresh to load ranking stability tracking.';
    return;
  }
  const history = state.rankMovement;
  const maximum = history.reduce((max, [, value]) => Math.max(max, value), 0);
  const scale = Math.max(1, Math.ceil(maximum));
  const ctx = el('#convergence-plot canvas').getContext('2d');
  const left = 50;
  const right = 360;
  const top = 16;
  const bottom = 208;
  const start = state.stabilityStart;
  const span = Math.max(1, state.votes - start);
  const x = votes => left + (votes - start) / span * (right - left);
  const y = value => bottom - value / scale * (bottom - top);

  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 380, 260);
  ctx.font = '12px system-ui';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ded6e6';
  ctx.strokeStyle = '#514858';
  ctx.textAlign = 'right';
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const level = fraction * scale;
    ctx.fillText(String(level), left - 6, y(level));
    ctx.beginPath();
    ctx.moveTo(left, y(level));
    ctx.lineTo(right, y(level));
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  const tickCount = Math.min(4, span);
  for (let i = 0; i <= tickCount; i++) {
    const votes = start + Math.round(i * span / tickCount);
    ctx.fillText(String(votes), x(votes), bottom + 15);
  }
  ctx.fillText('Votes cast', (left + right) / 2, 247);
  ctx.save();
  ctx.translate(10, (top + bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Average places moved', 0, 0);
  ctx.restore();
  ctx.strokeStyle = '#ff86a8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [votes, value] of history) ctx.lineTo(x(votes), y(value));
  ctx.stroke();
  if (!history.length) {
    const remaining = Math.max(1, state.stabilityWindow - (state.votes - start));
    note.textContent = remaining + ' more ' + (remaining === 1 ? 'vote' : 'votes') + ' for the first stability estimate.';
    return;
  }
  const [latestVotes, estimate] = history.at(-1);
  ctx.fillStyle = '#ff86a8';
  ctx.beginPath();
  ctx.arc(x(latestVotes), y(estimate), 3.5, 0, 2 * Math.PI);
  ctx.fill();
  note.textContent = estimate.toFixed(2) + ' places moved on average over ' + state.stabilityWindow + ' votes';
}

function bindPlot(button, draw) {
  const control = button.parentElement;
  const panel = document.getElementById(button.getAttribute('aria-controls'));
  let pinned = false;

  function show(open) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      hidePreview();
      draw();
    }
  }

  function close() {
    pinned = false;
    show(false);
  }

  control.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') show(true);
  });
  control.addEventListener('pointerleave', () => {
    if (!pinned) show(false);
  });
  button.addEventListener('click', () => {
    pinned = !pinned;
    show(pinned);
  });
  document.addEventListener('pointerdown', event => {
    if (!control.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') close();
  });
}

bindPlot(el('#show-plot'), drawPlot);

function refreshFilters() {
  board.scrollTop = 0;
  renderBoard();
  if (!el('#rating-plot').hidden) drawPlot();
}

el('#active-filter').addEventListener('change', refreshFilters);
for (const [value, label] of [['All', 'All'], ['Film', 'Films'], ['Series', 'Series'], ['Extras', 'Specials & shorts'], ['Retired', 'Retired']]) {
  const button = make('button', '', label);
  button.type = 'button';
  if (value === 'Retired') button.id = 'retired-filter';
  button.setAttribute('aria-pressed', String(value === filter));
  button.addEventListener('click', () => {
    filter = value;
    for (const sibling of el('#filters').children) {
      sibling.setAttribute('aria-pressed', String(sibling === button));
    }
    refreshFilters();
  });
  el('#filters').append(button);
}

el('#project-count').textContent = projects.length + ' MCU projects';
el('#equal').addEventListener('click', () => cast(0.5));
el('#export-ranking').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(ranking.exportBackup(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = make('a');
  link.href = url;
  link.download = 'marvel-ranker-backup.json';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce('Ranking backup downloaded.');
});
const rankingFile = el('#ranking-file');
el('#import-ranking').addEventListener('click', () => rankingFile.click());
rankingFile.addEventListener('change', async () => {
  const file = rankingFile.files[0];
  rankingFile.value = '';
  if (!file) return;
  try {
    const apply = ranking.prepareImport(JSON.parse(await file.text()));
    if (!window.confirm('Import this backup and replace the rankings saved in this browser?')) return;
    state = apply();
    render();
    announce('Ranking imported.');
  } catch {
    announce('Could not import this file. Choose a valid Marvel Ranker backup.');
  }
});
el('#reset-ranking').addEventListener('click', () => {
  if (!window.confirm('Reset your ranking? This clears all votes and retired titles in this browser.')) return;
  state = ranking.reset(openingPair);
  el('#filters').firstElementChild.click();
  render();
  announce('Ranking reset.');
});
board.addEventListener('scroll', hidePreview);
window.addEventListener('resize', hidePreview);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') hidePreview();
});
document.addEventListener('pointerdown', event => {
  if (activeTitle && !activeTitle.contains(event.target)) hidePreview();
});
window.addEventListener('storage', event => {
  if (event.key === key) {
    state = ranking.current();
    render();
  }
});
render();
if (!state.persisted) el('#status').textContent = 'Browser storage is unavailable.';
