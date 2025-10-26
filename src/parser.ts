export interface GameIndexEntry {}

const EVENT = [0x5b, 0x45, 0x76, 0x65, 0x6e, 0x74];

const isEventTagAt = (b: Uint8Array, i: number): boolean => {
  for (let k = 0; k < EVENT.length; k++) if (b[i + k] !== EVENT[k]) return false;
  const after = b[i + EVENT.length];
  return after === 0x20 || after === 0x09;
};
