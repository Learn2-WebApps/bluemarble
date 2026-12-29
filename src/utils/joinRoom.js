import { collection, doc, getDocs, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { createPlayerId } from './playerIdentity';
import { getRoomCapacity } from './capacity';

export class JoinError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // 'full' | 'taken' | 'started' | 'missing'
  }
}

// 방에 새로 입장한다. 성공하면 발급한 playerId 를 돌려준다.
//
// 수업에서는 여러 명이 동시에 "준비 완료" 를 누르므로 화면에 보이는 인원만 믿으면
// 정원을 넘거나 두 명이 같은 행성을 잡을 수 있다. 그래서 방 문서의 seats 를 매번 함께
// 고쳐 써서, 동시에 들어온 요청이 한 줄로 서서 차례대로 검사받게 한다.
//   seats : [playerId, ...] 이 방에 입장한 적 있는 사람들. 나간 사람의 id 가 남아 있을 수
//           있으므로 실제 인원은 항상 플레이어 문서가 있는지로 센다.
export async function joinRoom({ code, roomId, nickname, color }) {
  const sessionRef = doc(db, 'sessions', code);
  const roomRef = doc(sessionRef, 'rooms', roomId);
  const playersRef = collection(roomRef, 'players');

  return runTransaction(db, async (tx) => {
    // 트랜잭션 안에서는 컬렉션 조회가 안 되어 명단은 밖에서 읽고, 각 문서는 안에서 다시 확인한다.
    const listed = await getDocs(playersRef);
    const [sessionSnap, roomSnap] = await Promise.all([tx.get(sessionRef), tx.get(roomRef)]);
    if (!sessionSnap.exists() || !roomSnap.exists()) {
      throw new JoinError('missing', '삭제된 방이에요. 다른 방을 골라주세요.');
    }
    if (sessionSnap.data().isStarted) {
      throw new JoinError('started', '이미 게임이 시작되어 입장할 수 없어요.');
    }

    const ids = new Set([...(roomSnap.data().seats || []), ...listed.docs.map((d) => d.id)]);
    const snaps = await Promise.all([...ids].map((id) => tx.get(doc(playersRef, id))));
    const present = snaps.filter((s) => s.exists());

    if (present.length >= getRoomCapacity(sessionSnap.data(), roomSnap.data())) {
      throw new JoinError('full', '방이 가득 찼어요. 다른 방을 골라주세요.');
    }
    if (present.some((s) => s.data().color === color)) {
      throw new JoinError('taken', '방금 다른 사람이 고른 행성이에요. 다른 행성을 골라주세요.');
    }

    let playerId = createPlayerId();
    while (ids.has(playerId)) playerId = createPlayerId();

    tx.set(doc(playersRef, playerId), { nickname, color, joinedAt: Date.now() });
    tx.update(roomRef, { seats: [...present.map((s) => s.id), playerId] });
    return playerId;
  }, { maxAttempts: 20 });
}
