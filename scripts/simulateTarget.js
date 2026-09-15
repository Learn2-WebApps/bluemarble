/**
 * 지목 대상(예측 당하는 사람) 선정 규칙 검증용 시뮬레이터.
 *
 * Firestore·브라우저 없이 순수 JS 로만 통계를 뽑는다.
 * 실행: node scripts/simulateTarget.js
 *
 * 게임과 같은 함수(src/utils/pickTarget.js)를 그대로 불러 쓴다. 복사본을 두지 않는다.
 * 플레이어는 보기 쉽게 A, B, C ... 로 부른다.
 *
 * 비교하는 규칙
 *   현재      매 바퀴 모두 한 번씩 지목당함 + 예측자마다 다른 사람을 다 지목하기 전엔 재지목 없음 (게임 코드)
 *   개인만    예측자마다 다른 사람을 다 지목하기 전엔 재지목 없음 (바퀴 단위 보장 없음)
 *   직전만    예측자가 바로 지난번에 지목한 사람 1명만 제외
 *   이전      직전 미션의 대상 + 예측자와 서로 붙었던 상대를 둘 다 제외 (lastOpponent 방식)
 *   무작위    아무도 제외하지 않음
 *
 * 지표
 *   짝 재지목   예측자가 바로 지난번과 같은 사람을 또 지목한 비율. 현재 규칙은 0 이어야 한다.
 *               단 실제 보드의 3명은 예외: 쉬고 돌아온 사람이 순서를 맞추느라 한 번 다시 지목한다.
 *   개인 중복   각 예측자의 지목을 (인원수-1)개씩 끊었을 때, 그 안에 같은 사람이 두 번 나온 비율.
 *               현재 규칙은 0 이어야 한다. (= 모두를 한 번씩 지목한 뒤에야 재지목)
 *   바퀴 누락   모두가 미션을 한 번씩 한 바퀴 중, 한 번도 지목 안 된 사람이 있었던 바퀴의 비율.
 *               매 턴 미션이면 현재 규칙은 0 이어야 한다.
 *   짝 편차     예측자→대상 짝별 비율이 균등 기대치에서 가장 멀리 벗어난 정도
 *   지목 편차   한 사람이 지목당한 비율이 균등 기대치에서 가장 멀리 벗어난 정도
 *   연속 지목   직전 미션과 같은 사람이 (다른 예측자에게) 또 지목된 비율
 *
 * 지난 규칙들이 통과했다가 실제 플레이에서 문제가 된 이력
 *   이전    지목 편차·연속 지목·후보 0명만 보고 통과. 3명에서 후보가 매번 1명으로 고정되어
 *           같은 짝이 끝없이 반복됐다. 세 지표 모두 만점이라 드러나지 않았다.
 *   직전만  짝 재지목은 0 이지만 4명 이상에서 한 판 내내 한 번도 안 붙는 짝이 생겼다.
 *   개인만  한 바퀴 동안 한 번도 지목 안 되는 사람과 여러 번 지목되는 사람이 생겼다.
 * 그래서 짝 재지목·개인 중복·바퀴 누락을 핵심으로 본다.
 *
 * 진행 방식 두 가지
 *   매 턴 미션  모든 턴에 미션이 열린다고 가정 (차례는 (turnIndex+1) % n 순환)
 *   실제 보드   주사위로 말을 옮기고 카테고리 칸에서만 미션이 열린다.
 *               START·황금열쇠 칸은 미션 없이 차례만 넘긴다. (황금열쇠의 이동·쉬기 효과는 생략)
 */

import { pickTarget } from '../src/utils/pickTarget.js';
import { generateBoard, TOTAL_SPACES } from '../src/utils/boardData.js';

const LETTERS = 'ABCDEFGH';

// ---------------------------------------------------------------------------
// 1. 비교할 규칙들. 모두 (others, predictorId, state, random) => target
//    state.history[X] = X 가 지목한 사람들 (순서대로)
// ---------------------------------------------------------------------------

const RULES = {
  현재: (others, X, s, random) => {
    const { target, cycle, round } = pickTarget(
      s.roster, X, { cycles: s.cycle, round: s.round, lastTargetId: s.lastTargetId }, random
    );
    s.cycle[X] = cycle;
    s.round = round;
    return target;
  },

  개인만: (others, X, s, random) => {
    const myCycle = s.cycle[X] || [];
    const done = new Set(myCycle);
    let candidates = others.filter((p) => !done.has(p.id));
    let base = myCycle;
    if (candidates.length === 0) {
      base = [];
      const filtered = others.filter((p) => p.id !== myCycle[myCycle.length - 1]);
      candidates = filtered.length > 0 ? filtered : others;
    }
    const target = candidates[Math.floor(random() * candidates.length)];
    s.cycle[X] = [...base, target.id];
    return target;
  },

  직전만: (others, X, s, random) => {
    const lastId = (s.history[X] || []).slice(-1)[0];
    const filtered = others.filter((p) => p.id !== lastId);
    const candidates = filtered.length > 0 ? filtered : others;
    return candidates[Math.floor(random() * candidates.length)];
  },

  이전: (others, X, s, random) => {
    const lastTargetId = s.lastTargetId;
    const lastOpponentId = s.lastOpponent[X] || null;
    let candidates = others;
    if (lastTargetId || lastOpponentId) {
      const strict = others.filter((p) => p.id !== lastTargetId && p.id !== lastOpponentId);
      if (strict.length > 0) candidates = strict;
      else {
        const relaxed = others.filter((p) => p.id !== lastTargetId);
        if (relaxed.length > 0) candidates = relaxed;
      }
    }
    return candidates[Math.floor(random() * candidates.length)];
  },

  무작위: (others, X, s, random) => others[Math.floor(random() * others.length)],
};

// ---------------------------------------------------------------------------
// 2. 시뮬레이션
// ---------------------------------------------------------------------------

// 실행할 때마다 같은 결과가 나오도록 시드 고정 난수를 쓴다.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOARD = generateBoard();
const TURNS_PER_PLAYER = 20000; // 인원수 × 20000 턴

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({ id: LETTERS[i] }));
}

// 미션 turns 번을 돌리고 { predictor, target } 목록을 돌려준다.
function play(n, ruleKey, random, turns, realBoard) {
  const players = makePlayers(n);
  const s = { roster: players, lastTargetId: null, lastOpponent: {}, history: {}, cycle: {}, round: null };
  const position = Object.fromEntries(players.map((p) => [p.id, 0]));
  const log = [];

  for (let t = 0; t < turns; t++) {
    const X = players[t % n].id;

    if (realBoard) {
      position[X] = (position[X] + 1 + Math.floor(random() * 6)) % TOTAL_SPACES;
      if (BOARD[position[X]].type !== 'category') continue;
    }

    const T = RULES[ruleKey](players.filter((p) => p.id !== X), X, s, random).id;
    log.push({ predictor: X, target: T, turn: t });

    (s.history[X] = s.history[X] || []).push(T);
    s.lastTargetId = T;
    s.lastOpponent[X] = T;
    s.lastOpponent[T] = X;
  }
  return { players, log, history: s.history };
}

function measure(n, ruleKey, seed, realBoard) {
  const { players, log, history } = play(n, ruleKey, mulberry32(seed), n * TURNS_PER_PLAYER, realBoard);
  const missions = log.length;

  let consecutive = 0;
  const pairCount = {};
  const targetCount = Object.fromEntries(players.map((p) => [p.id, 0]));
  log.forEach(({ predictor, target }, i) => {
    if (i > 0 && log[i - 1].target === target) consecutive++;
    pairCount[predictor + target] = (pairCount[predictor + target] || 0) + 1;
    targetCount[target]++;
  });

  let withHistory = 0, samePair = 0, blocks = 0, dupBlocks = 0;
  players.forEach(({ id }) => {
    const seq = history[id] || [];
    for (let i = 1; i < seq.length; i++) {
      withHistory++;
      if (seq[i] === seq[i - 1]) samePair++;
    }
    for (let i = 0; i + (n - 1) <= seq.length; i += n - 1) {
      blocks++;
      if (new Set(seq.slice(i, i + n - 1)).size < n - 1) dupBlocks++;
    }
  });

  // 바퀴(차례 n번) 단위로 묶어서, 모두가 미션을 한 바퀴에 대해 지목 누락을 센다.
  const passes = new Map();
  log.forEach((m) => {
    const k = Math.floor(m.turn / n);
    if (!passes.has(k)) passes.set(k, []);
    passes.get(k).push(m);
  });
  let fullPasses = 0, missedPasses = 0;
  passes.forEach((ms) => {
    if (ms.length < n) return;
    fullPasses++;
    if (new Set(ms.map((m) => m.target)).size < n) missedPasses++;
  });

  const pairKeys = [];
  players.forEach((a) => players.forEach((b) => { if (a !== b) pairKeys.push(a.id + b.id); }));
  const spread = (values, expected) =>
    Math.max(...values.map((v) => Math.abs(v / missions - expected))) * 100;

  return {
    samePair: (samePair / withHistory) * 100,
    dupBlocks: (dupBlocks / blocks) * 100,
    missedPasses: (missedPasses / fullPasses) * 100,
    pairSpread: spread(pairKeys.map((k) => pairCount[k] || 0), 1 / pairKeys.length),
    targetSpread: spread(Object.values(targetCount), 1 / n),
    consecutive: (consecutive / missions) * 100,
  };
}

// ---------------------------------------------------------------------------
// 3. 출력
// ---------------------------------------------------------------------------

const f = (v) => v.toFixed(1).padStart(5) + '%';
const fp = (v) => ('+-' + v.toFixed(2)).padStart(6) + '%p';

for (const realBoard of [false, true]) {
  console.log('');
  console.log(`########## ${realBoard ? '실제 보드' : '매 턴 미션'} (인원수 x ${TURNS_PER_PLAYER}턴, 시드 고정) ##########`);
  console.log('');
  console.log('  인원  규칙     짝 재지목  개인 중복  바퀴 누락    짝 편차   지목 편차  연속 지목');
  for (let n = 3; n <= 8; n++) {
    Object.keys(RULES).forEach((ruleKey, i) => {
      const r = measure(n, ruleKey, 12345 + n, realBoard);
      console.log(
        '  ' + (i === 0 ? `${n}명` : '').padEnd(5) + ' ' + ruleKey.padEnd(5) +
        f(r.samePair).padStart(9) + f(r.dupBlocks).padStart(10) + f(r.missedPasses).padStart(10) +
        fp(r.pairSpread).padStart(11) + fp(r.targetSpread).padStart(11) + f(r.consecutive).padStart(10)
      );
    });
    console.log('');
  }
}

// 사람이 눈으로 확인할 수 있게 현재 규칙으로 한 판씩 찍어 본다. (매 턴 미션, 인원수만큼 바퀴)
console.log('########## 현재 규칙 샘플 한 판 (매 턴 미션) ##########');
for (let n = 3; n <= 6; n++) {
  const rounds = Math.max(4, n);
  const { players, log, history } = play(n, '현재', mulberry32(2026 + n), n * rounds, false);
  console.log('');
  console.log(`=== ${n}명 (${rounds}바퀴) ===`);
  for (let r = 0; r < rounds; r++) {
    const ms = log.slice(r * n, r * n + n);
    const hit = new Set(ms.map((m) => m.target));
    const missed = players.map((p) => p.id).filter((id) => !hit.has(id));
    console.log(
      `  ${String(r + 1).padStart(2)}바퀴: ` + ms.map((m) => `${m.predictor}→${m.target}`).join('  ') +
      `   ${missed.length ? '안 걸린 사람 ' + missed.join(',') : '모두 1번씩'}`
    );
  }
  console.log('  사람별 (| 는 모두를 한 번씩 지목한 경계):');
  players.forEach(({ id }) => {
    const seq = history[id];
    const chunks = [];
    for (let i = 0; i < seq.length; i += n - 1) chunks.push(seq.slice(i, i + n - 1).join(' '));
    console.log(`    ${id}: ${chunks.join(' | ')}`);
  });
}
console.log('');

// 3명 실제 보드: 누가 황금열쇠·START 에 걸려 쉰 뒤 순서를 어떻게 맞추는지 본다.
console.log('########## 현재 규칙 3명 실제 보드 샘플 (— = 미션 없음, ! = 순서 맞추려고 지난번과 같은 사람 재지목) ##########');
{
  const random = mulberry32(11);
  const players = makePlayers(3);
  const s = { cycles: {}, round: null, lastTargetId: null };
  const position = { A: 0, B: 0, C: 0 };
  const lastOf = {};
  console.log('');
  for (let r = 0; r < 8; r++) {
    const line = [];
    const hit = new Set();
    players.forEach(({ id: X }) => {
      position[X] = (position[X] + 1 + Math.floor(random() * 6)) % TOTAL_SPACES;
      if (BOARD[position[X]].type !== 'category') { line.push(`${X}—  `); return; }
      const res = pickTarget(players, X, s, random);
      const T = res.target.id;
      line.push(`${X}→${T}${lastOf[X] === T ? '!' : ' '}`);
      lastOf[X] = T;
      hit.add(T);
      s.cycles[X] = res.cycle; s.round = res.round; s.lastTargetId = T;
    });
    const missed = players.map((p) => p.id).filter((id) => !hit.has(id));
    console.log(`  ${r + 1}바퀴: ${line.join('  ')}   ${missed.length ? '안 걸린 사람 ' + missed.join(',') : '모두 1번씩'}`);
  }
}
console.log('');

// 경계 상황 확인
const check = (label, ok) => console.log(`[${ok ? '통과' : '실패'}] ${label}`);
const ofIds = (...ids) => ids.map((id) => ({ id }));
{
  // 2명: 상대가 1명뿐이면 매번 그 1명
  const roster = ofIds('A', 'B');
  const s = { cycles: {}, round: null, lastTargetId: null };
  let ok = true;
  for (let i = 0; i < 6; i++) {
    const X = i % 2 === 0 ? 'A' : 'B';
    const r = pickTarget(roster, X, s);
    ok = ok && r.target.id === (X === 'A' ? 'B' : 'A');
    s.cycles[X] = r.cycle; s.round = r.round; s.lastTargetId = r.target.id;
  }
  check('2명: 상대가 1명뿐이면 매번 그 1명을 지목', ok);
}
check('1명: 상대가 아무도 없으면 target 은 null', pickTarget(ofIds('A'), 'A', {}).target === null);
{
  // 이번에 지목했던 D 가 나가도, 남은 사람 중 아직 안 지목한 C 가 뽑혀야 한다
  const r = pickTarget(ofIds('A', 'B', 'C'), 'A', { cycles: { A: ['D', 'B'] } });
  check('중간에 나간 사람이 기록에 남아 있어도 남은 사람 기준으로 계산', r.target.id === 'C');
}
{
  // 다른 사람을 다 지목한 뒤 첫 지목에서 바로 전 사람(D)은 빠져야 한다
  let ok = true;
  for (let i = 0; i < 200; i++) {
    const r = pickTarget(ofIds('A', 'B', 'C', 'D'), 'A', { cycles: { A: ['B', 'C', 'D'] } }, mulberry32(i));
    ok = ok && r.target.id !== 'D' && r.cycle.length === 1;
  }
  check('모두 지목한 뒤 첫 지목에서 바로 전 사람은 제외하고 기록을 새로 시작', ok);
}
{
  // 4명, A→B, B→C 다음 C 차례. C 가 A 를 고르면 D 에게 남는 건 D 자신뿐이다.
  // 그런 상황을 미리 피해서 C 는 반드시 D 를 골라야 한다.
  let ok = true;
  for (let i = 0; i < 200; i++) {
    const r = pickTarget(ofIds('A', 'B', 'C', 'D'), 'C', {
      cycles: { A: ['B'], B: ['C'] }, round: { lastSeat: 1, targeted: ['B', 'C'] }, lastTargetId: 'C',
    }, mulberry32(i));
    ok = ok && r.target.id === 'D';
  }
  check('마지막 사람이 자기 자신밖에 못 고르는 상황을 미리 피한다', ok);
}
{
  // 4명, 지난 바퀴 마지막이 D(차례 3)였고 이번엔 B(차례 1)가 첫 예측이다. (A 는 황금열쇠라 미션 없음)
  // 차례가 앞으로 돌아왔으니 새 바퀴다. 지난 바퀴에 지목당했던 사람도 다시 후보가 된다.
  const r = pickTarget(ofIds('A', 'B', 'C', 'D'), 'B', {
    cycles: {}, round: { lastSeat: 3, targeted: ['A', 'C', 'D'] }, lastTargetId: 'D',
  });
  check('차례가 앞으로 돌아오면 새 바퀴를 연다', r.round.targeted.length === 1 && r.round.lastSeat === 1);
}
{
  // 3명: 1바퀴 A→C B→A C→B, 2바퀴 A→B B→C C쉼. 3바퀴에서 A·B 는 번갈아 규칙대로 가고
  // 쉬었던 C 가 B 를 한 번 더 지목해서 모두 1번씩을 맞춰야 한다.
  const roster = ofIds('A', 'B', 'C');
  let ok = true;
  for (let i = 0; i < 100; i++) {
    const random = mulberry32(i);
    const s = {
      cycles: { A: ['C', 'B'], B: ['A', 'C'], C: ['B'] },
      round: { lastSeat: 1, targeted: ['B', 'C'] },
      lastTargetId: 'C',
    };
    const picks = [];
    ['A', 'B', 'C'].forEach((X) => {
      const res = pickTarget(roster, X, s, random);
      picks.push(`${X}${res.target.id}`);
      s.cycles[X] = res.cycle; s.round = res.round; s.lastTargetId = res.target.id;
    });
    // 그다음 바퀴는 셋 다 번갈아 규칙대로 가면서 모두 1번씩이어야 한다.
    ['A', 'B', 'C'].forEach((X) => {
      const res = pickTarget(roster, X, s, random);
      picks.push(`${X}${res.target.id}`);
      s.cycles[X] = res.cycle; s.round = res.round; s.lastTargetId = res.target.id;
    });
    ok = ok && picks.join(' ') === 'AC BA CB AB BC CA';
  }
  check('3명: 쉬고 돌아온 사람만 한 번 같은 사람을 다시 지목하고, 다음 바퀴부터 번갈아 지목으로 복귀', ok);
}
{
  // 매 턴 미션이면(아무도 안 쉬면) 3명이라도 재지목이 한 번도 없어야 한다.
  const r = measure(3, '현재', 777, false);
  check('3명: 아무도 안 쉬면 같은 사람 재지목 0회', r.samePair === 0 && r.missedPasses === 0);
}
