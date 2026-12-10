// deno test -A cup/server_test.js  (가짜 Claude API로 시험, 요금 없음)
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };

Deno.test({ name: 'server', sanitizeOps: false, sanitizeResources: false, fn: async () => {
  let sent, reply;
  const api = Deno.serve({ port: 0, onListen() {} }, async req => { sent = { key: req.headers.get('authorization'), body: await req.json() }; return reply(); });
  Deno.env.set('ANTHROPIC_API_KEY', 'test');
  Deno.env.set('ANTHROPIC_BASE_URL', `http://localhost:${api.addr.port}`);
  const { handle } = await import('./server.js');

  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2]);
  const post = (body = jpeg, origin = 'https://cup.test') => handle(new Request('https://cup.test/grade', { method: 'POST', body, headers: { origin } }));
  const ok = (text, stop_reason = 'end_turn') => () => Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason, usage: { input_tokens: 1, output_tokens: 1 } });
  const err = (status, message) => () => Response.json({ type: 'error', error: { type: 'x', message } }, { status, headers: { 'x-should-retry': 'false' } });

  eq((await (await handle(new Request('https://cup.test/'))).text()).includes('컵 쌓기 채점'), true);

  reply = ok('{"found":false,"rows":[]}');
  eq(await (await post()).json(), { found: false, rows: [] });
  eq(sent.key, 'Bearer test');
  eq(sent.body.messages[0].content[0].source.data, '/9gBAg==');
  eq(sent.body.messages[0].content[1].text.startsWith('The photo should show'), true);

  reply = ok('{"fou', 'max_tokens'); eq(await (await post()).json(), { error: 'misread' });
  reply = err(429, 'slow'); eq(await (await post()).json(), { error: 'rate_limited' });
  reply = err(402, 'billing'); eq(await (await post()).json(), { error: 'no_credit' });
  reply = err(400, 'Your credit balance is too low'); eq(await (await post()).json(), { error: 'no_credit' });
  reply = err(401, 'bad key'); eq(await (await post()).json(), { error: 'server' });

  sent = null;
  eq((await post(jpeg, 'https://evil.test')).status, 403);
  eq((await post(new Uint8Array([1, 2, 3]))).status, 413);
  eq((await post(new Uint8Array(4e6).fill(0xff))).status, 413);
  eq((await handle(new Request('https://cup.test/server.js'))).status, 404);
  eq(sent, null); // 거절한 요청은 Claude까지 가지 않는다

  reply = ok('{"found":false,"rows":[]}');
  let last;
  for (let i = 0; i < 100; i++) { last = await post(); await last.body.cancel(); }
  eq(last.status, 429);
  await api.shutdown();
} });
