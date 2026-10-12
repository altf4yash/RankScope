import { Link } from 'react-router-dom';

/**
 * The assistant's short Markdown, as React elements (never HTML strings): paragraphs, bullet and
 * numbered lists, **bold**, `code` and [links](...). App paths open in the app; web links in a new tab.
 */

/**
 * With `reveal`, every word is its own span with a growing delay, so a new answer appears word by word
 * out of a soft blur (`.assistant-word` in index.css). Formatted runs (bold, code, a link) are one span.
 */
function revealed(parts, reveal, keyBase) {
  if (!reveal) return parts;
  const wrap = (node, key) => (
    <span key={key} className="assistant-word" style={{ animationDelay: `${reveal.count++ * reveal.step}ms` }}>
      {node}
    </span>
  );
  return parts.flatMap((part, index) =>
    typeof part === 'string'
      ? part.split(/(\s+)/).map((token, tokenIndex) => (token.trim() ? wrap(token, `${keyBase}-w${index}-${tokenIndex}`) : token))
      : [wrap(part, `${keyBase}-f${index}`)],
  );
}

function inline(text, keyBase, reveal) {
  return revealed(inlineParts(text, keyBase), reveal, keyBase);
}

function inlineParts(text, keyBase) {
  const parts = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let match;
  let index = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyBase}-${index++}`;
    if (token.startsWith('**')) parts.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) parts.push(<code key={key} className="rounded bg-muted px-1 text-[12px]">{token.slice(1, -1)}</code>);
    else {
      const [, label, href] = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      parts.push(
        href.startsWith('/') ? (
          <Link key={key} to={href} className="text-primary underline underline-offset-2">
            {label}
          </Link>
        ) : /^https?:\/\//.test(href) ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
            {label}
          </a>
        ) : (
          label
        ),
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** How many words `Markdown` will reveal, so a caller knows when the last one has appeared. */
export function wordCount(text) {
  return String(text ?? '').split(/\s+/).filter((word) => word && !/^([-*•]|\d+[.)]|#{1,4})$/.test(word)).length;
}

export function Markdown({ text, revealStep }) {
  // One counter for the whole answer, so the delays run on across paragraphs and list items
  const reveal = revealStep ? { step: revealStep, count: 0 } : null;
  const blocks = [];
  let list = null;
  String(text ?? '')
    .split('\n')
    .forEach((raw, index) => {
      const line = raw.trimEnd();
      const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
      const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (bullet || numbered) {
        const kind = bullet ? 'ul' : 'ol';
        if (!list || list.kind !== kind) {
          list = { kind, items: [] };
          blocks.push(list);
        }
        list.items.push((bullet ?? numbered)[1]);
        return;
      }
      list = null;
      if (!line.trim()) return;
      const heading = line.match(/^#{1,4}\s+(.*)$/);
      blocks.push({ kind: heading ? 'h' : 'p', text: heading ? heading[1] : line, index });
    });
  return (
    <div className="space-y-2 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
      {blocks.map((block, index) => {
        if (block.kind === 'ul' || block.kind === 'ol') {
          const Tag = block.kind;
          return (
            <Tag key={index} className={block.kind === 'ul' ? 'list-disc space-y-1 pl-5' : 'list-decimal space-y-1 pl-5'}>
              {block.items.map((item, itemIndex) => (
                // While revealing, the bullet waits for its own first word instead of showing in an empty row
                <li key={itemIndex} className={reveal ? 'assistant-line' : undefined} style={reveal ? { animationDelay: `${reveal.count * reveal.step}ms` } : undefined}>
                  {inline(item, `${index}-${itemIndex}`, reveal)}
                </li>
              ))}
            </Tag>
          );
        }
        if (block.kind === 'h') return <p key={index} className="font-semibold">{inline(block.text, index, reveal)}</p>;
        return <p key={index}>{inline(block.text, index, reveal)}</p>;
      })}
    </div>
  );
}

