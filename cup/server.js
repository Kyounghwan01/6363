// 컵 채점 서버 (Deno Deploy). 채점 페이지를 보여 주고, 받은 사진을 Claude API로 채점한다.
// 비밀 환경변수 ANTHROPIC_API_KEY 필요. 시험: deno test -A cup/server_test.js
import Anthropic from 'npm:@anthropic-ai/sdk@1';

const html = Deno.readTextFileSync(new URL('claude.html', import.meta.url));
// 지시문은 페이지에 있는 것 하나만 쓴다. 브라우저에서 받으면 아무 질문이나 보내는 데 악용될 수 있어 서버가 직접 읽는다
const PROMPT = html.match(/const PROMPT = `([^`]+)`;/)[1];
const CUP = [...'RGWNX'].flatMap(c => [c + 'D', c + 'U']);
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['found', 'rows'],
  properties: { found: { type: 'boolean' }, rows: { type: 'array', items: { type: 'array', items: { type: 'string', enum: CUP } } } },
};
const MAX_BYTES = 3.5 * 1024 * 1024;
// ponytail: 서버 한 대 기준 시간당 횟수 제한. 진짜 안전장치는 Console에서 자동 충전을 꺼 두는 것
const MAX_PER_HOUR = 100;
let recent = [];

async function grade(bytes, signal) {
  const message = await new Anthropic({ timeout: 150_000, maxRetries: 1 }).beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: bytes.toBase64() } },
      { type: 'text', text: PROMPT },
    ] }],
  }, { signal });
  if (message.stop_reason !== 'end_turn') throw new Error(`stop_reason: ${message.stop_reason}`);
  return JSON.parse(message.content.filter(b => b.type === 'text').map(b => b.text).join(''));
}

// 실패 원인 → 페이지의 ERROR 코드
function code(e) {
  console.error(e);
  if (!(e instanceof Anthropic.APIError)) return 'misread';
  if (e.status === 402 || /credit balance/i.test(e.message)) return 'no_credit';
  if (e.status === 429) return 'rate_limited';
  if (e.status === 400) return 'bad_photo';
  return 'server';
}

const fail = (error, status) => Response.json({ error }, { status });

export async function handle(req) {
  const url = new URL(req.url);
  if (url.pathname === '/' && req.method === 'GET') return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  if (url.pathname !== '/grade' || req.method !== 'POST') return new Response('없는 주소예요.', { status: 404 });
  // 이 페이지에서 보낸 요청만 받는다
  if (req.headers.get('origin')?.replace(/^https?:/, '') !== `//${url.host}`) return fail('server', 403);
  if (+req.headers.get('content-length') > MAX_BYTES) return fail('bad_photo', 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) return fail('bad_photo', 413);
  recent = recent.filter(t => t > Date.now() - 3600_000);
  if (recent.length >= MAX_PER_HOUR) return fail('rate_limited', 429);
  recent.push(Date.now());

  // 1분 동안 응답이 없으면 iPhone Safari가 연결을 끊는다. 채점하는 동안 공백을 흘려보내고 끝에 JSON을 붙인다
  const stop = new AbortController(), enc = new TextEncoder();
  let timer;
  return new Response(new ReadableStream({
    start(out) {
      timer = setInterval(() => out.enqueue(enc.encode(' ')), 5000);
      grade(bytes, stop.signal).catch(e => stop.signal.aborted ? null : { error: code(e) }).then(answer => {
        clearInterval(timer);
        if (stop.signal.aborted) return;
        out.enqueue(enc.encode(JSON.stringify(answer)));
        out.close();
      });
    },
    cancel() { clearInterval(timer); stop.abort(); }, // 취소를 누르면 채점도 멈춰 요금을 아낀다
  }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

if (import.meta.main) Deno.serve(handle);
