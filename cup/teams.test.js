// node cup/teams.test.js  (내 컴퓨터에 띄운 가짜 Blobs 서버로 시험, 실제 점수는 건드리지 않음)
import { deepStrictEqual as eq } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { BlobsServer } from '@netlify/blobs/server';

const directory = mkdtempSync(`${tmpdir()}/cup-`), server = new BlobsServer({ directory, token: 't' });
const { port } = await server.start(), url = `http://localhost:${port}`;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, siteID: 's', token: 't' })).toString('base64');
const { default: handle } = await import('../netlify/functions/teams.js');

const call = async (method, body, origin = 'https://cup.test') => {
  const r = await handle(new Request('https://cup.test/api/teams', { method, headers: { origin }, body: body && JSON.stringify(body) }));
  return [r.status, await r.json()];
};
const add = (name, seconds, seen, correct, more) => call('POST', { name, seconds, seen, correct, ...more });

eq(await call('GET'), [200, []]);
// 동시에 등록해도 다 남는다. 점수 → 시간 → 공동 등수
const done = await Promise.all([add('1조', 300, 5, 30), add('2조', 200, 5, 30), add('3/조', 100, 9, 3), add('4조', 200, 0, 25), add('5조', 900, 1, 30)]);
eq(done.map(d => d[0]), [200, 200, 200, 200, 200]);
const list = (await call('GET'))[1];
eq(list.map(t => [t.rank, t.name, t.score]), [[1, '5조', 29], [2, '2조', 25], [2, '4조', 25], [4, '1조', 25], [5, '3/조', -6]]);

eq(await add(' 1조 ', 1, 0, 30), [409, { error: 'exists' }]); // 같은 이름은 물어보고 나서 덮어쓴다
eq((await add('1조', 1, 0, 30, { overwrite: true }))[1][0], { name: '1조', seconds: 1, seen: 0, correct: 30, score: 30, rank: 1 });

for (const bad of [['', 1, 1, 1], ['가'.repeat(21), 1, 1, 1], ['x', -1, 1, 1], ['x', 1, 1.5, 1], ['x', 1, '1', 1], ['x', 1, 1, null]]) eq((await add(...bad))[0], 400);
eq((await call('POST', null))[0], 400);
eq((await call('DELETE', null, 'https://evil.test'))[0], 403);
eq((await call('GET'))[1].length, 5);

eq(await call('DELETE'), [200, []]);
eq(await call('GET'), [200, []]);
eq((await add('1조', 1, 0, 30))[0], 200); // 초기화한 뒤 같은 이름으로 다시 등록된다

await server.stop();
rmSync(directory, { recursive: true });
console.log('ok');
