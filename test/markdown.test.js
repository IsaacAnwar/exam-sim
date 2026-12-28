import assert from 'node:assert/strict';
import test from 'node:test';
import { inline, markdown } from '../public/markdown.js';

test('html in a question is shown as text', () => {
  assert.equal(markdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(inline('`<b>` and **bold**'), '<code>&lt;b&gt;</code> and <strong>bold</strong>');
});

test('code blocks keep their spacing and symbols', () => {
  assert.equal(markdown('```python\nif a < b:\n    x\n```'), '<pre><code>if a &lt; b:\n    x</code></pre>');
});

test('numbered parts, tables and blanks render', () => {
  assert.equal(markdown('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>');
  assert.match(markdown('| a | b |\n|---|---|\n| 1 | 2 |'), /<th>a<\/th>.*<td>2<\/td>/);
  assert.equal(inline('\\_\\_1\\_\\_ and 2 \\* 3'), '__1__ and 2 * 3');
  assert.match(markdown('Yo _______ (ir) al cine'), /_______/);
});
