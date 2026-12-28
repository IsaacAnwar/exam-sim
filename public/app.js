import { doodle } from '/doodles.js';
import { turnPage } from '/flip.js';
import { escape, inline, markdown } from '/markdown.js';

const page = document.getElementById('page');
const tabs = document.getElementById('tabs');
const toastBox = document.getElementById('toast');
const roles = { exam: 'Past exam', material: 'Slides', info: 'Syllabus', skip: 'Leave out' };
const kinds = { mcq: 'Multiple choice', fill: 'Short answer', open: 'Open' };
let visit = 0;
let place = null;
let sitting = null;

async function api(path, method = 'GET', body) {
  const response = await fetch(`/api/${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function toast(message) {
  toastBox.textContent = message;
  toastBox.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => toastBox.classList.remove('show'), 8000);
}

const guard = (work) => async (event) => {
  try {
    await work(event);
  } catch (error) {
    toast(error.message);
  }
};
const on = (selector, type, work) => page.querySelectorAll(selector).forEach((node) => node.addEventListener(type, guard(work)));
const trim = (value) => String(Math.round(value * 100) / 100);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const outOfTen = (paper) => trim(Math.round((paper.score / paper.points) * 100) / 10);
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const go = (hash) => { location.hash = hash; };

async function follow(job, onStep) {
  let current = job;
  while (current.state === 'running') {
    onStep?.(current.step);
    await new Promise((resolve) => { setTimeout(resolve, 900); });
    current = await api(`jobs/${job.id}`);
  }
  if (current.state === 'failed') throw new Error(current.error);
  return current.result;
}

async function home() {
  const [courses, moodle] = await Promise.all([api('courses'), api('moodle')]);
  const state = (course) => {
    if (course.papers.some((item) => item.status === 'open')) return '<span class="go">Exam ready</span>';
    const marked = course.papers.filter((item) => item.status === 'marked' && item.kind === 'mock');
    return marked.length ? `<span class="grade">${Math.max(...marked.map((item) => Number(outOfTen(item))))}</span>` : '';
  };
  return {
    title: 'My exams',
    ruled: true,
    html: `<h1 class="title">My exams</h1>
      <ul class="list courses">${courses.map((course) => `<li><a href="#/course/${course.id}">${doodle(course.name)}<b>${escape(course.name)}</b>${state(course)}</a></li>`).join('')}</ul>
      ${courses.length ? '' : '<p>No courses yet. Log in to Moodle to download one.</p>'}
      <details class="fold moodle" ${courses.length ? '' : 'open'}><summary>Get files from Moodle</summary><div id="moodle"></div></details>`,
    ready: () => drawMoodle(moodle),
  };
}

async function drawMoodle(state) {
  const box = document.getElementById('moodle');
  const mine = visit;
  if (!state.connected) {
    box.innerHTML = `<p>Your password goes straight to Moodle and is not saved.</p>
      <form><label class="field">Moodle address<input type="text" name="site" value="${escape(state.site || '')}" placeholder="https://moodle.yourschool.edu" required></label>
      <label class="field">Username<input type="text" name="username" autocomplete="username" required></label>
      <label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>
      <button class="button">Log in</button></form>`;
    on('#moodle form', 'submit', async (event) => {
      event.preventDefault();
      const button = event.target.querySelector('button');
      button.disabled = true;
      try {
        await api('moodle/login', 'POST', Object.fromEntries(new FormData(event.target)));
        await drawMoodle(await api('moodle'));
      } finally {
        button.disabled = false;
      }
    });
    return;
  }
  box.innerHTML = `<p>Connected as ${escape(state.name)}. <button class="link" id="logout">Log out</button></p><p id="sync"></p><ul></ul>`;
  on('#logout', 'click', async () => {
    await api('moodle/logout', 'POST', {});
    await drawMoodle(await api('moodle'));
  });
  const courses = await api('moodle/courses').catch((error) => { toast(error.message); return []; });
  if (mine !== visit) return;
  box.querySelector('ul').innerHTML = courses.map((course) => `<li><span>${escape(course.name)}</span><button class="button" data-id="${escape(course.id)}">Download</button></li>`).join('');
  on('#moodle [data-id]', 'click', async (event) => {
    event.target.disabled = true;
    const result = await follow(await api('moodle/sync', 'POST', { courseId: Number(event.target.dataset.id) }), (step) => { document.getElementById('sync')?.replaceChildren(step); });
    if (result.failed.length) toast(`Could not download: ${result.failed.join(', ')}`);
    if (mine === visit) show();
  });
}

const paperName = (item) => (item.kind === 'drill' ? 'Practice' : item.size === 'full' ? 'Full exam' : 'Short exam');

function courseTabs(id, current) {
  return [['', 'Exams'], ['spots', 'Weak spots'], ['setup', 'Setup']]
    .map(([key, label]) => `<a href="#/course/${id}${key ? `/${key}` : ''}" ${key === current ? 'aria-current="page"' : ''}>${label}</a>`).join('');
}

async function watchCourse(id, job) {
  const mine = visit;
  const box = document.getElementById('job');
  page.querySelectorAll('.actions .button').forEach((button) => { button.disabled = true; });
  try {
    const result = await follow(job, (step) => {
      if (mine === visit) box.innerHTML = `<div class="working" aria-live="polite"><b>Making your questions. This takes a few minutes.</b><span>${escape(step)}</span></div>`;
    });
    if (mine !== visit) return;
    if (result.paperId) go(`#/paper/${result.paperId}`);
    else show();
  } catch (error) {
    if (mine !== visit) return;
    toast(error.message);
    show();
  }
}

async function examsPage(id) {
  const [data, active] = await Promise.all([api(`courses/${id}`), api(`courses/${id}/jobs`)]);
  const exams = data.files.some((file) => file.role === 'exam' && file.readable);
  const state = (item) => (item.status === 'marked' ? `<span class="grade">${outOfTen(item)} / 10</span>` : `<span class="go">${item.answered ? 'Continue' : 'Start'}</span>`);
  const waiting = data.papers.some((item) => item.status === 'open');
  return {
    title: data.name,
    ruled: true,
    tabs: courseTabs(id, ''),
    html: `<a class="back" href="#/">All courses</a><h1 class="title">${escape(data.name)}</h1>
      ${data.papers.length ? '' : `<p class="lead">Claude writes you a new exam from ${exams ? 'your slides and past exams' : 'your slides. There are no past exams here, so the style is a guess'}.</p>`}
      <div class="actions"><button class="button ${waiting ? '' : 'main'}" data-size="short">New short exam</button><button class="button" data-size="full">New full exam</button></div>
      <div id="job"></div>
      <ul class="list">${data.papers.map((item) => `<li><a href="#/paper/${item.id}"><span><b>${paperName(item)}</b></span>${state(item)}</a></li>`.replace('</b></span>', `</b>${plural(item.count, 'question')}, ${day(item.createdAt)}</span>`)).join('')}</ul>`,
    ready: () => {
      on('[data-size]', 'click', async (event) => watchCourse(id, await api(`courses/${id}/mock`, 'POST', { size: event.target.dataset.size })));
      if (active.length) watchCourse(id, active.at(-1));
    },
  };
}

const slips = (note) => note.history.filter((entry) => entry.outcome !== 'right').length;

function spot(note) {
  const tally = (outcome) => note.history.filter((entry) => entry.outcome === outcome).length;
  const missed = tally('wrong') + tally('blank');
  const summary = note.state === 'better' ? 'Right last time' : note.state === 'fixed' ? 'Fixed'
    : [missed ? `Missed ${missed}` : '', tally('unsure') ? `Unsure ${tally('unsure')}` : ''].filter(Boolean).join(', ');
  const button = note.state !== 'fixed' ? 'I know this now' : note.crossedOffAt ? 'Put it back' : '';
  return `<li class="${note.state}"><details><summary><b>${escape(note.title)}</b><span>${summary}</span></summary><div class="inside"><p class="mixup">${escape(note.mixup)}</p><p>${escape(note.right_idea)}</p>${button ? `<button class="link" data-note="${note.id}" data-done="${note.state !== 'fixed'}">${button}</button>` : ''}</div></details></li>`;
}

async function spotsPage(id) {
  const data = await api(`courses/${id}`);
  const open = data.notes.filter((note) => note.state !== 'fixed').reverse().sort((a, b) => slips(b) - slips(a));
  const fixed = data.notes.filter((note) => note.state === 'fixed').reverse();
  return {
    title: `Weak spots, ${data.name}`,
    ruled: true,
    tabs: courseTabs(id, 'spots'),
    html: `<a class="back" href="#/">All courses</a><h1 class="title">Weak spots</h1>
      <p class="lead">${open.length ? 'Things you got wrong or weren\'t sure about.' : data.notes.length ? 'Nothing left to fix.' : 'Nothing here yet. Hand in an exam and this page fills in with what you got wrong or weren\'t sure about.'}</p>
      ${data.canDrill ? '<div class="actions"><button class="button main" id="practise">Practise these</button></div>' : ''}
      <ul class="spots" ${data.canDrill ? 'style="margin-top:0"' : ''}>${open.map(spot).join('')}</ul>
      ${fixed.length ? `<h2 class="sub">Fixed</h2><ul class="spots" style="margin-top:0">${fixed.map(spot).join('')}</ul>` : ''}`,
    ready: () => {
      on('#practise', 'click', async () => {
        await api(`courses/${id}/drill`, 'POST', {});
        go(`#/course/${id}`);
      });
      on('[data-note]', 'click', async (event) => {
        await api(`courses/${id}/note`, 'POST', { noteId: event.target.dataset.note, done: event.target.dataset.done === 'true' });
        show();
      });
    },
  };
}

const sectionTable = (recipe, cell) => `<table class="parts"><tr><th>Part</th><th>Questions</th><th>Points each</th></tr>${recipe.sections.map((section, index) => `<tr><td>${escape(section.name)}<br>${kinds[section.type]}</td><td>${cell(section, index, 'count')}</td><td>${cell(section, index, 'points_each')}</td></tr>`).join('')}</table>`;

function styleView(recipe) {
  const points = recipe.sections.reduce((sum, section) => sum + section.count * section.points_each, 0);
  return `<h2>What the exam looks like</h2><p>${recipe.duration_minutes} minutes, ${trim(points)} points. ${escape(recipe.evidence_note)}</p>
    ${sectionTable(recipe, (section, index, key) => trim(section[key]))}
    <h2>How the professor asks</h2><ul class="bullets">${recipe.style.slice(0, 5).map((item) => `<li>${inline(item)}</li>`).join('')}</ul>
    <div class="actions"><button class="button" id="edit">Edit</button><button class="button" id="restudy">Work it out again</button></div><div id="job"></div>`;
}

function styleForm(recipe) {
  const area = (name, label) => `<h2>${label}</h2><textarea class="lines" name="${name}" aria-label="${label}, one per line">${escape(recipe[name].join('\n'))}</textarea>`;
  return `<form><h2>What the exam looks like</h2>
    <label class="field">Title<input type="text" name="exam_title" value="${escape(recipe.exam_title)}"></label>
    <div class="pair"><label class="field">Minutes<input type="number" name="duration_minutes" min="5" max="600" value="${recipe.duration_minutes}"></label><label class="field">Language<input type="text" name="language" value="${escape(recipe.language)}"></label></div><br>
    ${sectionTable(recipe, (section, index, key) => `<input type="number" name="${key}${index}" aria-label="${key === 'count' ? 'Questions' : 'Points each'}" min="${key === 'count' ? 1 : 0.1}" ${key === 'count' ? 'max="60"' : 'step="any"'} value="${section[key]}">`)}
    ${area('style', 'How the professor asks')}${area('marking', 'How it is marked')}${area('topics', 'Topics')}
    <div class="actions"><button class="button main">Save</button><button type="button" class="button" id="cancel">Cancel</button></div></form>`;
}

async function setupPage(id) {
  const data = await api(`courses/${id}`);
  const { recipe } = data;
  const lost = data.files.filter((file) => !file.readable && file.role !== 'skip').length;
  return {
    title: `Setup, ${data.name}`,
    tabs: courseTabs(id, 'setup'),
    html: `<a class="back" href="#/">All courses</a><h1 class="title">Setup</h1><div class="setup">
      <div id="style">${recipe ? styleView(recipe) : '<p>Claude works out the exam style when you make your first exam.</p>'}</div>
      <h2>Files</h2><p>${lost ? `${plural(lost, 'file')} can't be opened because iCloud removed the local copy. Download the course from Moodle on the first page to get them back.` : 'Choose what each file is used for.'}</p><br>
      <ul class="files">${data.files.map((file) => `<li><span>${escape(file.name)}${!file.readable ? "<em>Can't be opened</em>" : file.thin ? '<em>Mostly pictures, little text</em>' : ''}</span><select data-key="${file.key}" aria-label="Use ${escape(file.name)} as">${Object.entries(roles).map(([value, label]) => `<option value="${value}" ${file.role === value ? 'selected' : ''}>${label}</option>`).join('')}</select></li>`).join('')}</ul><div class="page-end"></div></div>`,
    ready: () => {
      on('[data-key]', 'change', async (event) => { await api(`courses/${id}/role`, 'POST', { key: event.target.dataset.key, role: event.target.value }); });
      on('#restudy', 'click', async () => watchCourse(id, await api(`courses/${id}/recipe`, 'POST', {})));
      on('#edit', 'click', () => {
        document.getElementById('style').innerHTML = styleForm(recipe);
        on('#cancel', 'click', () => show());
        on('#style form', 'submit', async (event) => {
          event.preventDefault();
          const form = new FormData(event.target);
          const lines = (name) => String(form.get(name)).split('\n').map((line) => line.trim()).filter(Boolean);
          await api(`courses/${id}/recipe`, 'PUT', {
            ...recipe, exam_title: form.get('exam_title'), language: form.get('language'), duration_minutes: Number(form.get('duration_minutes')),
            sections: recipe.sections.map((section, index) => ({ ...section, count: Number(form.get(`count${index}`)), points_each: Number(form.get(`points_each${index}`)) })),
            style: lines('style'), marking: lines('marking'), topics: lines('topics'),
          });
          show();
        });
      });
    },
  };
}

function openSitting(data) {
  const state = {
    id: data.id, data, answers: { ...data.answers }, unsure: { ...data.unsure }, began: data.beganAt ? Date.parse(data.beganAt) : 0,
    checking: new Set(), timer: 0, pending: Promise.resolve(),
  };
  state.save = () => {
    clearTimeout(state.timer);
    state.timer = 0;
    state.pending = state.pending.catch(() => {}).then(async () => {
      const result = await api(`papers/${state.id}/answers`, 'PUT', { answers: state.answers, unsure: state.unsure });
      state.began ||= Date.parse(result.beganAt);
    });
    return state.pending;
  };
  state.later = () => {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => state.save().catch((error) => toast(`Not saved: ${error.message}`)), 400);
  };
  return state;
}

function closeSitting() {
  if (sitting?.timer) sitting.save().catch((error) => toast(`Not saved: ${error.message}`));
  sitting = null;
}

const isAnswered = (question) => String(sitting.answers[question.id] ?? '').trim() !== '';
const markOf = (question) => sitting.data.marks?.[question.id] || sitting.data.checked?.[question.id];

function numberClass(question) {
  const mark = markOf(question);
  const doubt = sitting.unsure[question.id] ? ' unsure' : '';
  if (mark) return (mark.got >= question.points ? 'right' : mark.got > 0 ? 'part' : 'wrong') + doubt;
  return (isAnswered(question) ? 'answered' : '') + doubt;
}

function numbers(current) {
  return `<nav class="numbers" aria-label="Questions">${sitting.data.questions.map((question, index) => `<a href="#/paper/${sitting.id}/${index + 1}" class="${numberClass(question)}" ${index === current ? 'aria-current="page"' : ''} aria-label="Question ${index + 1}">${index + 1}</a>`).join('')}</nav>`;
}

const ring = '<svg class="ring" viewBox="0 0 42 40" aria-hidden="true"><path d="M30 6 C20 1 5 6 4 20 C3 33 16 38 26 35 C37 32 41 20 36 11 C33 6 26 3 17 5"/></svg>';

function answerBox(question) {
  const answer = sitting.answers[question.id];
  if (question.type === 'mcq') return `<fieldset class="options" aria-label="Options">${question.options.map((option, index) => `<label class="option"><input type="radio" name="answer" value="${index}" ${answer === index ? 'checked' : ''}><span class="letter">${String.fromCharCode(97 + index)}${ring}</span><span class="words">${inline(option)}</span></label>`).join('')}</fieldset>`;
  if (question.type === 'fill') return `<input class="blank" type="text" name="answer" aria-label="Your answer" autocomplete="off" autocapitalize="off" spellcheck="false" value="${escape(answer ?? '')}">`;
  return `<textarea class="lined" name="answer" aria-label="Your answer" spellcheck="false">${escape(answer ?? '')}</textarea>`;
}

function checkedBox(question, mark) {
  const answer = sitting.answers[question.id];
  const full = mark.got >= question.points;
  const own = question.type === 'mcq'
    ? `<div class="options">${question.options.map((option, index) => `<div class="option ${index === question.correct_index ? 'right' : index === answer ? 'wrong' : ''}"><span class="letter">${String.fromCharCode(97 + index)}${ring}</span><span class="words">${inline(option)}</span></div>`).join('')}</div>`
    : mark.blank ? '' : `<div class="yours">${escape(answer)}</div>`;
  const word = mark.blank ? 'Left blank' : full ? 'Right' : mark.got > 0 ? 'Partly right' : 'Not quite';
  const rubric = question.type === 'open' && mark.items.length
    ? `<ul class="rubric">${question.rubric.map((line, index) => `<li><b>${trim(mark.items[index].marks)} / ${trim(line.marks)}</b><div>${inline(line.criterion)}<span class="why">${escape(mark.items[index].reason)}</span></div></li>`).join('')}</ul>` : '';
  const model = question.type === 'fill' ? `<h2>Answer</h2><p>${escape(question.accepted.join(' / '))}</p>` : question.type === 'open' ? `<h2>Model answer</h2><div class="md">${markdown(question.model_answer)}</div>` : '';
  const source = question.source ? `<p class="source"><b>${escape(question.source.file)}, page ${question.source.page}:</b> "${escape(question.source.quote)}"</p>` : '';
  return `${own}<section class="verdict" aria-live="polite"><p class="mark ${full ? 'full' : ''}">${word}, ${trim(mark.got)} / ${trim(question.points)}</p>${mark.comment ? `<p>${escape(mark.comment)}</p>` : ''}${rubric}${model}<h2>Why</h2><div class="md">${markdown(question.explanation)}</div>${source}</section>`;
}

function tick() {
  const box = page.querySelector('.clock');
  if (!sitting || !box) return;
  const total = sitting.data.minutes * 60;
  const left = sitting.began ? total - Math.floor((Date.now() - sitting.began) / 1000) : total;
  const size = Math.abs(left);
  box.textContent = left < 0 ? `${Math.floor(size / 60)} min over` : `${Math.floor(size / 60)}:${String(size % 60).padStart(2, '0')} left`;
  box.classList.toggle('late', left < 0);
}

function questionPage(index) {
  const { data, id } = sitting;
  const question = data.questions[index];
  const mark = markOf(question);
  const marked = data.status === 'marked';
  const passage = data.passages.find((item) => item.id === question.passage_id);
  const last = index === data.questions.length - 1;
  const checking = sitting.checking.has(question.id);
  const middle = mark || marked ? '' : `<button class="button" id="check" ${checking ? 'disabled' : ''}></button>`;
  const next = !last ? `<a class="button main" href="#/paper/${id}/${index + 2}">Next</a>`
    : marked ? `<a class="button main" href="#/paper/${id}">Results</a>` : '<button class="button main" id="hand-in">Hand in</button>';
  return {
    title: `Question ${index + 1}, ${data.title}`,
    html: `<div class="exam-top"><a href="${marked ? `#/paper/${id}` : `#/course/${data.courseId}`}">${marked ? 'Results' : 'Save and leave'}</a>${!marked && data.minutes ? '<span class="clock"></span>' : ''}</div>
      <div class="question-head"><h1>Question ${index + 1}</h1>${mark ? '' : `<label class="doubt"><input type="checkbox" id="unsure" ${sitting.unsure[question.id] ? 'checked' : ''}><span>I'm not sure</span></label>`}</div>
      ${passage ? `<div class="passage md">${markdown(passage.text)}</div>` : ''}
      <div class="md">${markdown(question.prompt)}</div>
      <div class="${mark ? 'closed' : ''}">${mark ? checkedBox(question, mark) : answerBox(question)}</div>
      <div class="controls">${numbers(index)}<div class="moves">${index ? `<a class="button" href="#/paper/${id}/${index}">Back</a>` : '<span></span>'}<div>${middle}${next}</div></div></div>`,
    ready: () => questionReady(question, index),
  };
}

function questionReady(question, index) {
  tick();
  const button = document.getElementById('check');
  const label = () => {
    if (button) button.textContent = sitting.checking.has(question.id) ? 'Checking...' : isAnswered(question) ? 'Check my answer' : 'Show the answer';
  };
  const refresh = () => {
    label();
    page.querySelectorAll('.numbers a')[index].className = numberClass(question);
  };
  label();
  if (sitting.checking.has(question.id)) page.querySelectorAll('[name=answer]').forEach((field) => { field.disabled = true; });
  on('[name=answer]', 'input', (event) => {
    sitting.answers[question.id] = question.type === 'mcq' ? Number(event.target.value) : event.target.value;
    refresh();
    sitting.later();
  });
  on('#unsure', 'change', (event) => {
    sitting.unsure[question.id] = event.target.checked;
    refresh();
    sitting.later();
  });
  on('#check', 'click', () => check(question));
  on('#hand-in', 'click', () => go(`#/paper/${sitting.id}/finish`));
}

async function check(question) {
  const mine = sitting;
  const redraw = () => { if (sitting === mine && location.hash === `#/paper/${mine.id}/${mine.data.questions.findIndex((item) => item.id === question.id) + 1}`) show(); };
  mine.checking.add(question.id);
  page.querySelectorAll('[name=answer], #check').forEach((field) => { field.disabled = true; });
  document.getElementById('check').textContent = 'Checking...';
  try {
    await mine.save();
    await follow(await api(`papers/${mine.id}/check`, 'POST', { questionId: question.id }));
    mine.data = await api(`papers/${mine.id}`);
  } finally {
    mine.checking.delete(question.id);
    redraw();
  }
}

function finishPage() {
  const { data, id } = sitting;
  const blank = data.questions.filter((question) => !isAnswered(question) && !markOf(question)).length;
  return {
    title: `Hand in, ${data.title}`,
    ruled: true,
    html: `<h1 class="title">Hand it in?</h1><p class="lead">${blank ? `You left ${plural(blank, 'question')} blank.` : 'You answered every question.'} You can't change your answers after this.</p>
      <div class="actions"><button class="button main" id="yes">Hand in</button><a class="button" href="#/paper/${id}/${data.questions.length}">Go back</a></div><div id="job"></div>${numbers(-1)}`,
    ready: () => on('#yes', 'click', async (event) => {
      const mine = sitting;
      const seen = visit;
      event.target.disabled = true;
      try {
        await mine.save();
        await follow(await api(`papers/${id}/mark`, 'POST', {}), (step) => {
          if (seen === visit) document.getElementById('job').innerHTML = `<div class="working" aria-live="polite"><b>Marking your exam.</b><span>${escape(step)}</span></div>`;
        });
        mine.data = await api(`papers/${id}`);
        if (seen === visit) go(`#/paper/${id}`);
      } catch (error) {
        event.target.disabled = false;
        if (seen === visit) document.getElementById('job').innerHTML = '';
        throw error;
      }
    }),
  };
}

function resultPage() {
  const { data, id } = sitting;
  const missed = data.questions.findIndex((question) => markOf(question).got < question.points);
  const slipped = missed >= 0 || data.questions.some((question) => data.unsure?.[question.id]);
  const right = data.questions.filter((question) => markOf(question).got >= question.points).length;
  return {
    title: `Results, ${data.title}`,
    ruled: true,
    html: `<a class="back" href="#/course/${data.courseId}">Back to course</a><h1 class="title">${escape(data.title)}</h1><br>
      <svg class="circle" viewBox="0 0 190 130" role="img" aria-label="Mark: ${outOfTen(data)} out of 10"><path d="M150 24 C100 2 22 14 14 62 C8 108 72 124 116 118 C168 110 188 76 172 46 C160 22 120 12 84 18"/><text x="96" y="84">${outOfTen(data)}</text></svg>
      <p class="lead">${right} of ${data.questions.length} fully right, ${trim(data.score)} of ${trim(data.points)} points.</p>
      <div class="actions">${missed >= 0 ? `<a class="button main" href="#/paper/${id}/${missed + 1}">See my mistakes</a>` : `<a class="button main" href="#/paper/${id}/1">Look through it</a>`}${slipped ? '<button class="button" id="practise">Practise what I got wrong</button>' : ''}</div>
      ${numbers(-1)}${data.noted ? '' : '<p>Your weak spots were not updated for this exam. <button class="link" id="retry">Try again</button></p>'}`,
    ready: () => {
      on('#practise', 'click', async () => {
        await api(`courses/${data.courseId}/drill`, 'POST', {});
        go(`#/course/${data.courseId}`);
      });
      on('#retry', 'click', async (event) => {
        event.target.disabled = true;
        await follow(await api(`papers/${id}/mark`, 'POST', {}));
        sitting = null;
        show();
      });
    },
  };
}

async function paperPage(id, part) {
  if (sitting?.id !== id) {
    closeSitting();
    sitting = openSitting(await api(`papers/${id}`));
  }
  const { data } = sitting;
  if (data.status === 'marked') return Number(part) ? questionPage(Math.min(Number(part), data.questions.length) - 1) : resultPage();
  if (part === 'finish') return finishPage();
  if (Number(part)) return questionPage(Math.min(Number(part), data.questions.length) - 1);
  const first = data.questions.findIndex((question) => !isAnswered(question) && !markOf(question));
  history.replaceState(null, '', `#/paper/${id}/${Math.max(0, first) + 1}`);
  return questionPage(Math.max(0, first));
}

function whereAmI() {
  const [, kind, id, part] = location.hash.split('/');
  if (kind === 'course') return [1, ['spots', 'setup'].indexOf(part) + 1];
  if (kind === 'paper') return [2, part === 'finish' ? 900 : Number(part) || (sitting?.id === id && sitting.data.status === 'marked' ? 0 : 1)];
  return [0, 0];
}

async function show() {
  visit += 1;
  const mine = visit;
  const [, kind, id, part] = location.hash.split('/');
  if (kind !== 'paper') closeSitting();
  let view;
  try {
    if (kind === 'course') view = await (part === 'spots' ? spotsPage(id) : part === 'setup' ? setupPage(id) : examsPage(id));
    else if (kind === 'paper') view = await paperPage(id, part);
    else view = await home();
  } catch (error) {
    view = { title: 'Not found', ruled: true, html: `<h1 class="title">That didn't load</h1><p class="lead">${escape(error.message)}</p><div class="actions"><a class="button" href="#/">All courses</a></div>` };
  }
  if (mine !== visit) return;
  const now = whereAmI();
  const finished = place?.[0] === 2 && place[1] === 900 && now[0] === 2 && now[1] === 0;
  const direction = !place ? 0 : finished ? 1 : Math.sign(now[0] - place[0] || now[1] - place[1]);
  const before = scrollY;
  place = now;
  turnPage(page, direction, () => {
    page.className = `page ${view.ruled ? 'ruled' : ''}`;
    page.innerHTML = view.html;
    tabs.innerHTML = view.tabs || '';
    document.title = view.title;
    view.ready?.();
  });
  if (direction) page.focus({ preventScroll: true });
  else scrollTo(0, before);
}

document.addEventListener('keydown', (event) => {
  if (!sitting || event.metaKey || event.ctrlKey || event.altKey || event.target.closest('input, textarea, select')) return;
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  const now = whereAmI()[1];
  const target = now + step;
  if (step && now !== 900 && target >= 1 && target <= sitting.data.questions.length) go(`#/paper/${sitting.id}/${target}`);
});
addEventListener('hashchange', show);
addEventListener('pagehide', () => { if (sitting?.timer) sitting.save().catch(() => {}); });
setInterval(tick, 1000);
show();
