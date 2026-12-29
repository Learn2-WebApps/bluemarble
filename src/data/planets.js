// 참가자가 고르는 행성(캐릭터) 목록. 한 방에서 색은 한 명만 쓸 수 있으므로
// 방 정원은 이 개수를 넘을 수 없다. (utils/capacity.js 의 MAX_CAPACITY)
// id 는 Firestore 에 저장되고, 화면에서는 index.css 의 --color-{id} 로 그린다.
// 앞의 6종이 기본이고, 정원이 6명을 넘으면 뒤의 색이 순서대로 추가된다.
export const PLANETS = [
  { id: 'red', color: 'var(--color-red)', label: '레드 행성' },
  { id: 'blue', color: 'var(--color-blue)', label: '블루 행성' },
  { id: 'mint', color: 'var(--color-mint)', label: '민트 행성' },
  { id: 'yellow', color: 'var(--color-yellow)', label: '옐로우 행성' },
  { id: 'pink', color: 'var(--color-pink)', label: '핑크 행성' },
  { id: 'rainbow', color: 'rainbow', label: '무지개 행성' },
  { id: 'purple', color: 'var(--color-purple)', label: '퍼플 행성' },
  { id: 'lime', color: 'var(--color-lime)', label: '라임 행성' },
  { id: 'brown', color: 'var(--color-brown)', label: '브라운 행성' },
  { id: 'navy', color: 'var(--color-navy)', label: '네이비 행성' }
];

const BASE_PLANET_COUNT = 6;

// 정원이 6명 이하여도 고르는 재미를 위해 기본 6종은 항상 보여 준다.
export const planetsForCapacity = (capacity) =>
  PLANETS.slice(0, Math.max(BASE_PLANET_COUNT, capacity));
