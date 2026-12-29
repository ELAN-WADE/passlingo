import test from 'node:test';
import assert from 'node:assert/strict';
import { collectTranscriptEntries, formatTranscriptText } from './exportTranscript';

const labelFor = (code: string) => {
  const map: Record<string, string> = { en: 'English', es: 'Spanish', ja: 'Japanese' };
  return map[code] ?? code;
};

test('formatTranscriptText includes headers and turns in order', () => {
  const output = formatTranscriptText(
    {
      langALabel: 'English',
      langBLabel: 'Spanish',
      exportedAt: new Date('2026-12-29T12:00:00.000Z'),
      entries: [
        {
          id: '1',
          direction: 'A_TO_B',
          sourceLang: 'en',
          targetLang: 'es',
          sourceText: 'Where is gate twelve?',
          translatedText: '¿Dónde está la puerta doce?',
          timestamp: '12:00',
        },
      ],
    },
    labelFor,
  );

  assert.match(output, /Passlingo — Live Conversation Transcript/);
  assert.match(output, /Languages: English <-> Spanish/);
  assert.match(output, /Turns: 1/);
  assert.match(output, /\[1\] 12:00 · English -> Spanish/);
  assert.match(output, /Where is gate twelve\?/);
  assert.match(output, /¿Dónde está la puerta doce\?/);
});

test('collectTranscriptEntries appends active live turn when present', () => {
  const rows = collectTranscriptEntries({
    langALabel: 'English',
    langBLabel: 'Japanese',
    entries: [],
    liveEntry: {
      sourceLang: 'en',
      targetLang: 'ja',
      sourceText: 'One ticket please',
      translatedText: '切符を一枚お願いします',
    },
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].timestamp, 'Live');
  assert.equal(rows[0].sourceText, 'One ticket please');
});
