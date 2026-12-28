import { randomUUID } from 'node:crypto';
import { askClaude } from './claude.js';
import { noteState } from './checks.js';
import * as prompts from './prompts.js';
import { readJson, writeJson } from './store.js';

const file = (courseId) => `courses/${courseId}/notes.json`;

export async function readNotes(courseId) {
  const notes = await readJson(file(courseId), []);
  return notes.map((note) => ({ ...note, state: noteState(note) }));
}

export async function crossOff(courseId, noteId, done) {
  const notes = await readJson(file(courseId), []);
  const note = notes.find((item) => item.id === noteId);
  if (!note) throw new Error('That note was not found.');
  note.crossedOffAt = done ? new Date().toISOString() : null;
  await writeJson(file(courseId), notes);
}

const outcomeOf = (paper, question) => {
  if (paper.marks[question.id].got < question.points) return paper.marks[question.id].blank ? 'blank' : 'wrong';
  return paper.unsure?.[question.id] ? 'unsure' : 'right';
};

const answerText = (question, value) => {
  if (value === undefined || value === null || value === '') return 'left blank';
  return question.type === 'mcq' ? question.options[value] : value;
};

const queues = new Map();

export function updateNotes(paper, recipe) {
  const turn = (queues.get(paper.courseId) || Promise.resolve()).catch(() => {}).then(() => update(paper, recipe));
  queues.set(paper.courseId, turn);
  return turn;
}

async function update(paper, recipe) {
  const notes = await readJson(file(paper.courseId), []);
  const seen = new Set(notes.flatMap((note) => note.history.map((entry) => `${entry.paperId}/${entry.questionId}`)));
  const fresh = paper.questions
    .map((question) => ({ question, outcome: outcomeOf(paper, question) }))
    .filter(({ question, outcome }) => !seen.has(`${paper.id}/${question.id}`) && (outcome !== 'right' || notes.length));
  if (!fresh.length) return;

  const reply = await askClaude({
    system: prompts.notesSystem,
    prompt: prompts.notesPrompt({
      language: recipe.language,
      notes: notes.map(({ id, topic, title, mixup, right_idea }) => ({ id, topic, title, mixup, right_idea })),
      results: fresh.map(({ question, outcome }) => ({
        question_id: question.id,
        outcome,
        topic: question.topic,
        passage: paper.passages.find((passage) => passage.id === question.passage_id)?.text || '',
        question: question.prompt,
        right_answer: question.type === 'mcq' ? question.options[question.correct_index] : question.accepted[0] || question.model_answer,
        explanation: question.explanation,
        student_answer: answerText(question, paper.answers[question.id]),
        marker_comment: paper.marks[question.id].comment,
        lost_marks_for: paper.marks[question.id].items.filter((item, index) => item.marks < question.rubric[index].marks).map((item) => item.reason),
      })),
    }),
    schema: prompts.notesSchema(recipe.topics),
  });

  const byId = new Map(notes.map((note) => [note.id, note]));
  for (const item of reply.notes) {
    const known = byId.get(item.id);
    if (known) Object.assign(known, { title: item.title, mixup: item.mixup, right_idea: item.right_idea });
    else byId.set(item.id, { id: randomUUID(), topic: item.topic, title: item.title, mixup: item.mixup, right_idea: item.right_idea, history: [] });
  }
  const outcomes = new Map(fresh.map(({ question, outcome }) => [question.id, outcome]));
  const linked = new Set();
  for (const link of reply.links) {
    const note = byId.get(link.note_id);
    const outcome = outcomes.get(link.question_id);
    const key = `${link.note_id}/${link.question_id}`;
    if (!note || !outcome || linked.has(key) || (outcome === 'right' && !notes.includes(note))) continue;
    linked.add(key);
    note.history.push({ paperId: paper.id, questionId: link.question_id, outcome, at: paper.markedAt });
    if (outcome !== 'right') note.crossedOffAt = null;
  }
  await writeJson(file(paper.courseId), [...byId.values()].filter((note) => note.history.length));
}
