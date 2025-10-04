export const NONE = -1;

export const PROMO_ROLES = [undefined, 'knight', 'bishop', 'rook', 'queen'] as const;
export type PromoRole = (typeof PROMO_ROLES)[number];

export const encodeMove = (from: number, to: number, promo = 0): number =>
  (from | (to << 6) | (promo << 12)) & 0xffff;

export const moveFrom = (m: number): number => m & 63;
export const moveTo = (m: number): number => (m >> 6) & 63;
export const movePromo = (m: number): number => (m >> 12) & 7;

export const promoCode = (role: string | undefined): number => {
  const i = PROMO_ROLES.indexOf(role as PromoRole);
  return i > 0 ? i : 0;
};
