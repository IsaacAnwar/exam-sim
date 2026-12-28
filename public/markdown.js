export const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function inline(text) {
  const codes = [];
  const held = String(text ?? '').replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`);
  return escape(held.replace(/\\([\\_*#|~[\]()])/g, (_, char) => (char === '*' ? '\u0001' : char)))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/\u0001/g, '*')
    .replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${escape(codes[index])}</code>`);
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => inline(cell.trim()));

export function markdown(source) {
  const lines = String(source ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      const body = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i += 1;
      out.push(`<pre><code>${escape(body.join('\n'))}</code></pre>`);
    } else if (!line.trim()) {
      i += 1;
    } else if (line.includes('|') && /^[\s|:-]+$/.test(lines[i + 1] || '') && lines[i + 1].includes('-')) {
      const head = cells(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      out.push(`<table><tr>${head.map((cell) => `<th>${cell}</th>`).join('')}</tr>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`);
    } else if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const start = ordered ? Number(line.match(/\d+/)[0]) : 1;
      const same = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/;
      const items = [];
      while (i < lines.length && (same.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (same.test(lines[i])) items.push(lines[i].replace(same, ''));
        else items[items.length - 1] += `\n${lines[i].trim()}`;
        i += 1;
        if (!lines[i]?.trim() && same.test(lines[i + 1] || '')) i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}${start > 1 ? ` start="${start}"` : ''}>${items.map((item) => `<li>${inline(item).replace(/\n/g, '<br>')}</li>`).join('')}</${tag}>`);
    } else {
      const body = [line.replace(/^#+\s+/, '')];
      i += 1;
      while (i < lines.length && lines[i].trim() && !/^\s*(`{3,}|~{3,}|[-*•]\s|\d+[.)]\s)/.test(lines[i]) && !(lines[i].includes('|') && /^[\s|:-]+$/.test(lines[i + 1] || ''))) body.push(lines[i++]);
      out.push(`<p>${inline(body.join('\n')).replace(/\n/g, '<br>')}</p>`);
    }
  }
  return out.join('');
}
