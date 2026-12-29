import { useState, useEffect } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { getRoomCapacity } from './capacity';

// 한 방의 정원을 실시간으로 읽는다. 강사가 −/+ 로 바꾸면 참가자 화면에도 바로 반영된다.
export function useRoomCapacity(code, roomId) {
  const [session, setSession] = useState(null);
  const [room, setRoom] = useState(null);

  useEffect(() => {
    if (!code || !roomId) return;
    const unsubSession = onSnapshot(doc(db, 'sessions', code), (snap) => setSession(snap.data() ?? null));
    const unsubRoom = onSnapshot(doc(db, 'sessions', code, 'rooms', roomId), (snap) => setRoom(snap.data() ?? null));
    return () => {
      unsubSession();
      unsubRoom();
    };
  }, [code, roomId]);

  return getRoomCapacity(session, room);
}
