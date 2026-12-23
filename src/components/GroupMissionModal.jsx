import React, { useState, useEffect } from 'react';
import { updateDoc } from 'firebase/firestore';

// 그룹(전원 예측) 모드 전용 미션 모달.
// 1:1 모드의 MissionModal 과 역할이 반대다. 주사위를 굴린 사람이 "주인공"이 되어
// 자기 답을 고르고, 나머지 전원이 각자 그 답을 예측한다. 합의는 필요 없다.
//
// 두 모드가 한 파일 안에서 분기하면 양쪽이 서로를 깨뜨리기 쉬워 파일을 아예 나눠 두었다.
// 이 파일은 MissionModal 을 참조하지 않으며, 그 반대도 마찬가지다.

const SUCCESS_COLOR = '#1565C0';
const FAIL_COLOR = '#C62828';

export default function GroupMissionModal({ isOpen, missionState, players, myPlayerId, gameStateRef, onClose }) {
  const [localChoice, setLocalChoice] = useState(null);
  const [now, setNow] = useState(Date.now());

  // 새 미션이 열리면 내 선택을 비운다.
  useEffect(() => {
    if (isOpen) setLocalChoice(null);
  }, [isOpen, missionState?.spaceId, missionState?.activePlayerId]);

  // 남은 시간 표시용 1초 틱. 마감 처리 자체는 GameBoard 가 맡는다.
  useEffect(() => {
    if (!isOpen) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isOpen]);

  if (!isOpen || !missionState || !missionState.data) return null;

  const { activePlayerId, data, actualAnswer, deadlineAt } = missionState;
  const predictions = missionState.predictions || {};
  const predictorIds = missionState.predictorIds || [];

  // 주인공 = 주사위를 굴린 사람. 나머지가 이 사람의 답을 맞힌다.
  const hero = players.find(p => p.id === activePlayerId);
  if (!hero) return null;

  const isHero = myPlayerId === activePlayerId;
  const isPredictor = predictorIds.includes(myPlayerId);

  const pendingIds = predictorIds.filter(id => predictions[id] === undefined);
  const allSubmitted = pendingIds.length === 0;
  const timeUp = deadlineAt ? now >= deadlineAt : false;
  // 주인공 답이 나오고, 전원이 제출했거나 시간이 다 되면 공개한다.
  const revealed = actualAnswer !== null && actualAnswer !== undefined && (allSubmitted || timeUp);

  const secondsLeft = deadlineAt ? Math.max(0, Math.ceil((deadlineAt - now) / 1000)) : null;

  const nameOf = (id) => players.find(p => p.id === id)?.name || '???';
  const colorOf = (id) => players.find(p => p.id === id)?.character?.color || 'var(--color-black)';

  const myChoice = isHero ? actualAnswer : predictions[myPlayerId];
  const iHaveSubmitted = myChoice !== undefined && myChoice !== null;

  const handleSubmit = async () => {
    if (localChoice === null || iHaveSubmitted || revealed) return;
    if (isHero) {
      await updateDoc(gameStateRef, { 'missionState.actualAnswer': localChoice });
    } else if (isPredictor) {
      await updateDoc(gameStateRef, { [`missionState.predictions.${myPlayerId}`]: localChoice });
    }
  };

  const displayQuestion = () => {
    let q = data.question;
    const tName = hero.name.endsWith('님') ? hero.name : `${hero.name}님`;
    q = q.replace(/OO님/g, tName);
    q = q.replace(/\s*나는\?$/, '');
    q = q.replace(/\s*나의 대처는\?$/, '');
    q = q.replace(/(^|\s)내가($|\s)/g, `$1${tName}이(가)$2`);
    q = q.replace(/(^|\s)나의($|\s)/g, `$1${tName}의$2`);
    q = q.trim();
    if (!q.endsWith('?')) q += '?';
    if (q.includes(tName)) return q;
    return `${q}\n\n이때, ${tName}의 행동은?`;
  };

  // ── 결과 집계 ────────────────────────────────────────────────
  const correctIds = predictorIds.filter(id => predictions[id] === actualAnswer);
  const submittedValues = predictorIds
    .filter(id => predictions[id] !== undefined)
    .map(id => predictions[id]);
  // 만장일치 보너스: 예측자 전원이 제출했고, 전부 같은 답이고, 그게 정답일 때.
  // 시간 초과로 한 명이라도 빠지면 성립하지 않는다.
  const isUnanimous =
    allSubmitted &&
    submittedValues.length > 0 &&
    submittedValues.every(v => v === submittedValues[0]) &&
    submittedValues[0] === actualAnswer;

  const renderOptions = (interactive) => (
    <div className="mission-options" style={styles.optionsList}>
      {data.options.map((opt, i) => {
        if (interactive) {
          return (
            <button
              key={i}
              className="btn-wobbly"
              style={{
                ...styles.optionBtn,
                backgroundColor: localChoice === i ? 'var(--color-yellow)' : 'var(--color-white)',
                border: localChoice === i
                  ? `4px solid ${isHero ? 'var(--color-pink)' : 'var(--color-blue)'}`
                  : '3px solid var(--color-black)'
              }}
              onClick={() => setLocalChoice(i)}
            >
              {opt}
            </button>
          );
        }

        // 공개 화면: 선택지마다 그걸 고른 사람 이름을 전부 붙인다.
        // 이 화면이 다음 토의의 연료가 되므로 누가 뭘 골랐는지 숨기지 않는다.
        const pickedBy = predictorIds.filter(id => predictions[id] === i);
        const isAnswer = i === actualAnswer;

        const btnStyle = {
          ...styles.optionBtn,
          pointerEvents: 'none',
          minHeight: '60px',
        };
        if (isAnswer) {
          btnStyle.backgroundColor = 'var(--color-mint)';
          btnStyle.border = '5px solid var(--color-pink)';
        } else {
          btnStyle.backgroundColor = 'rgba(255,255,255,0.7)';
          btnStyle.color = '#555';
          btnStyle.boxShadow = 'none';
          btnStyle.transform = 'none';
        }

        return (
          <div key={i} style={styles.optionRow}>
            <button className="btn-wobbly" style={btnStyle}>{opt}</button>
            {isAnswer && (
              <span style={styles.answerBadge}>{hero.name}님의 답!</span>
            )}
            {pickedBy.length > 0 && (
              <div style={styles.nameChips}>
                {pickedBy.map(id => (
                  <span
                    key={id}
                    style={{
                      ...styles.nameChip,
                      backgroundColor: isAnswer ? 'var(--color-blue)' : 'var(--color-white)',
                      color: isAnswer ? 'white' : '#555',
                    }}
                  >
                    {nameOf(id)}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="mission-overlay" style={styles.overlay}>
      <div className="card-wobbly mission-modal" style={styles.modal}>
        <div className="mission-category" style={{ ...styles.categoryBadge, backgroundColor: data.color }}>
          {data.category}
        </div>

        {!revealed && secondsLeft !== null && (
          <div style={{
            ...styles.countdown,
            backgroundColor: secondsLeft <= 10 ? 'var(--color-red)' : 'var(--color-blue)',
          }}>
            ⏱ {secondsLeft}초
          </div>
        )}

        <p className="mission-question" style={styles.question}>{displayQuestion()}</p>

        {!revealed ? (
          <div style={styles.phaseContainer}>
            {!iHaveSubmitted && (isHero || isPredictor) ? (
              <>
                <h3 className="mission-instruction" style={styles.instruction}>
                  {isHero
                    ? '실제로 어떻게 행동하실 건가요?'
                    : `${hero.name}님의 선택을 예측해보세요!`}
                </h3>
                {renderOptions(true)}
                <button
                  className="btn-wobbly mission-confirm"
                  style={{ ...styles.confirmBtn, opacity: localChoice === null ? 0.5 : 1 }}
                  disabled={localChoice === null}
                  onClick={handleSubmit}
                >
                  확인
                </button>
              </>
            ) : (
              <h3 className="mission-instruction" style={styles.instruction}>
                {iHaveSubmitted ? '선택 완료! 다른 사람들을 기다리는 중... ⏳' : '이번 턴은 구경해 주세요 👀'}
              </h3>
            )}

            {/* 제출 현황을 이름까지 보여 준다. 누가 안 골랐는지 보이는 것만으로
                참여 압력이 생기므로 숫자만 세지 않는다. */}
            <div style={styles.statusBox}>
              <div style={styles.statusLine}>
                <strong>주인공 {hero.name}님</strong>
                <span style={{ color: actualAnswer !== null && actualAnswer !== undefined ? SUCCESS_COLOR : '#888' }}>
                  {actualAnswer !== null && actualAnswer !== undefined ? '✅ 완료' : '⏳ 고르는 중'}
                </span>
              </div>
              <div style={styles.statusLine}>
                <strong>예측 {predictorIds.length - pendingIds.length} / {predictorIds.length}명</strong>
              </div>
              {pendingIds.length > 0 && (
                <div style={styles.nameChips}>
                  {pendingIds.map(id => (
                    <span key={id} style={{ ...styles.nameChip, backgroundColor: 'var(--color-white)', color: '#888' }}>
                      {nameOf(id)} 대기
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div style={styles.phaseContainer}>
            <h3 style={{ ...styles.resultHeadline, color: correctIds.length > 0 ? SUCCESS_COLOR : FAIL_COLOR }}>
              {correctIds.length > 0
                ? `${correctIds.length}명 적중! 🎯`
                : '아무도 못 맞혔습니다! 💦'}
            </h3>

            {isUnanimous && (
              <div style={styles.unanimousBanner}>
                🎉 전원 일치 정답! 보너스 깃발 +1
              </div>
            )}

            {correctIds.length > 0 && (
              <p style={styles.correctNames}>
                {correctIds.map((id, idx) => (
                  <span key={id}>
                    <strong style={{ color: colorOf(id) }}>{nameOf(id)}</strong>
                    {idx < correctIds.length - 1 ? ', ' : ''}
                  </span>
                ))}
                <span>님 깃발 획득! 🚩</span>
              </p>
            )}

            {renderOptions(false)}

            {isHero ? (
              <button
                className="btn-wobbly"
                style={styles.nextTurnBtn}
                onClick={onClose}
              >
                다음 턴으로
              </button>
            ) : (
              <h3 style={styles.waitingNotice}>{hero.name}님이 턴을 넘기기를 기다리는 중...</h3>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const styles = {
  overlay: {
    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, height: '100dvh',
    backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 1000,
    display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px',
  },
  modal: {
    width: '100%', maxWidth: '600px', maxHeight: '90dvh', overflowY: 'auto',
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    backgroundColor: 'var(--color-yellow)', padding: '30px 20px',
  },
  categoryBadge: {
    padding: '5px 20px', borderRadius: '20px', border: '3px solid var(--color-black)',
    color: 'var(--color-black)', fontWeight: 'bold', fontSize: '1.2rem',
    marginBottom: '15px', boxShadow: '2px 2px 0 var(--color-black)',
  },
  countdown: {
    color: 'white', fontWeight: 'bold', fontSize: '1.3rem',
    padding: '6px 20px', borderRadius: '20px', border: '3px solid var(--color-black)',
    marginBottom: '15px', boxShadow: '2px 2px 0 var(--color-black)',
  },
  question: {
    fontSize: '1.6rem', fontWeight: 'bold', color: 'var(--color-black)',
    textAlign: 'center', marginBottom: '25px', wordBreak: 'keep-all', whiteSpace: 'pre-wrap',
  },
  phaseContainer: { width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' },
  resultHeadline: {
    fontSize: '2.2rem', fontWeight: 'bold', textAlign: 'center',
    marginTop: 0, marginBottom: '15px', textShadow: 'none',
  },
  unanimousBanner: {
    backgroundColor: 'var(--color-mint)', border: '3px solid var(--color-black)',
    borderRadius: '15px', padding: '12px 25px', marginBottom: '15px',
    fontWeight: 'bold', fontSize: '1.2rem', textAlign: 'center',
    boxShadow: '3px 3px 0 var(--color-black)',
  },
  correctNames: {
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
    fontSize: '1.1rem', fontWeight: 'bold', textAlign: 'center',
    margin: '0 0 20px 0', wordBreak: 'keep-all',
  },
  waitingNotice: {
    marginTop: '30px', color: '#555', textShadow: 'none',
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
  },
  instruction: {
    fontSize: '1.4rem', color: 'var(--color-black)', textAlign: 'center',
    marginBottom: '20px', textShadow: 'none', wordBreak: 'keep-all',
  },
  optionsList: { width: '100%', display: 'flex', flexDirection: 'column', gap: '12px' },
  optionRow: { position: 'relative', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' },
  optionBtn: {
    width: '100%', fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
    fontSize: '1.15rem', fontWeight: '600', padding: '15px',
    backgroundColor: 'var(--color-white)', whiteSpace: 'normal', wordBreak: 'keep-all',
  },
  confirmBtn: {
    marginTop: '15px', padding: '12px 30px', fontSize: '1.3rem',
    backgroundColor: 'var(--color-blue)', color: 'white', alignSelf: 'center',
  },
  nextTurnBtn: {
    marginTop: '30px', backgroundColor: 'var(--color-mint)',
    padding: '15px 40px', fontSize: '1.2rem',
  },
  answerBadge: {
    position: 'absolute', top: '-12px', right: '5px',
    backgroundColor: 'var(--color-pink)', color: 'var(--color-white)',
    padding: '5px 14px', borderRadius: '15px', border: '3px solid var(--color-black)',
    fontWeight: 'bold', fontSize: '0.9rem', transform: 'rotate(8deg)',
    boxShadow: '2px 2px 0 var(--color-black)', zIndex: 5, wordBreak: 'keep-all',
  },
  nameChips: {
    display: 'flex', flexWrap: 'wrap', gap: '6px',
    justifyContent: 'center', marginTop: '8px',
  },
  nameChip: {
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
    fontSize: '0.9rem', fontWeight: 'bold',
    padding: '4px 12px', borderRadius: '12px',
    border: '2px solid var(--color-black)', wordBreak: 'keep-all',
  },
  statusBox: {
    width: '100%', marginTop: '20px', padding: '15px',
    backgroundColor: 'rgba(255,255,255,0.75)', borderRadius: '15px',
    border: '3px solid var(--color-black)',
    fontFamily: '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif',
  },
  statusLine: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    fontSize: '1rem', marginBottom: '6px',
  },
};
