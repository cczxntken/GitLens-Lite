(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root != null) root.GitLensMarkdown = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FencePattern = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;
  const HeadingPattern = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
  const RulePattern = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
  const ListPattern = /^([ ]*)([-+*]|\d{1,9}[.)])[ \t]+(.*)$/;
  const QuotePattern = /^ {0,3}>/;
  const SetextPattern = /^ {0,3}(=+|-+)[ \t]*$/;
  const InlinePattern = new RegExp(
    [
      '(?<!`)(`+)(?!`)([\\s\\S]*?)\\1(?!`)',
      '!\\[([^\\]\\n]*)\\]\\(\\s*((?:[^()\\s]|\\([^()\\s]*\\))+)(?:\\s+"([^"\\n]*)")?\\s*\\)',
      '\\[([^\\]\\n]+)\\]\\(\\s*((?:[^()\\s]|\\([^()\\s]*\\))+)(?:\\s+"([^"\\n]*)")?\\s*\\)',
      '<((?:https?:\\/\\/|mailto:)[^>\\s]+)>',
      '\\*\\*([\\s\\S]+?)\\*\\*',
      '__([\\s\\S]+?)__',
      '~~([\\s\\S]+?)~~',
      '\\*([^*\\n]+)\\*',
      '(?<![\\w])_([^_\\n]+)_(?![\\w])',
      '(https?:\\/\\/[A-Za-z0-9\\-._~:\\/?#\\[\\]@!$&\'()+,;=%]+)',
    ].join('|'),
    'g',
  );
  const SafeUrlPattern = /^(?:https?:|mailto:)/i;
  const LanguagePattern = /[^\w+#.-]/g;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => {
      switch (character) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  function sanitizeUrl(value) {
    const url = String(value == null ? '' : value).trim();
    if (url === '' || !SafeUrlPattern.test(url)) return null;
    return url;
  }

  function titleAttribute(value) {
    const title = String(value == null ? '' : value).trim();
    return title === '' ? '' : ` title="${escapeAttr(title)}"`;
  }

  function countCharacter(value, character) {
    let count = 0;
    for (let index = 0; index < value.length; index++) {
      if (value[index] === character) count++;
    }
    return count;
  }

  function trimUrl(value) {
    let url = value;
    while (url.length > 0) {
      const last = url[url.length - 1];
      if ('.,;:!?'.includes(last)) {
        url = url.slice(0, -1);
        continue;
      }
      if (last === ')' && countCharacter(url, '(') < countCharacter(url, ')')) {
        url = url.slice(0, -1);
        continue;
      }
      if (last === ']' && countCharacter(url, '[') < countCharacter(url, ']')) {
        url = url.slice(0, -1);
        continue;
      }
      if (last === '}' && countCharacter(url, '{') < countCharacter(url, '}')) {
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    return url;
  }

  function inlineLink(label, url, title) {
    const target = sanitizeUrl(url);
    if (target == null) return label;
    return `<a class="gl-md-link" data-external="true" href="${escapeAttr(target)}"${titleAttribute(title)}>${label}</a>`;
  }

  function renderInlineToken(match, depth) {
    if (match[1] != null) {
      let code = match[2].replace(/\n/g, ' ');
      if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
        code = code.slice(1, -1);
      }
      return `<code class="gl-md-inline-code">${escapeHtml(code)}</code>`;
    }
    if (match[3] != null) {
      const alt = match[3];
      const target = sanitizeUrl(match[4]);
      if (target == null) return escapeHtml(alt === '' ? match[4] : alt);
      return `<a class="gl-md-link gl-md-image" data-external="true" href="${escapeAttr(target)}"${titleAttribute(match[5])}>${escapeHtml(alt === '' ? target : alt)}</a>`;
    }
    if (match[6] != null) {
      return inlineLink(renderInline(match[6], depth + 1), match[7], match[8]);
    }
    if (match[9] != null) {
      return inlineLink(escapeHtml(match[9]), match[9]);
    }
    if (match[10] != null) return `<strong>${renderInline(match[10], depth + 1)}</strong>`;
    if (match[11] != null) return `<strong>${renderInline(match[11], depth + 1)}</strong>`;
    if (match[12] != null) return `<del>${renderInline(match[12], depth + 1)}</del>`;
    if (match[13] != null) return `<em>${renderInline(match[13], depth + 1)}</em>`;
    if (match[14] != null) return `<em>${renderInline(match[14], depth + 1)}</em>`;
    if (match[15] != null) {
      if (depth > 0) return escapeHtml(match[15]);
      const url = trimUrl(match[15]);
      if (url === '') return escapeHtml(match[15]);
      const rest = match[15].slice(url.length);
      return `${inlineLink(escapeHtml(url), url)}${escapeHtml(rest)}`;
    }
    return escapeHtml(match[0]);
  }

  function renderInline(value, depth) {
    const text = String(value == null ? '' : value);
    if (text === '') return '';
    if (depth > 6) return escapeHtml(text);

    const pattern = new RegExp(InlinePattern.source, 'g');
    let html = '';
    let lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) != null) {
      if (match.index > lastIndex) html += escapeHtml(text.slice(lastIndex, match.index));
      html += renderInlineToken(match, depth);
      lastIndex = match.index + match[0].length;
      if (match[0].length === 0) pattern.lastIndex++;
    }
    if (lastIndex < text.length) html += escapeHtml(text.slice(lastIndex));
    return html;
  }

  function leadingSpaces(line) {
    let count = 0;
    while (count < line.length && line[count] === ' ') count++;
    return count;
  }

  function listItemMatch(line) {
    const match = ListPattern.exec(line);
    if (match == null) return null;
    const marker = match[2];
    const ordered = /\d/.test(marker);
    return {
      indent: match[1].length,
      ordered,
      number: ordered ? parseInt(marker, 10) : 1,
      text: match[3],
    };
  }

  function renderCodeBlock(code, info) {
    const language = String(info == null ? '' : info)
      .trim()
      .split(/\s+/)[0]
      .replace(LanguagePattern, '');
    const label = language === '' ? '' : `<div class="gl-md-code-lang">${escapeHtml(language)}</div>`;
    const codeClass = language === '' ? '' : ` class="language-${escapeAttr(language)}"`;
    return `<div class="gl-md-code">${label}<pre><code${codeClass}>${escapeHtml(code)}</code></pre></div>`;
  }

  function renderFenceBlock(lines, start, end, fence) {
    const marker = fence[1][0];
    const length = fence[1].length;
    const closePattern = new RegExp(`^ {0,3}${marker}{${length},}[ \\t]*$`);
    const code = [];
    let index = start + 1;
    while (index < end) {
      if (closePattern.test(lines[index])) {
        index++;
        break;
      }
      code.push(lines[index]);
      index++;
    }
    return { html: renderCodeBlock(code.join('\n'), fence[2]), next: index };
  }

  function renderQuoteBlock(lines, start, end, depth) {
    const quote = [];
    let index = start;
    while (index < end) {
      const line = lines[index];
      if (QuotePattern.test(line)) {
        quote.push(line.replace(/^ {0,3}> ?/, ''));
        index++;
        continue;
      }
      if (line.trim() === '' && index + 1 < end && QuotePattern.test(lines[index + 1])) {
        quote.push('');
        index++;
        continue;
      }
      break;
    }
    const body = renderBlocks(quote, 0, quote.length, depth + 1);
    return { html: `<blockquote class="gl-md-quote">${body}</blockquote>`, next: index };
  }

  function parseIndentedBlock(lines, start, end, baseIndent, depth) {
    const block = [];
    let minIndent = Infinity;
    let index = start;
    while (index < end) {
      const line = lines[index];
      if (line.trim() === '') {
        block.push('');
        index++;
        continue;
      }
      if (listItemMatch(line) != null) break;
      const indent = leadingSpaces(line);
      if (indent <= baseIndent) break;
      if (indent < minIndent) minIndent = indent;
      block.push(line);
      index++;
    }
    if (minIndent === Infinity) minIndent = baseIndent + 1;
    const normalized = block.map(line => (line.trim() === '' ? '' : line.slice(minIndent)));
    return { html: renderBlocks(normalized, 0, normalized.length, depth + 1), next: index };
  }

  function parseList(lines, start, end, depth) {
    const first = listItemMatch(lines[start]);
    if (first == null) return null;

    const baseIndent = first.indent;
    const ordered = first.ordered;
    const tag = ordered ? 'ol' : 'ul';
    const startNumber = ordered ? first.number : 1;
    const openTag = ordered && startNumber !== 1 ? `<ol class="gl-md-list" start="${startNumber}">` : `<${tag} class="gl-md-list">`;
    let html = openTag;
    let index = start;
    let produced = false;

    while (index < end) {
      const itemStart = index;
      const item = listItemMatch(lines[index]);
      if (item == null || item.indent !== baseIndent || item.ordered !== ordered) break;
      produced = true;

      const blocks = [];
      let cursor = index + 1;
      while (cursor < end) {
        const line = lines[cursor];
        if (line.trim() === '') {
          let next = cursor + 1;
          while (next < end && lines[next].trim() === '') next++;
          if (next >= end) {
            cursor = next;
            break;
          }
          const nextItem = listItemMatch(lines[next]);
          if (nextItem != null && nextItem.indent > baseIndent) {
            const nested = parseList(lines, next, end, depth + 1);
            if (nested != null) {
              blocks.push(nested.html);
              cursor = nested.next;
              continue;
            }
          }
          if (nextItem != null && nextItem.indent >= baseIndent) {
            cursor = next;
            break;
          }
          if (leadingSpaces(lines[next]) > baseIndent) {
            cursor = next;
            continue;
          }
          cursor = next;
          break;
        }

        const nestedItem = listItemMatch(line);
        if (nestedItem != null) {
          if (nestedItem.indent > baseIndent) {
            const nested = parseList(lines, cursor, end, depth + 1);
            if (nested != null) {
              blocks.push(nested.html);
              cursor = nested.next;
              continue;
            }
          }
          break;
        }

        if (leadingSpaces(line) > baseIndent) {
          const block = parseIndentedBlock(lines, cursor, end, baseIndent, depth);
          blocks.push(block.html);
          cursor = block.next;
          continue;
        }
        break;
      }

      html += `<li>${renderInline(item.text, 0)}${blocks.join('')}</li>`;
      index = cursor;
      if (index <= itemStart) break;
    }

    if (!produced) return null;
    return { html: `${html}</${tag}>`, next: index };
  }

  function splitTableRow(line) {
    let text = line.trim();
    if (text.startsWith('|')) text = text.slice(1);
    if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);

    const cells = [];
    let current = '';
    let index = 0;
    let inCode = false;
    let codeFence = 0;
    while (index < text.length) {
      const character = text[index];
      if (character === '\\' && text[index + 1] === '|') {
        current += '|';
        index += 2;
        continue;
      }
      if (character === '`') {
        let run = 1;
        while (text[index + run] === '`') run++;
        if (!inCode) {
          inCode = true;
          codeFence = run;
        } else if (run === codeFence) {
          inCode = false;
          codeFence = 0;
        }
        current += text.slice(index, index + run);
        index += run;
        continue;
      }
      if (character === '|' && !inCode) {
        cells.push(current.trim());
        current = '';
        index++;
        continue;
      }
      current += character;
      index++;
    }
    cells.push(current.trim());
    return cells;
  }

  function isTableDelimiter(line) {
    if (!line.includes('|')) return false;
    const cells = splitTableRow(line);
    return cells.length > 0 && cells.every(cell => /^:?-{1,}:?$/.test(cell.trim()));
  }

  function parseTable(lines, start, end) {
    const header = splitTableRow(lines[start]);
    const delimiter = splitTableRow(lines[start + 1]);
    if (header.length === 0 || delimiter.length === 0) return null;

    const alignments = delimiter.map(cell => {
      const value = cell.trim();
      if (value.startsWith(':') && value.endsWith(':')) return 'center';
      if (value.endsWith(':')) return 'right';
      if (value.startsWith(':')) return 'left';
      return '';
    });
    const columns = Math.max(header.length, delimiter.length);

    function renderRow(cells, tag) {
      const result = [];
      for (let column = 0; column < columns; column++) {
        const align = alignments[column] == null || alignments[column] === '' ? '' : ` gl-md-align-${alignments[column]}`;
        result.push(`<${tag} class="gl-md-cell${align}">${renderInline(cells[column] || '', 0)}</${tag}>`);
      }
      return `<tr>${result.join('')}</tr>`;
    }

    const rows = [];
    let index = start + 2;
    while (index < end) {
      const line = lines[index];
      if (line.trim() === '' || !line.includes('|') || isTableDelimiter(line)) break;
      rows.push(renderRow(splitTableRow(line), 'td'));
      index++;
    }

    const head = `<thead>${renderRow(header, 'th')}</thead>`;
    const body = rows.length === 0 ? '' : `<tbody>${rows.join('')}</tbody>`;
    return {
      html: `<div class="gl-md-table-wrap"><table class="gl-md-table">${head}${body}</table></div>`,
      next: index,
    };
  }

  function isBlockStartLine(line, lines, index, end) {
    if (line.trim() === '') return true;
    if (FencePattern.test(line)) return true;
    if (HeadingPattern.test(line)) return true;
    if (RulePattern.test(line)) return true;
    if (QuotePattern.test(line)) return true;
    if (ListPattern.test(line)) return true;
    if (index + 1 < end && line.includes('|') && isTableDelimiter(lines[index + 1])) return true;
    return false;
  }

  function renderBlocks(lines, start, end, depth) {
    if (depth > 8) {
      return `<p class="gl-md-p">${escapeHtml(lines.slice(start, end).join('\n'))}</p>`;
    }

    let html = '';
    let index = start;
    while (index < end) {
      const line = lines[index];
      if (line.trim() === '') {
        index++;
        continue;
      }

      const fence = FencePattern.exec(line);
      if (fence != null) {
        const block = renderFenceBlock(lines, index, end, fence);
        html += block.html;
        index = block.next;
        continue;
      }

      const heading = HeadingPattern.exec(line);
      if (heading != null) {
        const level = heading[1].length;
        html += `<h${level} class="gl-md-heading gl-md-h${level}">${renderInline(heading[2].trim(), 0)}</h${level}>`;
        index++;
        continue;
      }

      if (
        index + 1 < end &&
        line.trim() !== '' &&
        !line.includes('|') &&
        SetextPattern.test(lines[index + 1]) &&
        !isBlockStartLine(line, lines, index, end)
      ) {
        const level = lines[index + 1].trim()[0] === '=' ? 1 : 2;
        html += `<h${level} class="gl-md-heading gl-md-h${level}">${renderInline(line.trim(), 0)}</h${level}>`;
        index += 2;
        continue;
      }

      if (RulePattern.test(line)) {
        html += '<hr class="gl-md-hr" />';
        index++;
        continue;
      }

      if (QuotePattern.test(line)) {
        const block = renderQuoteBlock(lines, index, end, depth);
        html += block.html;
        index = block.next;
        continue;
      }

      if (ListPattern.test(line)) {
        const list = parseList(lines, index, end, depth);
        if (list != null) {
          html += list.html;
          index = list.next;
          continue;
        }
      }

      if (index + 1 < end && line.includes('|') && isTableDelimiter(lines[index + 1])) {
        const table = parseTable(lines, index, end);
        if (table != null) {
          html += table.html;
          index = table.next;
          continue;
        }
      }

      const paragraph = [];
      let cursor = index;
      while (cursor < end) {
        if (lines[cursor].trim() === '') break;
        if (cursor > index && isBlockStartLine(lines[cursor], lines, cursor, end)) break;
        paragraph.push(lines[cursor].trim());
        cursor++;
      }
      html += `<p class="gl-md-p">${renderInline(paragraph.join('\n'), 0)}</p>`;
      index = cursor;
    }

    return html;
  }

  function render(text) {
    const source = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
    if (source.trim() === '') return '';
    const lines = source.split('\n');
    return renderBlocks(lines, 0, lines.length, 0);
  }

  function renderInto(element, text, options) {
    if (element == null) return;
    const streaming = options != null && options.streaming === true;
    const scrollTop = element.scrollTop;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 24;
    element.innerHTML = render(text);
    element.scrollTop = streaming && atBottom ? element.scrollHeight : scrollTop;
  }

  return { render, renderInto };
});
