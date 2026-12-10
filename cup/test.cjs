// 컵 탑 자동 탐지 점검: node cup/test.cjs
const assert = require('assert'), html = require('fs').readFileSync(__dirname + '/index.html', 'utf8');
const src = html.match(/const ANS[\s\S]*?const mirrorAns.*/)[0] + '\n' + html.match(/\/\/ 자세 p[\s\S]*?function findTower[\s\S]*?\n}\n/)[0];
const { findTower, readCups, readFlips, cups, FLIPPED } = new Function(src + 'return { findTower, readCups, readFlips, cups, FLIPPED }')();
const W = 270, H = 360, S = 30, RGB = { R: [200, 40, 40], G: [60, 145, 60], W: [235, 235, 230] };

function photo(list, light = [1, 1, 1], flips = FLIPPED) {
  const data = new Uint8Array(W * H * 4).fill(120);
  list.forEach(({ u, v, a }, n) => {
    for (let y = -14; y <= 14; y++) for (let x = -14; x <= 14; x++) if (Math.abs(x) <= 12 + (flips.includes(n) ? -y : y) / 6)
      RGB[a].forEach((n, i) => data[((320 + (v - 5) * S + y) * W + Math.round(135 + u * S) + x) * 4 + i] = n * light[i]);
  });
  return { data, width: W, height: H };
}
const near = p => p && [135, 80, 45, 320, 225, 320].every((a, i) => Math.abs(a - p[i]) < S * .35);

assert(near(findTower(photo(cups))), '정답 탑');
assert(near(findTower(photo(cups.map(c => ({ ...c, u: -c.u }))))), '좌우 반전 탑');
assert(near(findTower(photo(cups.map((c, i) => i % 5 ? c : { ...c, a: c.a === 'R' ? 'G' : 'R' })))), '6개 틀린 탑');
const warm = photo(cups, [1, .85, .5]), pose = findTower(warm);
assert(near(pose), '노란 조명');
assert.equal(readCups(warm, pose).det.join(''), cups.map(c => c.a).join(''), '노란 조명 색');
for (const f of [[1], [], [1, 6, 20]]) {
  const shot = photo(cups, [1, 1, 1], f), p = findTower(shot);
  assert.deepEqual(readFlips(shot, p, readCups(shot, p).det).flatMap((b, i) => b ? [i] : []), f, '뒤집힌 컵 ' + f);
}
assert.equal(findTower(photo([])) ?? null, null, '컵 없는 사진');
console.log('ok');
