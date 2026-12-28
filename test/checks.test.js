import assert from 'node:assert/strict';
import test from 'node:test';
import {
  noteState, sharedWording, copiedShare, findQuote, fitRubric, isWellFormed, matchesAccepted, scaleSections, shuffleOptions, topicStates,
} from '../lib/checks.js';
import { guessRole, prettyName } from '../lib/materials.js';

test('a quote is found on its page even when line breaks and symbols differ', () => {
  const pages = ['Nothing here', 'Plants: leaves turn sunlight into\n   sugar. Roots take up water'];
  assert.equal(findQuote('leaves turn sunlight into sugar', pages), 2);
  assert.equal(findQuote('roots turn water into sunlight', pages), 0);
});

test('accents count and stray spaces or capitals do not', () => {
  assert.ok(matchesAccepted('  Organizamos. ', ['organizamos']));
  assert.ok(!matchesAccepted('organizo', ['organizó']));
  assert.ok(!matchesAccepted('', ['']));
});

test('shuffling keeps the right answer right', () => {
  const question = { options: ['a', 'b', 'c', 'd'], correct_index: 2 };
  for (let i = 0; i < 50; i += 1) {
    const mixed = shuffleOptions(question);
    assert.equal(mixed.options[mixed.correct_index], 'c');
    assert.deepEqual([...mixed.options].sort(), question.options);
  }
});

test('copied questions score high and new ones score low', () => {
  const past = 'A baker doubles the flour in a recipe but keeps the water the same. What happens to the dough?';
  assert.ok(copiedShare(past, `Q1 ${past} a) b)`) > 0.9);
  assert.ok(copiedShare('A gardener waters a cactus every single day through the winter. Why do the roots start to rot?', past) < 0.1);
});

test('a standard instruction line does not count as copying', () => {
  const line = 'Escribe la forma correcta del verbo que aparece entre paréntesis al final.';
  const prompts = ['Ayer mi hermana compró tres libros nuevos en la tienda', 'De pequeño yo jugaba siempre en el parque con mis primos', 'Nunca antes habíamos visto una ciudad tan grande como esta'].map((item) => `${line} ${item}`);
  assert.ok(copiedShare(prompts[0], line) > 0.4);
  assert.equal(copiedShare(prompts[0], line, sharedWording(prompts)), 0);
});

test('rubric marks are scaled to the points of the question', () => {
  const fitted = fitRubric([{ criterion: 'x', marks: 1 }, { criterion: 'y', marks: 3 }], 14);
  assert.deepEqual(fitted.map((item) => item.marks), [3.5, 10.5]);
  assert.equal(fitRubric([], 5)[0].marks, 5);
});

test('questions with duplicate options or a missing answer are rejected', () => {
  const base = { type: 'mcq', prompt: 'Q', options: ['a', 'b'], correct_index: 0 };
  assert.ok(isWellFormed(base));
  assert.ok(!isWellFormed({ ...base, options: ['a', 'A '] }));
  assert.ok(!isWellFormed({ ...base, correct_index: 2 }));
});

test('a short paper keeps every section', () => {
  const sections = [{ count: 30 }, { count: 5 }, { count: 1 }];
  assert.deepEqual(scaleSections(sections, 'short').map((item) => item.count), [10, 2, 1]);
  assert.deepEqual(scaleSections(sections, 'full'), sections);
});

test('a weak topic stays weak until it is passed at 80 percent', () => {
  const paper = (got, markedAt) => ({ status: 'marked', markedAt, questions: [{ id: 'q', topic: 'Git', points: 10 }], marks: { q: { got } } });
  assert.equal(topicStates([paper(3, '1')]).Git.state, 'weak');
  assert.equal(topicStates([paper(3, '1'), paper(7.5, '2')]).Git.state, 'weak');
  assert.equal(topicStates([paper(9, '2'), paper(3, '1')]).Git.state, 'cleared');
  assert.equal(topicStates([paper(9, '1')]).Git.state, 'good');
});

test('a weak spot is fixed after two clean papers in a row, and a new slip reopens it', () => {
  const note = (...outcomes) => ({ history: outcomes.map(([paperId, outcome]) => ({ paperId, outcome })) });
  assert.equal(noteState(note(['a', 'wrong'])), 'open');
  assert.equal(noteState(note(['a', 'unsure'], ['b', 'right'])), 'better');
  assert.equal(noteState(note(['a', 'wrong'], ['b', 'right'], ['b', 'right'])), 'better');
  assert.equal(noteState(note(['a', 'wrong'], ['b', 'right'], ['c', 'right'])), 'fixed');
  assert.equal(noteState(note(['a', 'wrong'], ['b', 'right'], ['c', 'right'], ['d', 'unsure'])), 'open');
  assert.equal(noteState(note(['a', 'wrong'], ['b', 'right'], ['b', 'wrong'])), 'open');
});

test('files are sorted into the right piles', () => {
  assert.equal(guessRole('final-sample-answers.pdf'), 'exam');
  assert.equal(guessRole('PREVIOUS_EXAM/Case_Solution.pdf'), 'exam');
  assert.equal(guessRole('Evaluation/Mock midterm 3.pdf'), 'exam');
  assert.equal(guessRole('FinalExamSolution.pdf'), 'exam');
  assert.equal(guessRole('week_1_examples.ipynb'), 'material');
  assert.equal(guessRole('Slides_1_Example_2.pdf'), 'material');
  assert.equal(guessRole('final-rubric.pdf'), 'skip');
  assert.equal(guessRole('StudentsList.pdf'), 'skip');
  assert.equal(guessRole('slides-session-8.pdf'), 'material');
  assert.equal(guessRole('World History - Syllabus.pdf'), 'info');
});

test('folder names become readable course names', () => {
  assert.equal(prettyName('2020-21-ABC-DEF_Plants_&_Animals'), 'Plants & Animals');
  assert.equal(prettyName('World_History_Sec_A'), 'World History');
});
