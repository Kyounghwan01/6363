// 컵 채점 서버 (Netlify Edge Function). cup/claude.html이 보낸 사진을 Claude API로 채점한다.
// 비밀 환경변수 ANTHROPIC_API_KEY 필요. 시험: node cup/grade.test.js
import { Buffer } from 'node:buffer';
import Anthropic from '@anthropic-ai/sdk';

// ponytail: 같은 사람이 1분에 10번까지. 진짜 안전장치는 Console에서 자동 충전을 꺼 두는 것
export const config = { path: '/api/grade', method: 'POST', rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] } };

// cup/claude.html의 PROMPT와 같아야 한다(시험이 확인). 브라우저에서 받으면 아무 질문이나 보내는 데 악용될 수 있어 서버에도 둔다
const PROMPT = `The photo should show a tower of paper cups. A complete tower has 8 rows with 1, 1, 1, 3, 4, 5, 6, 7 cups from top to bottom (28 cups). Its shape, from the bottom up:
- Rows 8, 7 and 6 (7, 6 and 5 cups) are stacked like a normal pyramid.
- Two side columns, each two cups high, stand on the leftmost and the rightmost cup of row 6. Between them is a center pyramid: two cups side by side, then one cup on those two, then three more single cups straight up.
- So row 5 = left column's lower cup, center-left, center-right, right column's lower cup. Row 4 = left column's upper cup, center, right column's upper cup. Rows 3, 2 and 1 are the single cups in the center, row 1 at the very top.
Report what is really in this photo. People build it wrong: colors can be in any order, any cup can be upside down, cups can be missing. Never fill in what a regular pattern would suggest; look at every cup separately. Ignore cups that are not part of the tower, such as spare cups lying on the table or still in their wrapping.

For each row from top to bottom, list its cups from left to right. Each cup is two letters:
1) color: R = red (it can look pink or crimson), G = green, W = white, N = there is no cup in that place, X = a cup of another color. Judge colors relative to the lighting: under warm light a white cup looks cream or yellowish, in shade it looks gray, and next to a red or green cup it can pick up a tint. Ignore the rim, which is white on every cup.
2) direction: D = the wide end is at the bottom (outline gets wider downward), U = the wide end is at the top (outline gets narrower downward). Compare the cup's width at its own top edge and its own bottom edge. The wide end also has a thick rolled rim.

Reply with only JSON. If you can see any stack of cups, report it, even when it is incomplete, far away, blurry, tilted, partly cut off or on a busy background: work out from the overall shape which row is which, and put N in places you find no cup. Only if the photo has no stacked cups at all: {"found":false}
Otherwise, with exactly 8 rows of 1, 1, 1, 3, 4, 5, 6, 7 entries: {"found":true,"rows":[["WD"],["WU"],["GD"],["RD","RD","RD"],...]}`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['found', 'rows'],
  properties: { found: { type: 'boolean' }, rows: { type: 'array', items: { type: 'array', items: { type: 'string', enum: [...'RGWNX'].flatMap(c => [c + 'D', c + 'U']) } } } },
};
const MAX_BYTES = 3.5 * 1024 * 1024;

async function grade(bytes, signal) {
  // 주소를 못박아 Netlify AI Gateway(Netlify 크레딧 차감)로 가지 않고 내 API 키만 쓰게 한다
  const client = new Anthropic({ apiKey: Netlify.env.get('ANTHROPIC_API_KEY'), baseURL: 'https://api.anthropic.com', timeout: 150_000 });
  const start = Date.now();
  const ask = (model, speed) => client.beta.messages.create({
    model,
    speed,
    max_tokens: 32000,
    output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(bytes).toString('base64') } },
      { type: 'text', text: PROMPT },
    ] }],
  }, { signal, maxRetries: speed === 'fast' ? 0 : 1 });
  // 가장 정확한 모델의 고속 모드로 먼저 묻고, 한도에 걸리거나 쓸 수 없는 계정이면 다음 것으로 묻는다
  const next = (model, speed) => e => {
    if (signal.aborted || e instanceof Anthropic.APIConnectionTimeoutError) throw e;
    console.warn('다음 모델로:', e.message);
    return ask(model, speed);
  };
  const message = await ask('claude-fable-5-2', 'fast').catch(next('claude-opus-5-5', 'fast')).catch(next('claude-opus-5-5', 'standard'));
  console.info(`채점 ${((Date.now() - start) / 1000).toFixed(1)}초, ${message.model} ${message.usage.speed}, 출력 ${message.usage.output_tokens}토큰`);
  if (message.stop_reason !== 'end_turn') throw new Error(`stop_reason: ${message.stop_reason}`);
  return JSON.parse(message.content.filter(b => b.type === 'text').map(b => b.text).join(''));
}

// 실패 원인 → 페이지의 ERROR 코드
function code(e) {
  console.error(e);
  if (e instanceof SyntaxError || /^stop_reason/.test(e.message)) return 'misread';
  if (e.status === 402 || /credit balance/i.test(e.message)) return 'no_credit';
  if (e.status === 429) return 'rate_limited';
  if (e.status === 400) return 'bad_photo';
  return 'server';
}

const fail = (error, status) => Response.json({ error }, { status });

export default async req => {
  // 이 페이지에서 보낸 요청만 받는다
  if (req.headers.get('origin')?.replace(/^https?:/, '') !== `//${new URL(req.url).host}`) return fail('server', 403);
  if (+req.headers.get('content-length') > MAX_BYTES) return fail('bad_photo', 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) return fail('bad_photo', 413);

  // 1분 동안 응답이 없으면 iPhone Safari가 연결을 끊는다. 채점하는 동안 공백을 흘려보내고 끝에 JSON을 붙인다
  const stop = new AbortController(), signal = AbortSignal.any([stop.signal, req.signal]), enc = new TextEncoder();
  let timer;
  return new Response(new ReadableStream({
    start(out) {
      out.enqueue(enc.encode(' '));
      timer = setInterval(() => out.enqueue(enc.encode(' ')), 5000);
      grade(bytes, signal).catch(e => signal.aborted ? null : { error: code(e) }).then(answer => {
        clearInterval(timer);
        if (signal.aborted) return;
        out.enqueue(enc.encode(JSON.stringify(answer)));
        out.close();
      });
    },
    cancel() { clearInterval(timer); stop.abort(); }, // 취소를 누르면 채점도 멈춰 요금을 아낀다
  }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
};
