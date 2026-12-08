import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PACKET_DISCLAIMER } from './packet-disclaimer.ts';

const pdfSource = readFileSync(new URL('./proposal-pdf.ts', import.meta.url), 'utf8');

test('the packet disclaimer keeps the specified wording', () => {
  assert.match(PACKET_DISCLAIMER, /^This compliance packet was generated using DroneSMS/);
  assert.match(PACKET_DISCLAIMER, /DroneSMS is not a regulatory authority\./);
  assert.match(PACKET_DISCLAIMER, /does not guarantee legal or regulatory compliance with FAA, OSHA, EPA, or any other governing body\./);
  assert.match(PACKET_DISCLAIMER, /Operators are responsible for verifying/);
});

test('the job packet cover draws the disclaimer', () => {
  const cover = pdfSource.slice(pdfSource.indexOf('renderCloseoutCover('), pdfSource.indexOf('renderTableOfContents('));
  assert.match(cover, /drawWrappedText\(this\.currentPage, PACKET_DISCLAIMER,/);
});
