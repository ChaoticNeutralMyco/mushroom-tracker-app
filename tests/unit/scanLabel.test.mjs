// tests/unit/scanLabel.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScanLabel, scanDestination } from '../../src/lib/scanLabel.mjs';
const examples = [
  ['https://tracker.example/quick/GROW-1', 'grow', 'GROW-1', '/quick/GROW-1'],
  ['http://127.0.0.1:5180/?tab=strains&lib=LC_1&_=stamp', 'library', 'LC_1', '/?tab=strains&lib=LC_1&_=77'],
  ['http://127.0.0.1:5180/?tab=postprocess&finished=FG-1&_=stamp', 'finished', 'FG-1', '/?tab=postprocess&finished=FG-1&_=77'],
  ['storage: LC-2', 'library', 'LC-2', '/?tab=strains&lib=LC-2&_=77'],
  ['library:LC-3', 'library', 'LC-3', '/?tab=strains&lib=LC-3&_=77'],
  ['GROW-1', 'grow', 'GROW-1', '/quick/GROW-1'],
  ['/grow/GROW-1', 'grow', 'GROW-1', '/quick/GROW-1'],
  ['finished:FG-1', 'finished', 'FG-1', '/?tab=postprocess&finished=FG-1&_=77'],
];
for (const [raw, kind, id, destination] of examples) {
  test(raw, () => {
    const label = parseScanLabel(raw, ['GROW-1']);
    assert.deepEqual(label, {kind, id});
    assert.equal(scanDestination(label, 77), destination);
  });
}
for (const raw of ['', '123456789', 'https://example.com', 'javascript:alert(1)', '//example.com/quick/a', '/quick/a%2Fb', '/quick/a/extra', 'https://site/?lib=a&finished=b', 'storage:../../foo', 'https://foo:bar@example.com/quick/a', '/quick/%ZZ']) {
  test('reject ' + raw, () => assert.equal(parseScanLabel(raw, ['GROW-1']), null));
}
test('new scan of same finished label generates distinct navigation', () => {
  const label = parseScanLabel('finished:FG-1');
  assert.notEqual(scanDestination(label, 1), scanDestination(label, 2));
});
