import React from 'react';

function renderInline(source, keyPrefix = 'inline') {
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  const result = [];
  let offset = 0;
  let match;
  let index = 0;

  while ((match = pattern.exec(source))) {
    if (match.index > offset) result.push(source.slice(offset, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith('**') || token.startsWith('__')) {
      result.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith('~~')) {
      result.push(<del key={key}>{renderInline(token.slice(2, -2), key)}</del>);
    } else if (token.startsWith('`')) {
      result.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      result.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    } else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      result.push(<a key={key} href={link[2]} target="_blank" rel="noreferrer">{renderInline(link[1], key)}</a>);
    }
    offset = pattern.lastIndex;
  }

  if (offset < source.length) result.push(source.slice(offset));
  return result;
}

function isBlockStart(line) {
  return /^(\s*```|\s{0,3}#{1,6}\s|\s{0,3}>|\s*[-*+]\s+|\s*\d+[.)]\s+|\s*(?:\*{3,}|-{3,}|_{3,})\s*)/.test(line);
}

export default function Markdown({ children }) {
  const lines = String(children ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    const fence = line.match(/^\s*```\s*([\w.+-]*)\s*$/);
    if (fence) {
      const code = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) code.push(lines[index++]);
      if (index < lines.length) index += 1;
      blocks.push(<pre key={`block-${blocks.length}`} data-language={fence[1] || undefined}><code>{code.join('\n')}</code></pre>);
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const Tag = `h${heading[1].length}`;
      blocks.push(<Tag key={`block-${blocks.length}`}>{renderInline(heading[2], `heading-${blocks.length}`)}</Tag>);
      index += 1;
      continue;
    }

    if (/^\s*(?:\*{3,}|-{3,}|_{3,})\s*$/.test(line)) {
      blocks.push(<hr key={`block-${blocks.length}`} />);
      index += 1;
      continue;
    }

    const listMatch = line.match(/^\s{0,3}([-*+]\s+|\d+[.)]\s+)/);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]);
      const items = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s{0,3}([-*+]\s+|\d+[.)]\s+)(.*)$/);
        if (!item || /^\d/.test(item[1]) !== ordered) break;
        items.push(item[2]);
        index += 1;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={`block-${blocks.length}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item, `list-${blocks.length}-${itemIndex}`)}</li>)}</Tag>);
      continue;
    }

    if (/^\s{0,3}>/.test(line)) {
      const quote = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index])) quote.push(lines[index++].replace(/^\s{0,3}>\s?/, ''));
      blocks.push(<blockquote key={`block-${blocks.length}`}>{renderInline(quote.join('\n'), `quote-${blocks.length}`)}</blockquote>);
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) paragraph.push(lines[index++]);
    blocks.push(<p key={`block-${blocks.length}`}>{renderInline(paragraph.join('\n'), `paragraph-${blocks.length}`)}</p>);
  }

  return <div className="markdown-content">{blocks}</div>;
}
