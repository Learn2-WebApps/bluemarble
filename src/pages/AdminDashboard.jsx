import React, { useState, useEffect } from 'react';
import { db } from '../firebase';
import { collection, doc, getDocs, setDoc, deleteDoc, updateDoc, onSnapshot, writeBatch, deleteField } from 'firebase/firestore';
import SpaceBackground from '../components/SpaceBackground';
import ConfirmModal from '../components/ConfirmModal';
import { createInitialGameState, countFlags } from '../utils/gameState';
import {
  DEFAULT_CAPACITY, MIN_CAPACITY, MAX_CAPACITY, clampCapacity, getSessionCapacity, getRoomCapacity
} from '../utils/capacity';

const DEFAULT_DURATION_SEC = 600;
const PRESET_MINUTES = [5, 10, 15, 20];
const MIN_MINUTES = 1;
const MAX_MINUTES = 180;

const clampMinutes = (value) => {
  const n = parseInt(value, 10);
  if (!n || n < MIN_MINUTES) return MIN_MINUTES;
  return Math.min(n, MAX_MINUTES);
};

// 세션에 저장된 제한 시간(초). 예전에 만든 세션은 값이 없으므로 10분으로 본다.
const getDurationSec = (session) => session?.durationSec ?? DEFAULT_DURATION_SEC;

// 진행 방식. 모드는 사람이 아니라 세션에 붙는 속성이다. 같은 방에서 참가자마다
// 다른 모드를 고르면 게임이 성립하지 않으므로 강사가 세션 단위로 정하고,
// 참가자는 코드만 입력하면 그 모드로 들어온다.
//
// 세션을 만들면 mode 는 비어 있고, 강사가 먼저 진행 방식을 고르고 나서야
// 방 관리 화면으로 넘어간다. 한 번 정하면 그 세션에서는 바꿀 수 없다.
// (모드를 바꾸려면 세션을 새로 만든다. 도중에 바뀌면 진행 중인 미션이 깨진다.)
const MODES = [
  {
    id: 'duo',
    label: '1:1 예측',
    desc: '주사위를 굴린 사람이 지목된 1명의 답을 맞힙니다.',
    hint: '기존 방식. 나머지는 구경합니다.',
    emoji: '🎯',
  },
  {
    id: 'group',
    label: '다 같이 맞히기',
    desc: '주사위를 굴린 사람이 주인공이 되고, 나머지 전원이 각자 그 답을 예측합니다.',
    hint: '서로 토의하게 됩니다. 합의는 필요 없습니다.',
    emoji: '🗣',
  },
];
const getMode = (session) => session?.mode || null;
const modeLabel = (session) => MODES.find(m => m.id === getMode(session))?.label ?? '미정';

// 인원 조절용 − 숫자 + 버튼
function Stepper({ value, min = MIN_CAPACITY, disabled, onChange, small, label, text }) {
  const btn = (delta, sign, blocked) => (
    <button
      type="button"
      aria-label={`${label} ${delta > 0 ? '늘리기' : '줄이기'}`}
      disabled={disabled || blocked}
      onClick={() => onChange(clampCapacity(value + delta))}
      style={{
        ...styles.stepBtn,
        ...(small ? styles.stepBtnSmall : {}),
        opacity: disabled || blocked ? 0.35 : 1,
        cursor: disabled || blocked ? 'not-allowed' : 'pointer',
      }}
    >
      {sign}
    </button>
  );
  return (
    <div style={styles.stepper}>
      {btn(-1, '−', value <= Math.max(min, MIN_CAPACITY))}
      <span style={{ ...styles.stepValue, fontSize: small ? '1.1rem' : '1.4rem' }}>{text ?? `${value}명`}</span>
      {btn(1, '+', value >= MAX_CAPACITY)}
    </div>
  );
}

export default function AdminDashboard({ onBack }) {
  const [sessions, setSessions] = useState([]);
  const [selectedSessionCode, setSelectedSessionCode] = useState(null);
  const [currentTime, setCurrentTime] = useState(Date.now());
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, message: '', onConfirm: null });
  const [durationMin, setDurationMin] = useState(DEFAULT_DURATION_SEC / 60);
  // 모드 선택 화면에서 고르는 중인 값. 확정 전까지는 Firestore 에 쓰지 않는다.
  const [pendingMode, setPendingMode] = useState(null);
  const [addMinInput, setAddMinInput] = useState('');
  const [isAddingTime, setIsAddingTime] = useState(false);

  // 1초마다 시간 업데이트 (타이머 렌더링용)
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Firestore 세션 구독
  useEffect(() => {
    const sessionsRef = collection(db, 'sessions');
    const unsubscribe = onSnapshot(sessionsRef, (snapshot) => {
      const sessionList = [];
      snapshot.forEach(docSnap => {
        sessionList.push({ code: docSnap.id, ...docSnap.data(), rooms: [] }); // rooms는 하위 컬렉션에서 별도 구독
      });
      setSessions(sessionList);
    });
    return () => unsubscribe();
  }, []);

  // 설정한 제한 시간이 지나면 세션을 자동으로 종료 상태로 변경
  useEffect(() => {
    sessions.forEach(async (session) => {
      if (session.status === 'playing' && session.startedAt) {
        const elapsed = Math.floor((currentTime - session.startedAt) / 1000);
        if (elapsed >= getDurationSec(session)) {
          try {
            await updateDoc(doc(db, 'sessions', session.code), {
              status: 'ended',
              isStarted: false
            });
          } catch (error) {
            console.error("Error auto-ending session:", error);
          }
        }
      }
    });
  }, [currentTime, sessions]);

  const generateSessionCode = () => {
    return Math.floor(1000 + Math.random() * 9000).toString();
  };

  const handleCreateSession = async () => {
    const code = generateSessionCode();
    try {
      await setDoc(doc(db, 'sessions', code), {
        status: 'waiting',
        isStarted: false,
        startedAt: null,
        durationSec: DEFAULT_DURATION_SEC,
        maxPlayers: DEFAULT_CAPACITY,
        // 진행 방식은 아직 미정. 강사가 다음 화면에서 고른다.
        mode: null,
        createdAt: Date.now()
      });
      setSelectedSessionCode(code);
    } catch (error) {
      console.error("Error creating session: ", error);
    }
  };

  const handleDeleteSession = (code, e) => {
    e.stopPropagation();
    setConfirmModal({
      isOpen: true,
      message: '세션을 삭제하시겠습니까?',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'sessions', code));
          if (selectedSessionCode === code) {
            setSelectedSessionCode(null);
          }
        } catch (error) {
          console.error("Error deleting session: ", error);
        }
        setConfirmModal({ isOpen: false, message: '', onConfirm: null });
      }
    });
  };

  const selectedSession = sessions.find(s => s.code === selectedSessionCode);

  // 다른 세션을 고르면 그 세션에 저장된 제한 시간을 입력칸에 채운다
  useEffect(() => {
    setIsAddingTime(false);
    setAddMinInput('');
    if (!selectedSessionCode) return;
    const session = sessions.find(s => s.code === selectedSessionCode);
    if (session) {
      setDurationMin(Math.round(getDurationSec(session) / 60));
      setPendingMode(getMode(session));
    }
  }, [selectedSessionCode]); // eslint-disable-line react-hooks/exhaustive-deps

  // 선택된 세션의 하위 컬렉션(rooms, 각 room의 players) 구독을 위한 내부 컴포넌트 처리 또는 별도 state
  const [activeRooms, setActiveRooms] = useState([]);
  const [playerCounts, setPlayerCounts] = useState({});
  const [flagCounts, setFlagCounts] = useState({}); // 방별 깃발 합계

  useEffect(() => {
    if (!selectedSessionCode) {
      setActiveRooms([]);
      setPlayerCounts({});
      setFlagCounts({});
      return;
    }
    
    const roomsRef = collection(db, 'sessions', selectedSessionCode, 'rooms');
    const unsubscribeRooms = onSnapshot(roomsRef, (snapshot) => {
      const newRooms = snapshot.docs.map(doc => ({
        id: doc.id,
        name: doc.data().name,
        maxPlayers: doc.data().maxPlayers
      }));
      newRooms.sort((a, b) => parseInt(a.id) - parseInt(b.id));
      setActiveRooms(newRooms);
    });
    
    return () => unsubscribeRooms();
  }, [selectedSessionCode]);

  // 누가 입장할 때마다 방 문서가 바뀌므로, 방 id 목록이 달라질 때만 다시 구독한다.
  const activeRoomIds = activeRooms.map(room => room.id).join(',');
  useEffect(() => {
    if (!selectedSessionCode || !activeRoomIds) return;

    const unsubscribes = activeRoomIds.split(',').flatMap(roomId => {
      const roomRef = doc(db, 'sessions', selectedSessionCode, 'rooms', roomId);
      return [
        onSnapshot(collection(roomRef, 'players'), (snap) => {
          setPlayerCounts(prev => ({
            ...prev,
            [roomId]: snap.size
          }));
        }),
        onSnapshot(doc(roomRef, 'gameState', 'state'), (snap) => {
          setFlagCounts(prev => ({
            ...prev,
            [roomId]: countFlags(snap.data()?.landOwnership)
          }));
        })
      ];
    });

    return () => {
      unsubscribes.forEach(unsub => unsub());
    };
  }, [selectedSessionCode, activeRoomIds]);

  // 방당 인원(전체). 방마다 따로 정해 둔 값은 지워서 모든 방이 같은 인원이 되게 한다.
  const handleSessionCapacity = async (next) => {
    if (!selectedSession) return;
    try {
      const batch = writeBatch(db);
      const sessionRef = doc(db, 'sessions', selectedSession.code);
      batch.update(sessionRef, { maxPlayers: next });
      activeRooms
        .filter(room => room.maxPlayers !== undefined)
        .forEach(room => batch.update(doc(sessionRef, 'rooms', room.id), { maxPlayers: deleteField() }));
      await batch.commit();
    } catch (error) {
      console.error("Error setting capacity: ", error);
    }
  };

  // 이 방만 다른 인원으로
  const handleRoomCapacity = async (roomId, next) => {
    if (!selectedSession) return;
    try {
      await updateDoc(doc(db, 'sessions', selectedSession.code, 'rooms', roomId), { maxPlayers: next });
    } catch (error) {
      console.error("Error setting room capacity: ", error);
    }
  };

  const handleAddRoom = async () => {
    if (!selectedSession) return;
    try {
      const roomId = Date.now().toString();
      await setDoc(doc(db, 'sessions', selectedSession.code, 'rooms', roomId), {
        name: `🪐 ${activeRooms.length + 1}번 행성`
      });
    } catch (error) {
      console.error("Error adding room: ", error);
    }
  };

  const handleDeleteRoom = (roomId) => {
    if (!selectedSession) return;
    setConfirmModal({
      isOpen: true,
      message: '해당 방을 삭제하시겠습니까?',
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'sessions', selectedSession.code, 'rooms', roomId));
        } catch (error) {
          console.error("Error deleting room: ", error);
        }
        setConfirmModal({ isOpen: false, message: '', onConfirm: null });
      }
    });
  };

  const handleStartAll = async () => {
    if (!selectedSession) return;
    const minutes = clampMinutes(durationMin);
    try {
      // 이전 판의 깃발·말 위치·차례가 남지 않도록 모든 방을 처음 상태로 되돌린다.
      // 방 초기화와 시작 표시를 한 묶음으로 써서 일부만 반영되는 일이 없게 한다.
      const roomsSnap = await getDocs(collection(db, 'sessions', selectedSession.code, 'rooms'));
      const playerSnaps = await Promise.all(
        roomsSnap.docs.map((room) => getDocs(collection(room.ref, 'players')))
      );
      const batch = writeBatch(db);
      roomsSnap.docs.forEach((room, i) => {
        const playerIds = playerSnaps[i].docs.map((p) => p.id);
        batch.set(doc(room.ref, 'gameState', 'state'), createInitialGameState(playerIds));
      });
      batch.update(doc(db, 'sessions', selectedSession.code), {
        status: 'playing',
        isStarted: true,
        startedAt: Date.now(),
        durationSec: minutes * 60
      });
      await batch.commit();
      setDurationMin(minutes);
    } catch (error) {
      console.error("Error starting game: ", error);
    }
  };

  // 진행 중인 게임에 시간을 더한다 (제한 시간 자체를 늘리는 방식)
  const handleAddTime = async () => {
    if (!selectedSession) return;
    const added = parseInt(addMinInput, 10);
    if (!added || added <= 0) return;
    const nextSec = Math.min(getDurationSec(selectedSession) + added * 60, MAX_MINUTES * 60);
    try {
      await updateDoc(doc(db, 'sessions', selectedSession.code), {
        durationSec: nextSec
      });
      setDurationMin(Math.round(nextSec / 60));
      setAddMinInput('');
      setIsAddingTime(false);
    } catch (error) {
      console.error("Error adding time: ", error);
    }
  };

  const handleEndGame = async () => {
    if (!selectedSession) return;
    setConfirmModal({
      isOpen: true,
      message: '게임을 강제로 종료하시겠습니까?',
      onConfirm: async () => {
        try {
          await updateDoc(doc(db, 'sessions', selectedSession.code), {
            status: 'ended',
            isStarted: false
          });
        } catch (error) {
          console.error("Error ending game: ", error);
        }
        setConfirmModal({ isOpen: false, message: '', onConfirm: null });
      }
    });
  };

  // 타이머 계산
  const getRemainingTime = (session) => {
    const total = getDurationSec(session);
    if (!session?.startedAt) return total;
    const elapsed = Math.floor((currentTime - session.startedAt) / 1000);
    return Math.max(0, total - elapsed);
  };

  const formatTime = (seconds) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // 게임 시작 전 제한 시간 설정 (프리셋 + 직접 입력)
  const renderDurationPicker = () => (
    <div style={styles.durationBox}>
      <h3 style={styles.durationTitle}>⏱ 게임 시간 설정</h3>
      <div style={styles.presetRow}>
        {PRESET_MINUTES.map(min => (
          <button
            key={min}
            className="btn-wobbly"
            style={{
              ...styles.presetBtn,
              backgroundColor: durationMin === min ? 'var(--color-blue)' : 'var(--color-white)',
              color: durationMin === min ? 'white' : 'var(--color-black)',
            }}
            onClick={() => setDurationMin(min)}
          >
            {min}분
          </button>
        ))}
      </div>
      <div style={styles.directRow}>
        <span style={{ fontWeight: 'bold' }}>직접 입력</span>
        <input
          type="number"
          min={MIN_MINUTES}
          max={MAX_MINUTES}
          value={durationMin}
          onChange={(e) => setDurationMin(e.target.value)}
          onBlur={(e) => setDurationMin(clampMinutes(e.target.value))}
          style={styles.minuteInput}
        />
        <span style={{ fontWeight: 'bold' }}>분</span>
      </div>
    </div>
  );

  // 진행 방식을 확정한다. 이 세션에서는 다시 바꿀 수 없다.
  const handleConfirmMode = async () => {
    if (!selectedSession || !pendingMode) return;
    try {
      await updateDoc(doc(db, 'sessions', selectedSession.code), { mode: pendingMode });
    } catch (error) {
      console.error("Error setting mode: ", error);
    }
  };

  // 세션을 만든 직후 거치는 첫 화면. 진행 방식을 고르기 전에는 방 관리로 넘어가지 않는다.
  const renderModeSelect = () => (
    <div style={styles.sessionDetail}>
      <h2 style={styles.detailTitle}>
        현재 세션: <span style={styles.highlightCode}>{selectedSession.code}</span>
      </h2>

      <div style={styles.modeIntro}>
        <h3 style={{ margin: 0, fontSize: '1.4rem' }}>🎲 진행 방식을 먼저 정해주세요</h3>
        <p style={styles.modeIntroSub}>한 번 정하면 이 세션에서는 바꿀 수 없습니다.</p>
      </div>

      <div style={styles.modeCardGrid}>
        {MODES.map(m => {
          const picked = pendingMode === m.id;
          return (
            <div
              key={m.id}
              className="card-wobbly wobbly-hover"
              style={{
                ...styles.modeCard,
                backgroundColor: picked ? 'var(--color-mint)' : 'var(--color-white)',
                border: picked ? '5px solid var(--color-blue)' : '3px solid var(--color-black)',
              }}
              onClick={() => setPendingMode(m.id)}
            >
              <div style={{ fontSize: '2.5rem', lineHeight: 1 }}>{m.emoji}</div>
              <h4 style={styles.modeCardTitle}>{m.label}</h4>
              <p style={styles.modeCardDesc}>{m.desc}</p>
              <p style={styles.modeCardHint}>{m.hint}</p>
            </div>
          );
        })}
      </div>

      <div style={styles.actionArea}>
        <button
          className="btn-wobbly"
          style={{ ...styles.startAllBtn, opacity: pendingMode ? 1 : 0.5 }}
          disabled={!pendingMode}
          onClick={handleConfirmMode}
        >
          이 방식으로 진행 ▶
        </button>
      </div>
    </div>
  );

  return (
    <div className="admin-mode" style={styles.container}>
      <SpaceBackground />
      
      <div style={styles.layout}>
        {/* 헤더 겸 뒤로가기 */}
        <div style={styles.header}>
          <button onClick={onBack} className="btn-wobbly" style={styles.backButton}>◀ 메인으로</button>
          <h1 style={styles.title}>🛠 <span style={{ color: 'var(--color-yellow)' }}>관리자</span> 모드</h1>
          <div style={{ width: '100px' }}></div>
        </div>

        <div className="admin-content" style={styles.content}>
          {/* 좌측 패널: 세션 목록 */}
          <div className="card-wobbly admin-left-panel" style={styles.leftPanel}>
            <button className="btn-wobbly" style={styles.createBtn} onClick={handleCreateSession}>
              + 새 세션 생성
            </button>
            
            <div style={styles.sessionList}>
              {sessions.length === 0 ? (
                <p style={{ textAlign: 'center', color: '#555', marginTop: '20px' }}>생성된 세션이 없습니다.</p>
              ) : (
                sessions.map(session => (
                  <div 
                    key={session.code} 
                    style={{
                      ...styles.sessionItem,
                      backgroundColor: selectedSessionCode === session.code ? 'var(--color-mint)' : 'var(--color-white)',
                      transform: selectedSessionCode === session.code ? 'scale(1.02)' : 'none',
                      border: selectedSessionCode === session.code ? '4px solid var(--color-blue)' : '3px solid var(--color-black)'
                    }}
                    onClick={() => setSelectedSessionCode(session.code)}
                  >
                    <div>
                      <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 'bold' }}>코드: {session.code}</h3>
                      <span style={{ fontSize: '0.9rem', color: session.status === 'playing' ? 'var(--color-red)' : '#555' }}>
                        {session.status === 'waiting' ? '대기 중' : session.status === 'playing' ? '게임 진행 중' : '종료됨'}
                      </span>
                    </div>
                    <button className="btn-wobbly" style={styles.deleteSessionBtn} onClick={(e) => handleDeleteSession(session.code, e)}>
                      X
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 우측 패널: 세션 상세 설정 */}
          <div className="card-wobbly admin-right-panel" style={styles.rightPanel}>
            {selectedSession && !getMode(selectedSession) ? (
              renderModeSelect()
            ) : selectedSession ? (
              <div style={styles.sessionDetail}>
                <h2 style={styles.detailTitle}>
                  현재 세션: <span style={styles.highlightCode}>{selectedSession.code}</span>
                  <span style={styles.modeTag}>{modeLabel(selectedSession)}</span>
                </h2>

                <div style={styles.roomControl}>
                  <h3 style={{ margin: 0 }}>방 관리 (총 {activeRooms.length}개)</h3>
                  <div style={styles.capacityControl}>
                    <strong>방당 인원</strong>
                    <Stepper
                      label="방당 인원"
                      value={getSessionCapacity(selectedSession)}
                      disabled={selectedSession.status === 'playing'}
                      onChange={handleSessionCapacity}
                    />
                  </div>
                </div>

                <div style={styles.roomListGrid}>
                  {activeRooms.map((room, i) => (
                    <div key={room.id} className="card-wobbly" style={styles.roomCard}>
                      <button 
                        style={styles.roomDeleteBtn} 
                        onClick={() => handleDeleteRoom(room.id)}
                        title="방 삭제"
                      >
                        X
                      </button>
                      <h4 style={{ margin: '0 0 10px 0', fontSize: '1.2rem' }}>{room.name}</h4>
                      {/* 이미 들어온 인원보다 적게는 줄일 수 없다 */}
                      <Stepper
                        small
                        text={<span style={styles.participantCount}>{playerCounts[room.id] || 0} / {getRoomCapacity(selectedSession, room)}명</span>}
                        label={`${room.name} 인원`}
                        value={getRoomCapacity(selectedSession, room)}
                        min={playerCounts[room.id] || 0}
                        disabled={selectedSession.status === 'playing'}
                        onChange={(next) => handleRoomCapacity(room.id, next)}
                      />
                      {/* 게임 중과 종료 후에만. 다시 시작하면 0 으로 돌아간다 */}
                      {['playing', 'ended'].includes(selectedSession.status) && (
                        <div style={styles.flagCount}>🚩 {flagCounts[room.id] || 0}개</div>
                      )}
                    </div>
                  ))}
                  
                  {/* 방 추가 버튼 카드 */ }
                  <div 
                    className="card-wobbly wobbly-hover" 
                    style={styles.addRoomCard} 
                    onClick={handleAddRoom}
                    title="새 방 추가"
                  >
                    <div style={{ fontSize: '3rem', color: 'var(--color-blue)', lineHeight: 1 }}>+</div>
                    <div style={{ fontWeight: 'bold', marginTop: '10px' }}>방 추가</div>
                  </div>
                </div>

                <div style={styles.actionArea}>
                  {selectedSession.status === 'playing' ? (
                    <div style={styles.actionColumn}>
                      <div style={styles.playingNotice}>
                        ⏳ 게임 진행 중: {formatTime(getRemainingTime(selectedSession))}
                        <div style={{ fontSize: '1rem', fontWeight: 'normal', marginTop: '6px', opacity: 0.9 }}>
                          진행 방식: {modeLabel(selectedSession)}
                        </div>
                      </div>
                      {isAddingTime ? (
                        <div style={styles.addTimeRow}>
                          <span style={{ fontWeight: 'bold' }}>몇 분 추가할까요?</span>
                          <input
                            type="number"
                            min={MIN_MINUTES}
                            max={MAX_MINUTES}
                            value={addMinInput}
                            autoFocus
                            onChange={(e) => setAddMinInput(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleAddTime(); }}
                            style={styles.minuteInput}
                          />
                          <span style={{ fontWeight: 'bold' }}>분</span>
                          <button className="btn-wobbly" style={styles.addTimeConfirmBtn} onClick={handleAddTime}>
                            추가
                          </button>
                          <button
                            className="btn-wobbly"
                            style={styles.addTimeCancelBtn}
                            onClick={() => { setIsAddingTime(false); setAddMinInput(''); }}
                          >
                            취소
                          </button>
                        </div>
                      ) : (
                        <button className="btn-wobbly" style={styles.addTimeBtn} onClick={() => setIsAddingTime(true)}>
                          ⏱ 시간 추가
                        </button>
                      )}
                      <button className="btn-wobbly" style={styles.endGameBtn} onClick={handleEndGame}>
                        게임 강제 종료 🛑
                      </button>
                    </div>
                  ) : selectedSession.status === 'ended' ? (
                    <div style={styles.actionColumn}>
                      <div style={{ ...styles.playingNotice, backgroundColor: '#555', color: 'white' }}>
                        종료된 게임입니다.
                      </div>

                      {renderDurationPicker()}
                      <button className="btn-wobbly" style={styles.startAllBtn} onClick={handleStartAll}>
                        다시 게임 시작 🚀
                      </button>
                    </div>
                  ) : (
                    <div style={styles.actionColumn}>

                      {renderDurationPicker()}
                      <button className="btn-wobbly" style={styles.startAllBtn} onClick={handleStartAll}>
                        전체 방 게임 시작 🚀
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div style={styles.emptyDetail}>
                <div style={{ fontSize: '4rem', marginBottom: '20px' }}>👈</div>
                <h2>왼쪽에서 세션을 선택하거나<br/>새로 생성해 주세요.</h2>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 커스텀 경고/확인 모달 */}
      <ConfirmModal 
        isOpen={confirmModal.isOpen}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => setConfirmModal({ isOpen: false, message: '', onConfirm: null })}
      />
    </div>
  );
}

const styles = {
  container: {
    width: '100vw',
    height: '100vh',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: '20px',
    position: 'relative',
    overflow: 'hidden',
  },
  layout: {
    width: '100%',
    height: '100%', // 전체화면으로 꽉 키우기
    display: 'flex',
    flexDirection: 'column',
    zIndex: 1,
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '20px',
  },
  backButton: {
    fontSize: '1rem',
    padding: '10px 20px',
    backgroundColor: 'var(--color-white)',
  },
  title: {
    fontSize: '2.5rem',
    color: 'var(--color-white)',
    margin: 0,
    textShadow: 'none', // 글씨 그림자 효과 없앰
  },
  content: {
    display: 'flex',
    gap: '20px',
    flex: 1,
    minHeight: 0,
  },
  leftPanel: {
    flex: '0 0 350px',
    backgroundColor: 'var(--color-pink)',
    display: 'flex',
    flexDirection: 'column',
    padding: '20px',
  },
  createBtn: {
    backgroundColor: 'var(--color-yellow)',
    fontSize: '1.2rem',
    padding: '15px',
    width: '100%',
    marginBottom: '20px',
  },
  sessionList: {
    flex: 1,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '15px',
    paddingRight: '5px',
  },
  sessionItem: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '15px',
    borderRadius: '15px',
    cursor: 'pointer',
    transition: 'all 0.2s',
  },
  deleteSessionBtn: {
    backgroundColor: 'var(--color-red)',
    color: 'white',
    padding: '5px 12px',
    fontSize: '1rem',
  },
  rightPanel: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    display: 'flex',
    flexDirection: 'column',
    padding: '30px',
    overflowY: 'auto',
  },
  emptyDetail: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    color: '#666',
    textAlign: 'center',
  },
  sessionDetail: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
  },
  detailTitle: {
    fontSize: '2rem',
    marginBottom: '30px',
    borderBottom: '4px dashed var(--color-black)',
    paddingBottom: '20px',
  },
  highlightCode: {
    backgroundColor: 'var(--color-yellow)',
    padding: '5px 15px',
    borderRadius: '10px',
    border: '3px solid var(--color-black)',
    display: 'inline-block',
  },
  roomControl: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'var(--color-mint)',
    padding: '15px 20px',
    borderRadius: '15px',
    border: '3px solid var(--color-black)',
    marginBottom: '20px',
    flexWrap: 'wrap',
    gap: '10px',
  },
  capacityControl: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    fontSize: '1.1rem',
  },
  stepper: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
  },
  stepBtn: {
    width: '40px',
    height: '40px',
    padding: 0,
    fontSize: '1.5rem',
    lineHeight: 1,
    fontFamily: 'inherit',
    fontWeight: 'bold',
    backgroundColor: 'var(--color-yellow)',
    color: 'var(--color-black)',
    border: '3px solid var(--color-black)',
    borderRadius: '12px',
  },
  stepBtnSmall: {
    width: '32px',
    height: '32px',
    fontSize: '1.2rem',
    borderWidth: '2px',
    borderRadius: '10px',
  },
  stepValue: {
    minWidth: '52px',
    textAlign: 'center',
    fontWeight: 'bold',
  },
  addRoomBtn: {
    padding: '8px 15px',
    fontSize: '1rem',
    backgroundColor: 'var(--color-blue)',
    color: 'white',
  },
  addRoomCard: {
    backgroundColor: 'var(--color-mint)',
    padding: '15px',
    textAlign: 'center',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    border: '3px dashed var(--color-black)',
  },
  roomListGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
    gap: '15px',
    flex: 1,
    alignContent: 'start',
  },
  modeTag: {
    marginLeft: '15px',
    fontSize: '1rem',
    backgroundColor: 'var(--color-blue)',
    color: 'white',
    padding: '6px 16px',
    borderRadius: '15px',
    border: '3px solid var(--color-black)',
    display: 'inline-block',
    verticalAlign: 'middle',
    whiteSpace: 'nowrap',
  },
  modeIntro: {
    textAlign: 'center',
    marginBottom: '25px',
  },
  modeIntroSub: {
    margin: '8px 0 0 0',
    color: '#666',
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
  },
  modeCardGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
    gap: '20px',
    alignContent: 'start',
  },
  modeCard: {
    padding: '25px 20px',
    textAlign: 'center',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '10px',
  },
  modeCardTitle: {
    margin: 0,
    fontSize: '1.4rem',
  },
  modeCardDesc: {
    margin: 0,
    fontSize: '1rem',
    lineHeight: 1.5,
    wordBreak: 'keep-all',
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
  },
  modeCardHint: {
    margin: 0,
    fontSize: '0.9rem',
    color: '#666',
    wordBreak: 'keep-all',
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
  },
  roomCard: {
    backgroundColor: 'var(--color-white)',
    padding: '15px',
    textAlign: 'center',
    position: 'relative', // x 버튼 위치를 위해
  },
  roomDeleteBtn: {
    position: 'absolute',
    top: '5px',
    right: '5px',
    backgroundColor: 'var(--color-red)',
    color: 'white',
    border: '2px solid var(--color-black)',
    borderRadius: '50%',
    width: '24px',
    height: '24px',
    fontSize: '0.8rem',
    cursor: 'pointer',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 0,
  },
  flagCount: {
    marginTop: '8px',
    fontSize: '1.5rem',
    fontWeight: 'bold',
    whiteSpace: 'nowrap',
  },
  participantCount: {
    fontSize: '1.2rem',
    fontWeight: 'bold',
    color: 'var(--color-blue)',
    whiteSpace: 'nowrap',
  },
  actionArea: {
    marginTop: '30px',
    display: 'flex',
    justifyContent: 'center',
  },
  actionColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    width: '100%',
    gap: '15px',
  },
  durationBox: {
    width: '100%',
    maxWidth: '500px',
    backgroundColor: 'var(--color-mint)',
    border: '3px solid var(--color-black)',
    borderRadius: '15px',
    padding: '15px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  durationTitle: {
    margin: 0,
    fontSize: '1.1rem',
  },
  presetRow: {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
  },
  presetBtn: {
    flex: 1,
    minWidth: '70px',
    padding: '10px 0',
    fontSize: '1rem',
  },
  directRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
  },
  minuteInput: {
    width: '80px',
    padding: '8px 10px',
    fontSize: '1rem',
    fontFamily: 'inherit',
    border: '3px solid var(--color-black)',
    borderRadius: '10px',
    textAlign: 'center',
  },
  addTimeRow: {
    width: '100%',
    maxWidth: '500px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    flexWrap: 'wrap',
    backgroundColor: 'var(--color-mint)',
    border: '3px solid var(--color-black)',
    borderRadius: '15px',
    padding: '15px',
  },
  addTimeBtn: {
    backgroundColor: 'var(--color-yellow)',
    fontSize: '1.2rem',
    padding: '15px 30px',
    width: '100%',
    maxWidth: '500px',
  },
  addTimeConfirmBtn: {
    backgroundColor: 'var(--color-blue)',
    color: 'white',
    padding: '10px 20px',
    fontSize: '1rem',
  },
  addTimeCancelBtn: {
    backgroundColor: 'var(--color-white)',
    padding: '10px 20px',
    fontSize: '1rem',
  },
  startAllBtn: {
    backgroundColor: 'var(--color-red)',
    color: 'white',
    fontSize: '1.5rem',
    padding: '20px 40px',
    width: '100%',
    maxWidth: '500px',
  },
  endGameBtn: {
    backgroundColor: 'var(--color-red)',
    color: 'white',
    fontSize: '1.2rem',
    padding: '15px 30px',
    width: '100%',
    maxWidth: '500px',
  },
  playingNotice: {
    backgroundColor: 'var(--color-blue)',
    color: 'white',
    fontSize: '2rem',
    fontWeight: 'bold',
    padding: '20px',
    borderRadius: '15px',
    textAlign: 'center',
    width: '100%',
  }
};
