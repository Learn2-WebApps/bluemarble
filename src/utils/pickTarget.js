// 미션 지목 대상(예측 당하는 사람)을 고른다.
// 게임(GameBoard)과 검증 스크립트(scripts/simulateTarget.js)가 이 함수를 같이 쓴다.
//
// 목표 (매 턴 미션이 열리면 아래가 항상 정확히 지켜진다)
//   1. 한 바퀴(모두가 한 번씩 차례를 도는 동안) 안에서 모두가 정확히 한 번씩 지목당한다.
//   2. 예측자마다 다른 사람을 한 번씩 다 지목하기 전에는 같은 사람을 다시 지목하지 않는다.
//      (인원수-1)바퀴를 돌면 모두가 다른 모든 사람을 정확히 한 번씩 지목한 상태가 된다.
//   3. 같은 예측자→대상 짝이 연달아 붙지 않는다. (새로 한 바퀴 돌 때 바로 전 사람을 뺀다)
//   4. 가능하면 바로 앞 미션에서 지목당한 사람은 피한다. (바퀴 경계에서만 의미가 있다)
//   이 안에서 고를 수 있는 사람들 중에서는 무작위다.
//   3명이면 지목할 사람이 2명뿐이라 두 사람을 번갈아 지목하게 된다.
//
// 1 을 지키려면 지금 고르는 사람뿐 아니라 이번 바퀴에 아직 차례가 안 온 사람들도
// 겹치지 않게 짝지을 수 있어야 한다. 그래서 후보마다 "이 사람을 고르면 뒤에 남은 사람들을
// 모두 짝지을 수 있는가" 를 확인하고, 가능한 후보 중에서만 고른다.
//
// 황금열쇠 칸처럼 미션 없이 차례가 지나가면 그 바퀴에는 지목을 못 받는 사람이 생긴다.
// 4명 이상은 그 뒤에도 2·3 을 먼저 지키고 1 은 가능한 만큼만 지킨다.
//
// 3명은 예외다. 각자 두 사람을 번갈아 지목하므로 한 사람이 쉬면 그 사람만 순서가 한 칸
// 어긋나고, 그 뒤로는 매 바퀴 누군가 두 번·누군가 0번 지목당하는 상태가 계속된다.
//   예) 1바퀴 A→C B→A C→B / 2바퀴 A→B B→C C쉼 / 3바퀴 A→C B→A C→A (A 2번, B 0번) ...
// 그래서 3명일 때 1 을 지킬 수 없으면, 한 사람이 한 번만 지난번과 같은 사람을 다시 지목해서
// 순서를 맞춘다. (위 예의 3바퀴에서 C→B) 누가 다시 지목할지는 바퀴를 채우는 데 규칙을
// 어기는 사람 수가 가장 적은 쪽으로 정한다. 순서가 어긋난 건 쉰 사람뿐이므로 보통 그 사람이다.
//
//   roster      : 차례 순서대로 정렬된 전체 플레이어 배열 ({ id } 필수, 중복 없음, 예측자 포함)
//   predictorId : 이번 예측자 id
//   state       : Firestore 에 저장해 둔 기록. 없는 필드는 빈 값으로 본다.
//     cycles       { 플레이어id: [2번 기준으로 그 사람이 이번에 지목한 id, ...] }
//     round        { lastSeat: 이번 바퀴 마지막 예측자의 차례 번호, targeted: [이번 바퀴에 지목당한 id] }
//     lastTargetId 바로 앞 미션에서 지목당한 사람 id
//   random      : 0 이상 1 미만 난수 함수. 시뮬레이터가 시드 고정용으로 넘긴다.
//
// 반환: { target, cycle, round }
//   cycle 은 예측자의 새 기록(state.cycles[predictorId] 자리에 저장), round 는 새 바퀴 기록이다.

// 예측자가 목표 2·3 에 따라 지목할 수 있는 사람들
function allowedTargets(pid, everyone, cycles) {
  const others = everyone.filter((id) => id !== pid);
  const cycle = cycles[pid] || [];
  const done = new Set(cycle);
  const fresh = others.filter((id) => !done.has(id));
  if (fresh.length > 0) return { ids: fresh, newCycle: false };

  // 다른 사람을 다 지목했다. 새로 시작하되 바로 전 사람은 뺀다. (2인 방이면 그 1명)
  const lastId = cycle[cycle.length - 1];
  const rest = others.filter((id) => id !== lastId);
  return { ids: rest.length > 0 ? rest : others, newCycle: true };
}

// 예측자들을 서로 다른 대상에 하나씩 짝지을 수 있는지 (이분 매칭)
function canMatchAll(predictorIds, allowedMap, targetIds) {
  const targetSet = new Set(targetIds);
  const owner = new Map(); // targetId -> predictorId
  const tryAssign = (pid, visited) => {
    for (const tid of allowedMap[pid]) {
      if (!targetSet.has(tid) || visited.has(tid)) continue;
      visited.add(tid);
      if (!owner.has(tid) || tryAssign(owner.get(tid), visited)) {
        owner.set(tid, pid);
        return true;
      }
    }
    return false;
  };
  return predictorIds.every((pid) => tryAssign(pid, new Set()));
}

// 남은 예측자들이 서로 다른 대상을 하나씩 고를 때, 목표 2·3 을 어기는 사람 수의 최솟값.
// 아무렇게나 골라도 짝이 안 맞으면 Infinity. 3명 방에서만 쓰므로 전부 따져 봐도 가볍다.
function minRuleBreaks(predictorIds, allowedMap, targetIds) {
  if (predictorIds.length === 0) return 0;
  const [pid, ...rest] = predictorIds;
  let best = Infinity;
  targetIds.forEach((tid) => {
    if (tid === pid) return;
    const cost = (allowedMap[pid].includes(tid) ? 0 : 1) +
      minRuleBreaks(rest, allowedMap, targetIds.filter((t) => t !== tid));
    best = Math.min(best, cost);
  });
  return best;
}

export function pickTarget(roster, predictorId, state = {}, random = Math.random) {
  const cycles = state.cycles || {};
  const myCycle = cycles[predictorId] || [];
  const everyone = roster.map((p) => p.id);
  const seat = everyone.indexOf(predictorId);
  const emptyRound = { lastSeat: seat, targeted: [] };
  if (everyone.length < 2 || seat < 0) return { target: null, cycle: myCycle, round: emptyRound };

  // 차례가 앞으로 되돌아왔으면(한 바퀴를 다 돌았으면) 새 바퀴를 연다.
  // 한 번 더 굴리기처럼 같은 사람이 다시 예측해도 새 바퀴로 본다.
  const prevRound = state.round;
  const round = prevRound && typeof prevRound.lastSeat === 'number' && seat > prevRound.lastSeat
    ? prevRound
    : emptyRound;

  const mine = allowedTargets(predictorId, everyone, cycles);
  const targeted = new Set(round.targeted);
  const untargeted = everyone.filter((id) => !targeted.has(id));

  // 이번 바퀴에 아직 차례가 안 온 사람들(차례 순서상 뒤)과, 그 사람들이 지목할 수 있는 사람들
  const waiting = everyone.slice(seat + 1);
  const allowedMap = {};
  waiting.forEach((id) => { allowedMap[id] = allowedTargets(id, everyone, cycles).ids; });

  const notYet = mine.ids.filter((id) => !targeted.has(id));
  const keepsRound = notYet.filter((id) =>
    canMatchAll(waiting, allowedMap, untargeted.filter((t) => t !== id))
  );

  // 목표 1 을 끝까지 지킬 수 있는 후보 > (3명) 순서 맞추기 > 이번 바퀴에 아직 안 걸린 후보 > 목표 2·3 만 지키는 후보
  let candidates = keepsRound.length > 0 ? keepsRound : [];

  if (candidates.length === 0 && everyone.length === 3) {
    // 3명: 규칙을 어기는 사람 수가 가장 적게 바퀴를 채우는 후보. 같으면 내가 안 어기는 쪽.
    const scored = untargeted
      .filter((id) => id !== predictorId)
      .map((id) => ({
        id,
        mineBreaks: mine.ids.includes(id) ? 0 : 1,
        cost: (mine.ids.includes(id) ? 0 : 1) +
          minRuleBreaks(waiting, allowedMap, untargeted.filter((t) => t !== id)),
      }))
      .filter((c) => c.cost !== Infinity);
    if (scored.length > 0) {
      const minCost = Math.min(...scored.map((c) => c.cost));
      const cheapest = scored.filter((c) => c.cost === minCost);
      const minMine = Math.min(...cheapest.map((c) => c.mineBreaks));
      candidates = cheapest.filter((c) => c.mineBreaks === minMine).map((c) => c.id);
    }
  }

  if (candidates.length === 0) candidates = notYet.length > 0 ? notYet : mine.ids;

  // 목표 4: 다른 후보가 있으면 바로 앞 미션에서 지목당한 사람은 뺀다.
  const avoidJust = candidates.filter((id) => id !== state.lastTargetId);
  if (avoidJust.length > 0) candidates = avoidJust;

  const targetId = candidates[Math.floor(random() * candidates.length)];
  // 순서를 맞추느라 지난번과 같은 사람을 다시 골랐으면, 이 지목부터 새로 센다.
  // (3명이면 다음엔 나머지 한 사람을 지목하게 되어 번갈아 지목이 이어진다)
  const followedRule = mine.ids.includes(targetId);
  return {
    target: roster.find((p) => p.id === targetId),
    cycle: !followedRule || mine.newCycle ? [targetId] : [...myCycle, targetId],
    round: { lastSeat: seat, targeted: [...round.targeted, targetId] },
  };
}
