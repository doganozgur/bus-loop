/**
 * Theme configuration isolated in one module so visual re-skinning
 * (e.g., swapping Bus Park -> Marina / Airport / Space) requires only editing this file.
 */
export interface GameTheme {
  id: string;
  skyColor: number;
  grassColor: number;
  grassDarkColor: number;
  lotFloorColor: number;
  lotBorderColor: number;
  dockAsphaltColor: number;
  loopPathColor: number;
  loopBorderColor: number;
  vipSlotColor: number;
  standardSlotColor: number;
  lockedSlotColor: number;
  exhaustColor: number;
}

export const BUS_PARK_THEME: GameTheme = {
  id: 'bus_park',
  skyColor: 0x58b96a,
  grassColor: 0x58b96a,
  grassDarkColor: 0x459e56,
  lotFloorColor: 0x8b95a5,
  lotBorderColor: 0x737e8f,
  dockAsphaltColor: 0x4c5666,
  loopPathColor: 0xeef2f6,
  loopBorderColor: 0xcbd5e1,
  vipSlotColor: 0xf59e0b,
  standardSlotColor: 0xf8fafc,
  lockedSlotColor: 0x22c55e,
  exhaustColor: 0xffffff,
};
