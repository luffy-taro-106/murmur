'use strict';

// Light, predictable clean-up of what the model heard, before it's typed.
// Parakeet already adds punctuation and capitals; this only removes filler
// words, applies spoken commands and your own word list, and adjusts the end
// of the text for chat apps.

const CHAT_APPS = /whatsapp|messages|imessage|slack|discord|telegram|signal|teams|messenger|instagram|line|wechat/i;

const FILLERS = /(^|[\s,.;!?])(?:um+|uh+|uhm+|erm+|er|ah+|hmm+|mm+|mhm)(?=[\s,.;!?]|$)[,.]?/gi;

function escapeRegExp(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function applyDictionary(text, dictionary = []) {
  for (const entry of dictionary) {
    const from = String(entry?.from || '').trim(), to = String(entry?.to ?? '');
    if (!from) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(from)}(?![\\p{L}\\p{N}])`, 'giu');
    text = text.replace(pattern, to);
  }
  return text;
}

function applyVoiceCommands(text) {
  return text
    .replace(/[ \t]*\bnew paragraph\b[\s,.;:]*/gi, '\n\n')
    .replace(/[ \t]*\b(?:new line|next line)\b[\s,.;:]*/gi, '\n');
}

function capitalizeLines(text) {
  return text.replace(/(^|\n)(\s*)(\p{Ll})/gu, (_m, start, space, letter) => start + space + letter.toUpperCase());
}

/**
 * @param {string} raw            text from the model
 * @param {object} options        settings plus { appName }
 */
function cleanup(raw, options = {}) {
  let text = String(raw || '');
  if (!text.trim()) return '';
  if (options.removeFillers !== false) {
    text = text.replace(FILLERS, (_m, lead) => lead);
    // Tidy what removal leaves behind: ", ," "  ." and a leading comma.
    text = text.replace(/\s*,\s*(?=[,.;!?])/g, '').replace(/^[\s,.;]+/, '');
  }
  if (options.voiceCommands !== false) text = applyVoiceCommands(text);
  text = applyDictionary(text, options.dictionary);

  text = text
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .replace(/ *\n */g, '\n')
    .trim();
  text = capitalizeLines(text);

  if (options.dropFinalPeriodInChat !== false && options.appName && CHAT_APPS.test(options.appName)) {
    // Only a single trailing period, not "..." or "?".
    if (/[^.]\.$/.test(text)) text = text.slice(0, -1);
  }
  if (options.trailingSpace && text && !/\s$/.test(text)) text += ' ';
  return text;
}

function countWords(text) {
  const matches = String(text || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return matches ? matches.length : 0;
}

module.exports = { cleanup, countWords, applyDictionary, CHAT_APPS };
