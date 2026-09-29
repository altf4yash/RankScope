/**
 * The one markdown parser. Two consumers, one grammar.
 *
 * `draftHtml.js` renders these blocks to HTML so a draft can be scored by the crawler's own extractor.
 * `publish/toArticle.js` maps the same blocks to the website's `ArticleBlock` union so the draft can be
 * published. Parsing twice would mean the thing we scored and the thing we shipped could quietly
 * diverge — a table that scored as a table and published as a paragraph.
 *
 * Deliberately not a full markdown parser. It covers exactly what the generators emit: paragraphs,
 * bullet and numbered lists, tables, blockquotes and stray headings. A dependency would be a large
 * surface area for six block types.
 *
 * Block text stays as written. Escaping and inline marks are the renderer's job, because HTML wants
 * `<strong>` and the website wants the literal `**bold**` its own renderer understands.
 */

/** @typedef {{kind:'heading',level:number,text:string}} HeadingBlock */
/** @typedef {{kind:'p',text:string}} ParagraphBlock */
/** @typedef {{kind:'ul'|'ol',items:string[]}} ListBlock */
/** @typedef {{kind:'quote',text:string}} QuoteBlock */
/** @typedef {{kind:'table',head:string[],rows:string[][]}} TableBlock */
/** @typedef {HeadingBlock|ParagraphBlock|ListBlock|QuoteBlock|TableBlock} Block */

const tableCells = (line) =>
  line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((cell) => cell.trim());

/**
 * @param {string} markdown
 * @returns {Block[]}
 */
export function parseBlocks(markdown) {
  const text = String(markdown ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return [];

  const blocks = [];
  for (const chunk of text.split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter((line) => line.trim());
    if (!lines.length) continue;

    // Table: a header row, a separator of dashes, then body rows
    if (lines.length >= 2 && /^\s*\|/.test(lines[0]) && /^[\s|:-]+$/.test(lines[1])) {
      blocks.push({ kind: 'table', head: tableCells(lines[0]), rows: lines.slice(2).map(tableCells) });
      continue;
    }
    if (lines.every((line) => /^\s*[-*+]\s+/.test(line))) {
      blocks.push({ kind: 'ul', items: lines.map((line) => line.replace(/^\s*[-*+]\s+/, '')) });
      continue;
    }
    if (lines.every((line) => /^\s*\d+[.)]\s+/.test(line))) {
      blocks.push({ kind: 'ol', items: lines.map((line) => line.replace(/^\s*\d+[.)]\s+/, '')) });
      continue;
    }
    if (lines.every((line) => /^\s*>\s?/.test(line))) {
      blocks.push({ kind: 'quote', text: lines.map((line) => line.replace(/^\s*>\s?/, '')).join(' ') });
      continue;
    }
    // A stray markdown heading inside a body field: kept as a heading so the hierarchy rules see it
    const heading = lines.length === 1 && lines[0].match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
      continue;
    }
    blocks.push({ kind: 'p', text: lines.join(' ') });
  }
  return blocks;
}

// ---------------------------------------------------------------------------------------------------
// HTML rendering, for scoring

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Escape first, then marks: the escape leaves `[]()` and `*` alone, so the marks still match. */
const inline = (value) =>
  escapeHtml(value)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => `<a href="${href}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\W)\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

/** @param {Block[]} blocks */
export function blocksToHtml(blocks) {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case 'table': {
          const head = block.head.map((cell) => `<th>${inline(cell)}</th>`).join('');
          const body = block.rows
            .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`)
            .join('');
          return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
        }
        case 'ul':
        case 'ol':
          return `<${block.kind}>${block.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${block.kind}>`;
        case 'quote':
          return `<blockquote><p>${inline(block.text)}</p></blockquote>`;
        case 'heading':
          return `<h${block.level}>${inline(block.text)}</h${block.level}>`;
        default:
          return `<p>${inline(block.text)}</p>`;
      }
    })
    .join('\n');
}

export { escapeHtml, inline };
