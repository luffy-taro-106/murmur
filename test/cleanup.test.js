'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanup, countWords } = require('../src/main/cleanup');

test('removes filler words and tidies punctuation', () => {
  assert.strictEqual(cleanup('Um, so I think, uh, we should ship it.'), 'So I think, we should ship it.');
  assert.strictEqual(cleanup('Hmm. Okay then.'), 'Okay then.');
});

test('keeps fillers when switched off', () => {
  assert.strictEqual(cleanup('Um, hello.', { removeFillers: false }), 'Um, hello.');
});

test('voice commands make line breaks', () => {
  assert.strictEqual(cleanup('Dear Sam, new paragraph thanks for the notes. New line Darshan.'), 'Dear Sam,\n\nThanks for the notes.\nDarshan.');
});

test('word list replaces whole words only', () => {
  const dictionary = [{ from: 'closed clearly', to: 'Closed Cluely' }, { from: 'cat', to: 'Kat' }];
  assert.strictEqual(cleanup('I opened closed clearly to concatenate the cat.', { dictionary }), 'I opened Closed Cluely to concatenate the Kat.');
});

test('drops one final period in chat apps only', () => {
  assert.strictEqual(cleanup('See you at three.', { appName: 'WhatsApp' }), 'See you at three');
  assert.strictEqual(cleanup('See you at three.', { appName: 'Google Chrome' }), 'See you at three.');
  assert.strictEqual(cleanup('Really?', { appName: 'Slack' }), 'Really?');
  assert.strictEqual(cleanup('Wait...', { appName: 'Slack' }), 'Wait...');
  assert.strictEqual(cleanup('Done.', { appName: 'Slack', dropFinalPeriodInChat: false }), 'Done.');
});

test('optional trailing space and empty input', () => {
  assert.strictEqual(cleanup('Hi.', { trailingSpace: true }), 'Hi. ');
  assert.strictEqual(cleanup('   '), '');
  assert.strictEqual(cleanup('um'), '');
});

test('counts words', () => {
  assert.strictEqual(countWords("It's a well-known fact, 42 times."), 6);
  assert.strictEqual(countWords(''), 0);
});
