import React, { useState, useEffect, useRef } from 'react';
import { db } from '../firebase';
import { doc, getDoc, setDoc, onSnapshot, collection, getDocs, updateDoc, runTransaction } from 'firebase/firestore';
import SpaceBackground from '../components/SpaceBackground';
import BoardSpace from '../components/BoardSpace';
import Dice from '../components/Dice';
import MissionModal from '../components/MissionModal';
import GroupMissionModal from '../components/GroupMissionModal';
import GoldenKeyModal from '../components/GoldenKeyModal';
import StealSelectionModal from '../components/StealSelectionModal';
import ResultScreen from '../components/ResultScreen';
import { generateBoard } from '../utils/boardData';
import { pickTarget } from '../utils/pickTarget';
import { createInitialGameState } from '../utils/gameState';
import { missions } from '../data/missions';
import { goldenKeys } from '../data/goldenKeys';

// 다음 차례를 계산한다. 넘어간 자리의 주인이 "한 턴 쉬기" 상태면 그 쉬기를 1회 소모하고
// 다시 다음 사람으로 넘긴다. 턴을 넘기는 지점이 여러 군데라 계산을 이 한 곳으로 모았다.
// 반환한 { turnIndex, skipTurns } 를 그대로 updateDoc 에 실어 보내면 된다.
//   currentTurnIndex : 지금 차례인 사람의 인덱스
//   roster           : joinedAt 순으로 정렬된 플레이어 배열
//   skipMap          : { playerId: 남은 쉬기 횟수 }. 없으면 {} 로 본다.
// 그룹 모드 전용. 미션이 열린 뒤 전원이 답을 낼 때까지 주는 시간. 1:1 모드에는 제한이 없다. 전체 제한 시간 안에 포함되며
// 타이머를 멈추지 않는다. 한 명이 이탈해도 턴이 영영 멈추지 않게 하는 안전장치이기도 하다.
const MISSION_LIMIT_MS = 60 * 1000;

function computeNextTurn(currentTurnIndex, roster, skipMap) {
  const total = roster ? roster.length : 0;
  if (total === 0) return { turnIndex: 0, skipTurns: { ...(skipMap || {}) } };

  const remaining = { ...(skipMap || {}) };
  let next = ((currentTurnIndex || 0) + 1) % total;

  // 전원이 쉬기 상태인 극단적인 경우에도 멈추도록 최대 인원수만큼만 돈다.
  for (let i = 0; i < total; i++) {
    const candidate = roster[next];
    const left = candidate ? remaining[candidate.id] || 0 : 0;
    if (left <= 0) break;
    // 쉬기는 1회성이다. 소모하고 남은 값이 없으면 키 자체를 지운다.
    if (left <= 1) delete remaining[candidate.id];
    else remaining[candidate.id] = left - 1;
    next = (next + 1) % total;
  }

  return { turnIndex: next, skipTurns: remaining };
}

export default function GameBoard({ sessionData, onBack, onHome }) {
  const { code, roomId, playerId, nickname } = sessionData;
  const [board, setBoard] = useState([]);
  const [players, setPlayers] = useState([]);
  const [gameState, setGameState] = useState(null);
  const [sessionInfo, setSessionInfo] = useState(null);
  const [isGameOver, setIsGameOver] = useState(false);
  const [landOwnership, setLandOwnership] = useState({});
  const [timeLeft, setTimeLeft] = useState(600);
  const [stealState, setStealState] = useState({ isOpen: false, othersLands: [] });
  const boardRef = useRef([]);
  const lastDiceTrigger = useRef(null);
  const lastKeyTrigger = useRef(null);
  const isRollingRef = useRef(false);
  const resolvingMissionRef = useRef(null);
  // 결과 화면을 띄운 판의 시작 시각. 강사가 다시 시작하면 값이 달라져 새 판임을 안다.
  const endedRoundRef = useRef(null);
  // 진행 방식. 애니메이션 콜백 안에서도 최신 값을 읽어야 해서 ref 로 둔다.
  const modeRef = useRef('duo');

  const gameStateRef = doc(db, 'sessions', code, 'rooms', roomId, 'gameState', 'state');

  useEffect(() => {
    const newBoard = generateBoard();
    setBoard(newBoard);
    boardRef.current = newBoard;
  }, []);

  // Subscribe to Session Info for Timer
  useEffect(() => {
    if (!code) return;
    const unsub = onSnapshot(doc(db, 'sessions', code), (docSnap) => {
      if (docSnap.exists()) setSessionInfo(docSnap.data());
    });
    return () => unsub();
  }, [code]);

  // 모드는 강사가 세션 단위로 정한다. 값이 없는 예전 세션은 1:1 이다.
  const mode = sessionInfo?.mode ?? 'duo';
  const isGroupMode = mode === 'group';
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  // Timer logic & Admin End Game Check
  useEffect(() => {
    // 결과 화면에 머물러 있던 참가자도 강사가 다시 시작하면 새 판으로 넘어간다.
    if (isGameOver && sessionInfo?.status === 'playing' && sessionInfo.startedAt !== endedRoundRef.current) {
      setIsGameOver(false);
      return;
    }

    if (sessionInfo?.status === 'ended' && !isGameOver) {
      endedRoundRef.current = sessionInfo.startedAt ?? null;
      setIsGameOver(true);
      setTimeLeft(0);
      return;
    }

    if (!sessionInfo?.startedAt || isGameOver) return;

    // 제한 시간은 관리자가 세션마다 정한다 (값이 없는 예전 세션은 10분)
    const durationSec = sessionInfo.durationSec ?? 600;

    const tick = () => {
      const elapsed = Math.floor((Date.now() - sessionInfo.startedAt) / 1000);
      const remaining = Math.max(0, durationSec - elapsed);
      setTimeLeft(remaining);
      if (remaining <= 0) {
        endedRoundRef.current = sessionInfo.startedAt;
        setIsGameOver(true);
      }
    };
    tick(); // 시간이 바뀌면 1초 기다리지 않고 바로 반영
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [sessionInfo?.startedAt, sessionInfo?.status, sessionInfo?.durationSec, isGameOver]);

  const formatTime = (seconds) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // Initialize Game State and Fetch Players
  useEffect(() => {
    const initGame = async () => {
      const playersRef = collection(db, 'sessions', code, 'rooms', roomId, 'players');
      const snap = await getDocs(playersRef);
      const loadedPlayers = [];
      snap.forEach(d => {
        const data = d.data();
        loadedPlayers.push({
          id: d.id,
          name: data.nickname,
          character: { color: data.color === 'rainbow' ? 'rainbow' : `var(--color-${data.color})`, label: data.color + ' 행성' },
          position: 0,
          joinedAt: data.joinedAt || Date.now()
        });
      });
      loadedPlayers.sort((a, b) => a.joinedAt - b.joinedAt);
      setPlayers(loadedPlayers);

      const stateSnap = await getDoc(gameStateRef);
      if (!stateSnap.exists()) {
        await setDoc(gameStateRef, createInitialGameState(loadedPlayers.map((p) => p.id)));
      }
    };
    if (code && roomId) {
      initGame();
    }
  }, [code, roomId]);

  // 플레이어 명단 실시간 동기화.
  // 기존에는 게임 시작 시 1회만 읽어서 클라이언트마다 후보 명단이 어긋날 수 있었다.
  // 말 위치 등 진행 중 상태는 기존 값을 그대로 유지하고 명단(입장/이탈)만 반영한다.
  useEffect(() => {
    if (!code || !roomId) return;
    const playersRef = collection(db, 'sessions', code, 'rooms', roomId, 'players');
    const unsubscribe = onSnapshot(playersRef, (snapshot) => {
      const roster = [];
      snapshot.forEach((d) => {
        const data = d.data();
        roster.push({
          id: d.id,
          name: data.nickname,
          character: {
            color: data.color === 'rainbow' ? 'rainbow' : `var(--color-${data.color})`,
            label: data.color + ' 행성'
          },
          joinedAt: data.joinedAt || Date.now()
        });
      });
      roster.sort((a, b) => a.joinedAt - b.joinedAt);

      setPlayers((prev) => roster.map((r) => {
        const existing = prev.find((p) => p.id === r.id);
        return existing
          ? { ...existing, name: r.name, character: r.character, joinedAt: r.joinedAt }
          : { ...r, position: 0 };
      }));
    });
    return () => unsubscribe();
  }, [code, roomId]);

  // Subscribe to Game State
  useEffect(() => {
    const unsubscribe = onSnapshot(gameStateRef, (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        setGameState(data);
        if (data.landOwnership) setLandOwnership(data.landOwnership);

        // 강사가 다시 시작해 상태가 초기화된 경우. 이전 판의 로컬 기록을 비워야
        // 굴리지도 않은 주사위가 재생되거나 새 판의 깃발 지급이 막히지 않는다.
        if (data.diceState && data.diceState.triggeredAt === null && lastDiceTrigger.current !== null) {
          lastDiceTrigger.current = null;
          lastKeyTrigger.current = null;
          resolvingMissionRef.current = null;
          isRollingRef.current = false;
          setStealState({ isOpen: false, othersLands: [] });
        }

        // Update local players positions ONLY if not currently animating
        if (data.playerPositions && !isRollingRef.current) {
          setPlayers(prev => prev.map(p => ({
            ...p,
            position: data.playerPositions[p.id] !== undefined ? data.playerPositions[p.id] : p.position
          })));
        }

        // Trigger local dice animation if new roll detected
        if (data.diceState && data.diceState.triggeredAt !== lastDiceTrigger.current) {
          lastDiceTrigger.current = data.diceState.triggeredAt;
          isRollingRef.current = true; // Lock position sync from DB
          playLocalDiceAnimation(data.diceState.face, data.turnIndex, data);
        }

        // Trigger local golden key animation if new movement detected
        if (data.goldenKeyMoveAnim && data.goldenKeyMoveAnim.triggeredAt !== lastKeyTrigger.current) {
          lastKeyTrigger.current = data.goldenKeyMoveAnim.triggeredAt;
          isRollingRef.current = true; // Lock position sync from DB
          playLocalKeyAnimation(data.goldenKeyMoveAnim, data);
        }
      }
    });
    return () => unsubscribe();
  }, [roomId]);

  // 예측과 실제 답이 "일치하는 순간" 예측자에게 깃발 +1.
  // 버튼 클릭과 무관하므로 새로고침/이탈/타이머 만료에도 반영이 보장된다.
  // missionState.isResolved 를 트랜잭션 안에서 검사·기록하여 중복 지급을 막는다.
  useEffect(() => {
    const ms = gameState?.missionState;
    if (!ms || !ms.data) return;
    if (isGroupMode) return; // 그룹 모드는 아래 전용 트랜잭션이 처리한다
    if (ms.prediction === null || ms.actualAnswer === null) return;
    if (ms.prediction !== ms.actualAnswer) return;
    if (ms.isResolved) return;

    // 재렌더링으로 같은 미션에 대해 트랜잭션이 여러 번 시작되는 것을 막는다.
    const missionKey = `${ms.activePlayerId}-${ms.spaceId}-${ms.prediction}-${ms.actualAnswer}`;
    if (resolvingMissionRef.current === missionKey) return;
    resolvingMissionRef.current = missionKey;

    runTransaction(db, async (tx) => {
      const snap = await tx.get(gameStateRef);
      if (!snap.exists()) return;
      const cur = snap.data();
      const curMs = cur.missionState;

      // 여러 브라우저가 동시에 시도해도 최초 1회만 통과하도록 서버 값으로 재검증한다.
      if (!curMs || curMs.isResolved) return;
      if (curMs.prediction === null || curMs.actualAnswer === null) return;
      if (curMs.prediction !== curMs.actualAnswer) return;
      if (curMs.spaceId !== ms.spaceId || curMs.activePlayerId !== ms.activePlayerId) return;

      // 깊은 복사: 칸별 소유 맵까지 새 객체로 만들어 state 직접 변경을 피한다.
      const prevOwnership = cur.landOwnership || {};
      const newOwnership = {};
      Object.keys(prevOwnership).forEach((k) => {
        newOwnership[k] = { ...prevOwnership[k] };
      });

      const sid = curMs.spaceId;
      const winnerId = curMs.activePlayerId; // 예측한 사람에게 지급
      if (!newOwnership[sid]) newOwnership[sid] = {};
      newOwnership[sid][winnerId] = (newOwnership[sid][winnerId] || 0) + 1;

      tx.update(gameStateRef, {
        landOwnership: newOwnership,
        'missionState.isResolved': true
      });
    }).catch((err) => {
      console.error('미션 깃발 반영 실패:', err);
      resolvingMissionRef.current = null; // 실패 시 재시도 허용
    });
  }, [gameState, isGroupMode]);

  // 마감 시각을 넘겼는지 확인하기 위한 1초 틱. 시간 경과는 gameState 변화를 일으키지
  // 않으므로 별도 타이머 없이는 아래 두 effect 가 깨어나지 못한다.
  const [missionTick, setMissionTick] = useState(Date.now());
  useEffect(() => {
    if (!isGroupMode || !gameState?.missionState?.isOpen) return;
    const t = setInterval(() => setMissionTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isGroupMode, gameState?.missionState?.isOpen]);

  // 그룹 모드 깃발 지급.
  //   - 맞힌 사람 전원에게 +1
  //   - 예측자 전원이 제출했고, 전부 같은 답이고, 그게 정답이면 전원에게 +1 추가(만장일치 보너스)
  // 주인공 답이 나오고 "전원 제출" 또는 "시간 초과" 중 하나가 되면 확정한다.
  // 1:1 과 마찬가지로 isResolved 를 트랜잭션 안에서 검사·기록해 중복 지급을 막는다.
  useEffect(() => {
    if (!isGroupMode) return;
    const ms = gameState?.missionState;
    if (!ms || !ms.data || !ms.isOpen || ms.isResolved) return;
    if (ms.actualAnswer === null || ms.actualAnswer === undefined) return;

    const predictorIds = ms.predictorIds || [];
    const predictions = ms.predictions || {};
    const allSubmitted = predictorIds.every(id => predictions[id] !== undefined);
    const timeUp = ms.deadlineAt ? missionTick >= ms.deadlineAt : false;
    if (!allSubmitted && !timeUp) return;

    // 모든 참가자가 동시에 같은 문서를 쓰면 트랜잭션이 서로 충돌한다(failed-precondition).
    // 평소에는 주인공 한 명만 쓰고, 주인공이 이탈한 경우에 대비해 나머지는 마감 3초 뒤에만
    // 보조로 시도한다. 그때는 이미 isResolved 라 트랜잭션 안에서 조용히 빠져나간다.
    const amHero = ms.activePlayerId === playerId;
    if (!amHero && (!ms.deadlineAt || missionTick < ms.deadlineAt + 3000)) return;

    const missionKey = `group-${ms.activePlayerId}-${ms.spaceId}`;
    if (resolvingMissionRef.current === missionKey) return;
    resolvingMissionRef.current = missionKey;

    runTransaction(db, async (tx) => {
      const snap = await tx.get(gameStateRef);
      if (!snap.exists()) return;
      const cur = snap.data();
      const curMs = cur.missionState;

      // 여러 브라우저가 동시에 시도해도 최초 1회만 통과하도록 서버 값으로 재검증한다.
      if (!curMs || curMs.isResolved || !curMs.isOpen) return;
      if (curMs.spaceId !== ms.spaceId || curMs.activePlayerId !== ms.activePlayerId) return;
      if (curMs.actualAnswer === null || curMs.actualAnswer === undefined) return;

      const curPredictorIds = curMs.predictorIds || [];
      const curPredictions = curMs.predictions || {};
      const curAllSubmitted = curPredictorIds.every(id => curPredictions[id] !== undefined);
      const curTimeUp = curMs.deadlineAt ? Date.now() >= curMs.deadlineAt : false;
      if (!curAllSubmitted && !curTimeUp) return;

      const correctIds = curPredictorIds.filter(id => curPredictions[id] === curMs.actualAnswer);

      // 만장일치 보너스. 시간 초과로 한 명이라도 빠지면 성립하지 않는다.
      const submitted = curPredictorIds
        .filter(id => curPredictions[id] !== undefined)
        .map(id => curPredictions[id]);
      const isUnanimous =
        curAllSubmitted &&
        submitted.length > 0 &&
        submitted.every(v => v === submitted[0]) &&
        submitted[0] === curMs.actualAnswer;

      // 깊은 복사: 칸별 소유 맵까지 새 객체로 만들어 state 직접 변경을 피한다.
      const prevOwnership = cur.landOwnership || {};
      const newOwnership = {};
      Object.keys(prevOwnership).forEach((k) => {
        newOwnership[k] = { ...prevOwnership[k] };
      });

      // 아무도 못 맞힌 턴이면 깃발 맵은 건드리지 않고 해결 표시만 남긴다.
      if (correctIds.length === 0) {
        tx.update(gameStateRef, { 'missionState.isResolved': true });
        return;
      }

      const sid = curMs.spaceId;
      if (!newOwnership[sid]) newOwnership[sid] = {};
      const gain = isUnanimous ? 2 : 1;
      correctIds.forEach((id) => {
        newOwnership[sid][id] = (newOwnership[sid][id] || 0) + gain;
      });

      tx.update(gameStateRef, {
        landOwnership: newOwnership,
        'missionState.isResolved': true
      });
    }).catch((err) => {
      console.error('그룹 미션 깃발 반영 실패:', err);
      resolvingMissionRef.current = null; // 실패 시 재시도 허용
    });
  }, [gameState, missionTick, isGroupMode]);

  // 턴 교착 방지.
  //   - 1:1: 시간 제한이 없다. 예측자가 "다음 턴으로" 를 눌러야만 넘어간다.
  //   - 그룹: 결과 공개 후에도 주인공이 턴을 넘기지 않으면(이탈 등) 자동으로 넘긴다.
  // 여러 클라이언트가 동시에 써도 같은 gameState 에서 같은 다음 차례를 계산하므로
  // 결과가 같고, 미션이 닫힌 뒤에는 조건이 깨져 더 이상 실행되지 않는다.
  useEffect(() => {
    if (!isGroupMode) return;
    const ms = gameState?.missionState;
    if (!ms || !ms.isOpen || !ms.deadlineAt || players.length === 0) return;

    // 주인공(= 차례 주인)이 먼저 처리하고, 나머지는 5초 뒤에만 거든다.
    // 모두가 동시에 쓰면 같은 값이라 결과는 같지만 불필요한 쓰기가 쏟아진다.
    const amHero = ms.activePlayerId === playerId;
    const graceMs = 45 * 1000 + (amHero ? 0 : 5000);
    if (missionTick < ms.deadlineAt + graceMs) return;
    // 깃발이 확정된 뒤에만 넘긴다. (지급 전에 닫으면 점수가 날아간다)
    if (!ms.isResolved) return;

    const nextTurn = computeNextTurn(gameState.turnIndex, players, gameState.skipTurns);
    updateDoc(gameStateRef, {
      'missionState.isOpen': false,
      turnIndex: nextTurn.turnIndex,
      skipTurns: nextTurn.skipTurns,
      'diceState.isRolling': false
    }).catch((err) => console.error('미션 시간 초과 처리 실패:', err));
  }, [gameState, missionTick, players, isGroupMode]);

  const playLocalDiceAnimation = (face, turnIndex, snapData) => {
    // Visual movement logic
    setTimeout(() => {
      let stepsTaken = 0;
      const moveInterval = setInterval(() => {
        stepsTaken++;
        setPlayers(prev => {
          const newPlayers = [...prev];
          const cp = { ...newPlayers[turnIndex] };
          if (cp) {
            cp.position = (cp.position + 1) % 24;
            newPlayers[turnIndex] = cp;
          }
          return newPlayers;
        });

        if (stepsTaken >= face) {
          clearInterval(moveInterval);
          isRollingRef.current = false; // Release lock
          
          // Only turn owner computes logic and updates DB
          setPlayers(latestPlayers => {
            const activePlayer = latestPlayers[turnIndex];
            if (activePlayer && activePlayer.id === playerId) {
              setTimeout(() => {
                handleArrival(activePlayer, face, snapData, latestPlayers);
              }, 400);
            }
            return latestPlayers;
          });
        }
      }, 500);
    }, 1800); // Wait for dice rolling animation (1.5s + buffer)
  };

  const playLocalKeyAnimation = (animData, snapData) => {
    const { action, value, playerId: animPlayerId } = animData;
    
    let currentPos = snapData.playerPositions[animPlayerId] || 0;
    let targetPos;

    if (action === 'move') {
      targetPos = (currentPos + value) % 24;
      if (targetPos < 0) targetPos += 24;
    } else if (action === 'move_to') {
      targetPos = value;
    } else if (action === 'move_random') {
      targetPos = value; // we pass the pre-computed random target pos in `value`
    }

    let steps = 0;
    let stepDirection = 1;
    
    if (action === 'move') {
       steps = Math.abs(value);
       stepDirection = value < 0 ? -1 : 1;
    } else {
       steps = (targetPos - currentPos + 24) % 24;
       stepDirection = 1;
    }

    if (steps === 0) {
      isRollingRef.current = false;
      if (playerId === animPlayerId) {
        setPlayers(latestPlayers => {
          const pIndex = latestPlayers.findIndex(p => p.id === animPlayerId);
          if (pIndex !== -1) {
            handleSpaceArrival(latestPlayers[pIndex], currentPos, snapData, latestPlayers, {});
          }
          return latestPlayers;
        });
      }
      return;
    }

    let stepsTaken = 0;
    const moveInterval = setInterval(() => {
      stepsTaken++;
      
      setPlayers(prev => {
        const newPlayers = [...prev];
        const pIndex = newPlayers.findIndex(p => p.id === animPlayerId);
        if (pIndex !== -1) {
          const cp = { ...newPlayers[pIndex] };
          cp.position = (cp.position + stepDirection + 24) % 24;
          newPlayers[pIndex] = cp;
        }
        return newPlayers;
      });

      if (stepsTaken >= steps) {
        clearInterval(moveInterval);
        isRollingRef.current = false; // Release lock
        
        if (playerId === animPlayerId) {
          setTimeout(() => {
            setPlayers(latestPlayers => {
              const pIndex = latestPlayers.findIndex(p => p.id === animPlayerId);
              if (pIndex !== -1) {
                handleSpaceArrival(latestPlayers[pIndex], targetPos, snapData, latestPlayers, {});
              }
              return latestPlayers;
            });
          }, 400);
        }
      }
    }, 400);
  };

  const handleRollClick = async () => {
    if (!gameState || players.length === 0 || gameState.diceState.isRolling) return;
    const activePlayer = players[gameState.turnIndex];
    if (activePlayer.id !== playerId) return; // Only turn owner can roll

    const face = Math.floor(Math.random() * 6) + 1;
    await updateDoc(gameStateRef, {
      'diceState.isRolling': true,
      'diceState.face': face,
      'diceState.triggeredAt': Date.now()
    });
  };

  const handleSpaceArrival = async (activePlayer, finalPos, snapData, currentPlayers, baseUpdates = {}) => {
    if (!snapData) return;
    
    const space = boardRef.current.find(s => s.id === finalPos);

    let nextStateUpdates = {
      ...baseUpdates,
      [`playerPositions.${activePlayer.id}`]: finalPos,
    };

    if (space && space.type === 'category') {
      const catMissions = missions[space.name];
      if (catMissions && catMissions.length > 0) {
        // 차례 순서를 유지한 채 같은 playerId 중복 제거(안전장치)
        const seenIds = new Set();
        const roster = currentPlayers.filter(p => {
          if (!p || !p.id || seenIds.has(p.id)) return false;
          seenIds.add(p.id);
          return true;
        });

        if (roster.some(p => p.id !== activePlayer.id)) {
          const isGroup = modeRef.current === 'group';

          // 그룹 모드에서는 주사위를 굴린 사람이 곧 문제의 주인공이라 지목 자체가 없다.
          // 그래서 pickTarget(공평한 지목 순환)은 1:1 모드에서만 쓴다.
          const targetCycleMap = snapData.targetCycle || {};
          let chosenTarget = activePlayer;
          let myNextCycle = null;
          let nextRound = snapData.targetRound || null;
          if (!isGroup) {
            // 규칙과 그 이유는 utils/pickTarget.js 에 있다.
            const picked = pickTarget(roster, activePlayer.id, {
              cycles: targetCycleMap,
              round: snapData.targetRound || null,
              lastTargetId: snapData.missionState?.targetPlayerId || null
            });
            chosenTarget = picked.target;
            myNextCycle = picked.cycle;
            nextRound = picked.round;
          }

          const category = space.name;
          const targetUsedObj = snapData.targetUsedMissions || {};
          const globalUsedObj = snapData.globalUsedMissions || {};
        
          const targetUsedAllCats = targetUsedObj[chosenTarget.id] || {};
          let targetUsed = targetUsedAllCats[category] || [];
          let globalUsed = globalUsedObj[category] || [];
        
          let availableIndices = catMissions.map((_, i) => i).filter(i => !globalUsed.includes(i) && !targetUsed.includes(i));
        
          if (availableIndices.length === 0) {
            globalUsed = [];
            availableIndices = catMissions.map((_, i) => i).filter(i => !targetUsed.includes(i));
            
            if (availableIndices.length === 0) {
              targetUsed = [];
              availableIndices = catMissions.map((_, i) => i);
            }
          }
        
          const chosenMissionIndex = availableIndices[Math.floor(Math.random() * availableIndices.length)];
          const randomMission = catMissions[chosenMissionIndex];
        
          nextStateUpdates['targetUsedMissions'] = {
            ...targetUsedObj,
            [chosenTarget.id]: {
              ...targetUsedAllCats,
              [category]: [...targetUsed, chosenMissionIndex]
            }
          };
        
          nextStateUpdates['globalUsedMissions'] = {
            ...globalUsedObj,
            [category]: [...globalUsed, chosenMissionIndex]
          };

          // 예측자의 지목 기록과 이번 바퀴 기록을 갱신한다. 지목당한 사람의 기록은 건드리지 않는다.
          // 그룹 모드에는 지목이 없으므로 이 기록도 남기지 않는다.
          if (!isGroup) {
            nextStateUpdates['targetCycle'] = {
              ...targetCycleMap,
              [activePlayer.id]: myNextCycle
            };
            nextStateUpdates['targetRound'] = nextRound;
          }

          const baseMission = {
            isOpen: true,
            activePlayerId: activePlayer.id,
            // 그룹 모드에서는 주인공이 곧 주사위를 굴린 사람이다.
            targetPlayerId: chosenTarget.id,
            data: { ...randomMission, category: space.name, color: space.color },
            spaceId: finalPos,
            actualAnswer: null,
            isResolved: false
          };

          nextStateUpdates['missionState'] = isGroup
            ? {
                ...baseMission,
                deadlineAt: Date.now() + MISSION_LIMIT_MS,
                // 예측자 명단을 이 시점에 고정한다. 도중에 누가 들어오거나 나가도
                // "전원 제출" 판정과 만장일치 판정이 흔들리지 않게 하기 위함이다.
                predictorIds: roster.filter(p => p.id !== activePlayer.id).map(p => p.id),
                predictions: {}
              }
            : { ...baseMission, prediction: null };

          await updateDoc(gameStateRef, nextStateUpdates);
          return; // Wait for mission resolution
        }
      }
    } else if (space && space.type === 'goldenKey') {
      const randomCard = goldenKeys[Math.floor(Math.random() * goldenKeys.length)];
      nextStateUpdates['goldenKeyState'] = {
        isOpen: true,
        card: randomCard,
        activePlayerId: activePlayer.id
      };
      await updateDoc(gameStateRef, nextStateUpdates);
      return;
    } else if (space && space.type === 'start') {
      // START 칸 도착 시 알림 없이 바로 턴만 넘어감
    }
    
    // If not a mission space, just advance turn
    const nextTurn = computeNextTurn(snapData.turnIndex, currentPlayers, snapData.skipTurns);
    nextStateUpdates['turnIndex'] = nextTurn.turnIndex;
    nextStateUpdates['skipTurns'] = nextTurn.skipTurns;
    nextStateUpdates['diceState.isRolling'] = false;
    await updateDoc(gameStateRef, nextStateUpdates);
  };

  const handleArrival = (activePlayer, rolledFace, snapData, currentPlayers) => {
    let currentPos = 0;
    if (snapData.playerPositions && typeof snapData.playerPositions[activePlayer.id] === 'number') {
      currentPos = snapData.playerPositions[activePlayer.id];
    }
    const finalPos = (currentPos + rolledFace) % 24;
    handleSpaceArrival(activePlayer, finalPos, snapData, currentPlayers, {});
  };

  const handleGoldenKeyApply = async (card) => {
    if (!gameState || gameState.goldenKeyState?.activePlayerId !== playerId) return;
    
    let baseUpdates = {
      'goldenKeyState.isOpen': false,
    };

    if (card.action === 'move' || card.action === 'move_to' || card.action === 'move_random') {
      let animValue = card.value;
      if (card.action === 'move_random') {
        animValue = Math.floor(Math.random() * 24);
      }
      
      await updateDoc(gameStateRef, {
        ...baseUpdates,
        goldenKeyMoveAnim: {
          triggeredAt: Date.now(),
          action: card.action,
          value: animValue,
          playerId: playerId
        }
      });
      return;
    } else if (card.action === 'steal_flag') {
      const othersLands = [];
      Object.keys(landOwnership).forEach(sid => {
        Object.keys(landOwnership[sid]).forEach(oid => {
          if (oid !== playerId) othersLands.push({ spaceId: parseInt(sid), ownerId: oid });
        });
      });
      // 뺏을 깃발이 없어도 모달을 연다. StealSelectionModal 이 빈 목록일 때
      // 안내 문구와 확인 버튼을 보여 주고, 확인하면 handleStealFlag(null) 로
      // 기존 턴 넘김 경로를 그대로 탄다. (조용히 넘어가 버리지 않게 하기 위함)
      setStealState({ isOpen: true, othersLands });
      await updateDoc(gameStateRef, baseUpdates);
      return;
    } else if (card.action === 'roll_again') {
      baseUpdates['turnIndex'] = gameState.turnIndex; 
      baseUpdates['diceState.isRolling'] = false;
      await updateDoc(gameStateRef, baseUpdates);
      return;
    }
    
    // For 'skip_turn' or 'none':
    const skipMap = { ...(gameState.skipTurns || {}) };
    if (card.action === 'skip_turn') {
      // 블랙홀: 이 사람의 "다음 자기 차례" 한 번을 건너뛰게 예약한다.
      // 차례가 실제로 돌아왔을 때 computeNextTurn 이 이 값을 1 소모하고 지나간다.
      skipMap[playerId] = (skipMap[playerId] || 0) + 1;
    }
    const nextTurn = computeNextTurn(gameState.turnIndex, players, skipMap);
    baseUpdates['turnIndex'] = nextTurn.turnIndex;
    baseUpdates['skipTurns'] = nextTurn.skipTurns;
    baseUpdates['diceState.isRolling'] = false;
    await updateDoc(gameStateRef, baseUpdates);
  };

  const handleStealFlag = async (land) => {
    if (!land) {
      const cancelTurn = computeNextTurn(gameState.turnIndex, players, gameState.skipTurns);
      await updateDoc(gameStateRef, {
        turnIndex: cancelTurn.turnIndex,
        skipTurns: cancelTurn.skipTurns,
        'diceState.isRolling': false
      });
      setStealState({ isOpen: false });
      return;
    }
    const { spaceId, ownerId } = land;
    const newOwnership = { ...landOwnership };
    if (newOwnership[spaceId] && newOwnership[spaceId][ownerId]) {
      newOwnership[spaceId][ownerId] -= 1;
      if (newOwnership[spaceId][ownerId] <= 0) delete newOwnership[spaceId][ownerId];
    }
    if (!newOwnership[spaceId]) newOwnership[spaceId] = {};
    newOwnership[spaceId][playerId] = (newOwnership[spaceId][playerId] || 0) + 1;

    const nextTurn = computeNextTurn(gameState.turnIndex, players, gameState.skipTurns);
    await updateDoc(gameStateRef, {
      landOwnership: newOwnership,
      turnIndex: nextTurn.turnIndex,
      skipTurns: nextTurn.skipTurns,
      'diceState.isRolling': false
    });
    setStealState({ isOpen: false });
  };

  // 깃발 +1 은 예측과 실제 답이 일치하는 순간(위쪽 useEffect)에서만 처리한다.
  // 여기서는 턴만 넘긴다. (버튼 클릭으로 중복 지급되는 것을 막기 위함)
  const handleMissionSuccess = () => handleMissionFailOrClose();

  const handleMissionFailOrClose = async () => {
    if (!gameState || gameState.missionState.activePlayerId !== playerId) return;
    const nextTurn = computeNextTurn(gameState.turnIndex, players, gameState.skipTurns);
    await updateDoc(gameStateRef, {
      'missionState.isOpen': false,
      turnIndex: nextTurn.turnIndex,
      skipTurns: nextTurn.skipTurns,
      'diceState.isRolling': false
    });
  };

  if (!gameState || players.length === 0) return null;

  const safeTurnIndex = (gameState.turnIndex || 0) % players.length;
  const currentPlayer = players[safeTurnIndex];
  const isMyTurn = currentPlayer?.id === playerId;
  const isDiceRolling = gameState.diceState.triggeredAt === lastDiceTrigger.current && (Date.now() - gameState.diceState.triggeredAt < 1500);

  return (
    <div style={styles.container}>
      <SpaceBackground minimal={true} />
      
      <div style={styles.boardWrapper}>
        <div style={styles.gridContainer}>
          {board.map((space, i) => {
            let row, col;
            if (i >= 0 && i <= 6) { row = 1; col = i + 1; }
            else if (i >= 7 && i <= 11) { row = i - 5; col = 7; }
            else if (i >= 12 && i <= 18) { row = 7; col = 19 - i; }
            else if (i >= 19 && i <= 23) { row = 25 - i; col = 1; }

            const spacePlayers = players.filter(p => p.position === i);
            const ownersMap = landOwnership[i];
            const owners = ownersMap ? Object.keys(ownersMap).map(id => players.find(p => p.id === id)).filter(Boolean) : [];

            return (
              <div key={space.id} style={{ gridRow: row, gridColumn: col }}>
                <BoardSpace space={space} players={spacePlayers} owners={owners} />
              </div>
            );
          })}

          <div style={styles.centerArea}>
            <div className="center-timer" style={styles.timerDisplay}>
              ⏳ 남은 시간: {formatTime(timeLeft)}
            </div>
            <div className="center-turn-indicator" style={{...styles.turnIndicator, whiteSpace: 'nowrap', textAlign: 'center'}}>
              지금은 <span style={{ color: currentPlayer?.character?.color }}>{currentPlayer?.name}</span>님 차례!
            </div>
            <div onClick={handleRollClick} style={{ pointerEvents: isMyTurn ? 'auto' : 'none', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <Dice 
                face={gameState.diceState.face} 
                rolling={isDiceRolling} 
                disabled={!isMyTurn} 
              />
              {isMyTurn ? (
                <span className="center-dice-message" style={{ marginTop: '10px', fontSize: '1.2rem', color: 'var(--color-yellow)', fontWeight: 'bold', animation: 'pulse 1.5s infinite', whiteSpace: 'nowrap' }}>주사위를 클릭하세요!</span>
              ) : null}
            </div>
            {!isMyTurn && (
              <p className="center-wait-message" style={{ color: 'white', fontWeight: 'bold', marginTop: '20px', fontSize: '1.2rem', textAlign: 'center', whiteSpace: 'nowrap' }}>{currentPlayer?.name}님이 주사위를 던지기를 기다리는 중...</p>
            )}
          </div>
        </div>
      </div>
      
      {/* 모드별로 완전히 다른 컴포넌트를 쓴다. 한쪽을 고쳐도 다른 쪽이 영향받지 않게
          모달 내부에는 모드 분기를 두지 않았다. */}
      {isGroupMode ? (
        <GroupMissionModal
          isOpen={gameState.missionState.isOpen}
          missionState={gameState.missionState}
          players={players}
          myPlayerId={playerId}
          gameStateRef={gameStateRef}
          onClose={handleMissionFailOrClose}
        />
      ) : (
        <MissionModal
          isOpen={gameState.missionState.isOpen}
          missionState={gameState.missionState}
          players={players}
          myPlayerId={playerId}
          gameStateRef={gameStateRef}
          onClose={handleMissionFailOrClose}
          onSuccess={handleMissionSuccess}
        />
      )}
      
      <GoldenKeyModal
        isOpen={gameState.goldenKeyState?.isOpen}
        cardData={gameState.goldenKeyState?.card}
        activePlayer={players.find(p => p.id === gameState.goldenKeyState?.activePlayerId)}
        onApply={handleGoldenKeyApply}
      />

      <StealSelectionModal
        isOpen={stealState.isOpen}
        othersLands={stealState.othersLands}
        players={players}
        board={board}
        onSelect={handleStealFlag}
      />
      
      {isGameOver && (
        <ResultScreen 
          players={players} 
          landOwnership={landOwnership} 
          onHome={onHome} 
        />
      )}
    </div>
  );
}

const styles = {
  container: {
    width: '100vw',
    height: '100dvh',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  boardWrapper: {
    width: '100%',
    height: '100%',
    maxWidth: '100vw',
    maxHeight: '100dvh',
    position: 'relative',
    zIndex: 1,
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: '2px',
    boxSizing: 'border-box',
  },
  gridContainer: {
    width: '100%',
    height: '100%',
    display: 'grid',
    gridTemplateColumns: 'repeat(7, 1fr)',
    gridTemplateRows: 'repeat(7, 1fr)',
    gap: '3px',
  },
  centerArea: {
    gridArea: '2 / 2 / 7 / 7',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 'var(--wobbly-radius-2)',
    border: '4px dashed var(--color-mint)',
    gap: '20px',
    margin: '10px',
  },
  timerDisplay: {
    fontSize: '2rem',
    fontWeight: 'bold',
    color: 'var(--color-white)',
    textShadow: '2px 2px 0 var(--color-black)',
    marginBottom: '10px'
  },
  turnIndicator: {
    fontSize: '2.5rem',
    fontWeight: 'bold',
    backgroundColor: 'rgba(255,255,255,0.9)',
    padding: '15px 40px',
    borderRadius: '30px',
    border: '4px solid var(--color-black)',
    boxShadow: '4px 4px 0 var(--color-black)',
    marginBottom: '30px',
    color: 'var(--color-black)',
    textShadow: 'none',
  }
};
