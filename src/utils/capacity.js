import { PLANETS } from '../data/planets';

// 방 정원. 세션에 정한 값이 모든 방의 기본이고, 방마다 따로 정한 값이 있으면 그것이 우선한다.
// 값이 없는 예전 세션은 6명으로 본다.
export const DEFAULT_CAPACITY = 6;
export const MIN_CAPACITY = 2;
export const MAX_CAPACITY = PLANETS.length;

export const clampCapacity = (n) => Math.min(MAX_CAPACITY, Math.max(MIN_CAPACITY, n));

export const getSessionCapacity = (session) => session?.maxPlayers ?? DEFAULT_CAPACITY;
export const getRoomCapacity = (session, room) => room?.maxPlayers ?? getSessionCapacity(session);
