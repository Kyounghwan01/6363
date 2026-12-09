// 컵 탑 자동 탐지 점검: node cup/test.js
const assert = require('assert'), html = require('fs').readFileSync(__dirname + '/index.html', 'utf8');
const src = html.match(/const ANS[\s\S]*?const mirrorAns.*/)[0] + html.match(/function findTower[\s\S]*?\n}\n/)[0];
const { findTower, cups } = new Function(src + 'return { findTower, cups }')();
const W = 270, H = 360, S = 30, RGB = { R: [200, 40, 40], G: [60, 145, 60], W: [235, 235, 230] };

function photo(list) {
  const data = new Uint8Array(W * H * 4).fill(120);
  for (const { u, v, a } of list)
    for (let y = -14; y <= 14; y++) for (let x = -12; x <= 12; x++)
      RGB[a].forEach((n, i) => data[((320 + (v - 5) * S + y) * W + Math.round(135 + u * S) + x) * 4 + i] = n);
  return { data, width: W, height: H };
}
const near = t => t && t.every(([x, y], i) => Math.hypot(x - [135, 45, 225][i], y - [80, 320, 320][i]) < S * .35);

assert(near(findTower(photo(cups))), '정답 탑');
assert(near(findTower(photo(cups.map(c => ({ ...c, u: -c.u }))))), '좌우 반전 탑');
assert(near(findTower(photo(cups.map((c, i) => i % 5 ? c : { ...c, a: c.a === 'R' ? 'G' : 'R' })))), '6개 틀린 탑');
assert.equal(findTower(photo([])) ?? null, null, '컵 없는 사진');
console.log('ok');
