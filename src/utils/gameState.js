// 방 하나의 게임 진행 상태(gameState/state 문서) 초기값.
// 참가자가 처음 입장할 때(GameBoard)와 강사가 게임을 시작·재시작할 때(AdminDashboard)
// 같은 초기값을 쓰도록 이 한 곳에서만 만든다.
export function createInitialGameState(playerIds) {
  return {
    turnIndex: 0,
    diceState: { isRolling: false, face: 1, triggeredAt: null },
    missionState: { isOpen: false, activePlayerId: null, targetPlayerId: null, data: null, spaceId: null, prediction: null, actualAnswer: null, isResolved: false },
    goldenKeyState: { isOpen: false, card: null, activePlayerId: null },
    goldenKeyMoveAnim: null,
    landOwnership: {},
    globalUsedMissions: {},
    targetUsedMissions: {},
    targetCycle: {},
    targetRound: null,
    skipTurns: {},
    playerPositions: Object.fromEntries(playerIds.map((id) => [id, 0]))
  };
}

// 방 전체의 깃발 개수. landOwnership 은 { 칸번호: { playerId: 개수 } } 모양이다.
export const countFlags = (landOwnership) =>
  Object.values(landOwnership || {})
    .flatMap((owners) => Object.values(owners))
    .reduce((sum, n) => sum + n, 0);
