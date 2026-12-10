// node cup/grade.test.js  (가짜 Claude API로 시험, 요금 없음)
import { readFileSync } from 'node:fs';
import { deepStrictEqual as eq } from 'node:assert';

let sent, reply;
globalThis.Netlify = { env: { get: () => 'test' } };
globalThis.fetch = async (url, init) => { sent = { url: String(url), key: new Headers(init.headers).get('authorization'), body: JSON.parse(init.body) }; return reply(); };
console.error = console.warn = console.info = () => {}; // 일부러 낸 오류의 기록은 숨긴다
const { default: handle } = await import('../netlify/edge-functions/grade.js');

const jpeg = new Uint8Array([0xff, 0xd8, 1, 2]);
const post = (body = jpeg, origin = 'https://cup.test') => handle(new Request('https://cup.test/api/grade', { method: 'POST', body, headers: { origin } }));
const ok = (text, stop_reason = 'end_turn') => () => Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason, usage: { input_tokens: 1, output_tokens: 1 } });
const err = (status, message) => () => Response.json({ type: 'error', error: { type: 'x', message } }, { status, headers: { 'x-should-retry': 'false' } });
const answer = async r => (await r).json();

reply = ok('{"found":false,"rows":[]}');
eq(await answer(post()), { found: false, rows: [] });
eq(sent.key, 'Bearer test');
eq(sent.url.startsWith('https://api.anthropic.com/v1/messages'), true);
eq(sent.body.messages[0].content[0].source.data, '/9gBAg==');
eq(sent.body.messages[0].content[1].text, readFileSync(new URL('claude.html', import.meta.url), 'utf8').match(/const PROMPT = `([^`]+)`;/)[1]);

for (const [r, error] of [
  [ok('{"fou', 'max_tokens'), 'misread'], [ok('{"fou'), 'misread'], [err(429, 'slow'), 'rate_limited'], [err(402, 'billing'), 'no_credit'],
  [err(400, 'Your credit balance is too low'), 'no_credit'], [err(400, 'bad image'), 'bad_photo'], [err(401, 'bad key'), 'server'],
]) { reply = r; eq(await answer(post()), { error }); }

// 앞 모델이 막히면 다음 모델로 묻는다
const asked = [];
reply = () => { asked.push(`${sent.body.model} ${sent.body.speed}`); return (sent.body.speed === 'fast' ? err(429, 'fast limit') : ok('{"found":false,"rows":[]}'))(); };
eq(await answer(post()), { found: false, rows: [] });
eq(asked, ['claude-fable-5-2 fast', 'claude-opus-5-5 fast', 'claude-opus-5-5 standard']);

sent = null;
eq((await post(jpeg, 'https://evil.test')).status, 403);
eq((await post(new Uint8Array([1, 2, 3]))).status, 413);
eq((await post(new Uint8Array(4e6).fill(0xff))).status, 413);
eq(sent, null); // 거절한 요청은 Claude까지 가지 않는다
console.log('ok');
