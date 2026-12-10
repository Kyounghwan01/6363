// 조별 점수 저장소 (Netlify Function + Netlify Blobs). cup/rank.html이 쓴다. 시험: node cup/teams.test.js
// GET = 등수대로 정렬한 목록, POST = 한 조 저장, DELETE = 전체 초기화
import { Buffer } from 'node:buffer';
import { getStore } from '@netlify/blobs';

export const config = { path: '/api/teams', method: ['GET', 'POST', 'DELETE'] };

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const count = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

// 점수 = 정답 일치 − 관찰. 점수가 같으면 빨리 끝낸 조가 위, 시간까지 같으면 공동 등수
async function ranking(db) {
  const { blobs } = await db.list({ prefix: 'team/' });
  const teams = (await Promise.all(blobs.map(b => db.get(b.key, { type: 'json' })))).filter(Boolean)
    .map(t => ({ ...t, score: t.correct - t.seen }))
    .sort((a, b) => b.score - a.score || a.seconds - b.seconds || a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return teams.map(t => ({ ...t, rank: teams.findIndex(o => o.score === t.score && o.seconds === t.seconds) + 1 }));
}

export default async req => {
  const db = getStore({ name: 'cup', consistency: 'strong' });
  if (req.method === 'GET') return json(await ranking(db));

  // 바꾸는 요청은 이 페이지에서 보낸 것만 받는다
  if (req.headers.get('origin')?.replace(/^https?:/, '') !== `//${new URL(req.url).host}`) return json({ error: 'origin' }, 403);

  if (req.method === 'DELETE') {
    // 실수로 눌러도 되살릴 수 있게 지우기 전에 사본을 남긴다 (Netlify > Blobs > cup > backup/)
    const teams = await ranking(db);
    if (teams.length) await db.setJSON(`backup/${new Date().toISOString()}`, teams);
    const { blobs } = await db.list({ prefix: 'team/' });
    await Promise.all(blobs.map(b => db.delete(b.key)));
    return json([]);
  }

  const { name: raw, seconds, seen, correct, overwrite } = await req.json().catch(() => null) ?? {};
  const name = String(raw ?? '').normalize().trim().replace(/\s+/g, ' ');
  if (!name || name.length > 20 || !count(seconds, 86400) || !count(seen, 999) || !count(correct, 999)) return json({ error: 'invalid' }, 400);
  // 조마다 따로 저장해서 여러 조가 동시에 등록해도 서로 덮어쓰지 않는다
  const { modified } = await db.setJSON(`team/${Buffer.from(name).toString('hex')}`, { name, seconds, seen, correct }, overwrite === true ? {} : { onlyIfNew: true });
  return modified ? json(await ranking(db)) : json({ error: 'exists' }, 409);
};
