import React, { useMemo } from 'react';
import Planet from './Planet';

// 어두운 행성 색 위에서는 순위 글자를 흰색으로 써야 읽힌다.
const DARK_COLORS = ['var(--color-navy)', 'var(--color-brown)'];

export default function ResultScreen({ players, landOwnership, onHome }) {
  
  const rankings = useMemo(() => {
    // 1. 플레이어별 깃발 개수 합산
    const flagCounts = {};
    players.forEach(p => {
      flagCounts[p.id] = 0;
    });

    Object.values(landOwnership).forEach(spaceMap => {
      Object.entries(spaceMap).forEach(([playerId, count]) => {
        if (flagCounts[playerId] !== undefined) {
          flagCounts[playerId] += count;
        }
      });
    });

    // 2. 플레이어 배열에 깃발 개수 매핑 후 내림차순 정렬
    const rankedPlayers = players.map(p => ({
      ...p,
      flags: flagCounts[p.id]
    })).sort((a, b) => b.flags - a.flags);

    return rankedPlayers;
  }, [players, landOwnership]);

  // 인원이 많으면 여백을 줄여 순위가 한 번에 더 많이 보이게 한다.
  const compact = rankings.length > 6;

  return (
    <div style={styles.overlay}>
      <div className="card-wobbly" style={{ ...styles.modal, ...(compact ? { padding: '20px 25px' } : {}) }}>
        <h1 style={styles.title}>게임 종료! 🎉</h1>
        <p style={{ ...styles.subtitle, ...(compact ? { marginBottom: '10px' } : {}) }}>우주 탐험의 최종 결과를 확인하세요</p>

        <div style={{ ...styles.rankingList, ...(compact ? { gap: '10px', marginBottom: '15px' } : {}) }}>
          {rankings.map((p, index) => {
            const isFirst = index === 0;
            return (
              <div 
                key={p.id} 
                className={isFirst ? "wobbly-hover" : ""}
                style={{ 
                  ...styles.rankItem, 
                  ...(isFirst ? styles.firstPlace : {}),
                  ...(compact ? { padding: isFirst ? '12px 20px' : '6px 20px' } : {}),
                  borderColor: p.character?.color || 'var(--color-white)'
                }}
              >
                <div style={styles.rankInfo}>
                  <div style={{
                    ...styles.rankBadge,
                    backgroundColor: p.character?.color || 'var(--color-white)',
                    ...(DARK_COLORS.includes(p.character?.color) ? { color: 'white', textShadow: 'none' } : {}),
                  }}>
                    {isFirst ? '👑 1위' : `${index + 1}위`}
                  </div>
                  <div className="result-player-info">
                    <Planet 
                      color={p.character?.color || 'var(--color-white)'} 
                      width={isFirst ? 60 : 40} 
                      height={isFirst ? 60 : 40} 
                      isLocked={false} 
                      ringColor="var(--color-black)"
                    />
                    <div style={styles.playerName}>
                      {p.name}
                    </div>
                  </div>
                </div>
                <div style={styles.score}>
                  <strong>{p.flags}개</strong>
                </div>
              </div>
            );
          })}
        </div>

        <button className="btn-wobbly" style={styles.homeBtn} onClick={onHome}>
          시작 화면으로 돌아가기
        </button>
      </div>
    </div>
  );
}

const styles = {
  overlay: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.85)',
    zIndex: 2000,
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: '20px',
  },
  modal: {
    width: '100%',
    maxWidth: '600px',
    maxHeight: '100%',
    backgroundColor: 'var(--color-blue)',
    padding: '40px 30px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  title: {
    fontSize: '3rem',
    color: 'var(--color-yellow)',
    marginBottom: '10px',
    textShadow: '3px 3px 0 var(--color-black)',
  },
  subtitle: {
    fontSize: '1.2rem',
    color: 'var(--color-white)',
    marginBottom: '40px',
  },
  rankingList: {
    width: '100%',
    // 인원이 많으면 순위 목록만 스크롤한다. 여백은 1위 카드의 확대·그림자가 잘리지 않게 둔 것.
    flex: '0 1 auto',
    minHeight: 0,
    overflowY: 'auto',
    padding: '10px 18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '15px',
    marginBottom: '40px',
  },
  rankItem: {
    display: 'flex',
    flexShrink: 0,
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'var(--color-white)',
    padding: '15px 20px',
    borderRadius: '15px',
    border: '4px solid var(--color-black)',
    boxShadow: '4px 4px 0 var(--color-black)',
  },
  firstPlace: {
    padding: '25px 20px',
    transform: 'scale(1.05)',
    backgroundColor: 'var(--color-yellow)',
    borderWidth: '5px',
    boxShadow: '6px 6px 0 var(--color-black)',
    zIndex: 1,
  },
  rankInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: '15px',
  },
  rankBadge: {
    padding: '5px 15px',
    borderRadius: '20px',
    border: '3px solid var(--color-black)',
    fontWeight: '900',
    fontSize: 'clamp(1rem, 4vw, 1.2rem)',
    color: 'var(--color-black)',
    textShadow: '1px 1px 0 rgba(255,255,255,0.5)',
    whiteSpace: 'nowrap',
  },
  playerName: {
    fontSize: 'clamp(1.1rem, 4vw, 1.5rem)',
    fontWeight: 'bold',
    color: 'var(--color-black)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: '120px',
  },
  score: {
    fontSize: 'clamp(1.2rem, 5vw, 1.8rem)',
    color: 'var(--color-black)',
    whiteSpace: 'nowrap',
    marginLeft: 'auto',
  },
  homeBtn: {
    width: '100%',
    padding: '15px',
    fontSize: '1.5rem',
    backgroundColor: '#E0E0E0',
    color: 'var(--color-black)',
  }
};
