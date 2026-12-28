export function squash(text) {
  return String(text).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

export function findQuote(quote, pages) {
  const needle = squash(quote);
  if (needle.length < 12) return 0;
  const index = pages.findIndex((page) => squash(page).includes(needle));
  return index + 1;
}

export function normaliseAnswer(text) {
  return String(text ?? '').normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.;,]+$/, '');
}

export function matchesAccepted(answer, accepted) {
  const given = normaliseAnswer(answer);
  return given !== '' && accepted.some((option) => normaliseAnswer(option) === given);
}

function shingles(text, size = 6) {
  const words = String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const set = new Set();
  for (let i = 0; i + size <= words.length; i += 1) set.add(words.slice(i, i + size).join(' '));
  return set;
}

export function sharedWording(prompts) {
  const counts = new Map();
  for (const prompt of prompts) for (const item of shingles(prompt)) counts.set(item, (counts.get(item) || 0) + 1);
  return new Set([...counts].filter(([, count]) => count > 2).map(([item]) => item));
}

export function copiedShare(prompt, reference, ignore = new Set()) {
  const own = new Set([...shingles(prompt)].filter((item) => !ignore.has(item)));
  if (own.size < 4) return 0;
  const other = shingles(reference);
  let hits = 0;
  for (const item of own) if (other.has(item)) hits += 1;
  return hits / own.size;
}

export function shuffleOptions(question, random = Math.random) {
  const order = question.options.map((_, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...question,
    options: order.map((index) => question.options[index]),
    correct_index: order.indexOf(question.correct_index),
  };
}

export function fitRubric(rubric, points) {
  const total = rubric.reduce((sum, item) => sum + item.marks, 0);
  if (!rubric.length || total <= 0) return [{ criterion: 'Correct and complete answer', marks: points }];
  if (Math.abs(total - points) < 0.001) return rubric;
  return rubric.map((item) => ({ ...item, marks: Math.round((item.marks * points * 100) / total) / 100 }));
}

export function isWellFormed(question) {
  if (!question.prompt.trim()) return false;
  if (question.type === 'mcq') {
    const unique = new Set(question.options.map(normaliseAnswer));
    return question.options.length >= 2 && unique.size === question.options.length
      && Number.isInteger(question.correct_index)
      && question.correct_index >= 0 && question.correct_index < question.options.length;
  }
  if (question.type === 'fill') return question.accepted.some((item) => item.trim());
  return Boolean(question.model_answer.trim());
}

export function scaleSections(sections, size) {
  if (size !== 'short') return sections;
  return sections.map((section) => ({ ...section, count: Math.max(1, Math.round(section.count / 3)) }));
}

export function sumPoints(questions) {
  return questions.reduce((sum, question) => sum + question.points, 0);
}

export function noteState(note) {
  if (note.crossedOffAt) return 'fixed';
  let streak = 0;
  for (const paperId of [...new Set(note.history.map((entry) => entry.paperId))].reverse()) {
    if (note.history.some((entry) => entry.paperId === paperId && entry.outcome !== 'right')) break;
    streak += 1;
  }
  if (streak >= 2) return 'fixed';
  return streak === 1 ? 'better' : 'open';
}

export function topicResults(paper) {
  const topics = {};
  for (const question of paper.questions) {
    const mark = paper.marks?.[question.id];
    if (!mark) continue;
    const entry = topics[question.topic] ||= { got: 0, max: 0 };
    entry.got += mark.got;
    entry.max += question.points;
  }
  return topics;
}

export function topicStates(papers) {
  const states = {};
  const marked = papers.filter((paper) => paper.status === 'marked')
    .sort((a, b) => a.markedAt.localeCompare(b.markedAt));
  for (const paper of marked) {
    for (const [topic, { got, max }] of Object.entries(topicResults(paper))) {
      const share = max ? got / max : 0;
      const before = states[topic]?.state;
      const state = before === 'weak' ? (share >= 0.8 ? 'cleared' : 'weak') : (share < 0.7 ? 'weak' : 'good');
      states[topic] = { state, share, tries: (states[topic]?.tries || 0) + 1 };
    }
  }
  return states;
}
