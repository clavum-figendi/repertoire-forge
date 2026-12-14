// Maia-2 pools every player at or above 2000. For individual higher
// ratings use Maia-3, which accepts scalar self_elo and oppo_elo inputs.
export const MAIA_RATING = 2000;
export const MAIA_MODEL_BYTES = 93246338;
export const MAIA_RUNTIME_BYTES = 12361745;
export const MAIA_MODEL_SHA256 = '027ddb8c1a8b7235b6e51827cffe325f9cb95fd4523dce65a131547c034ccfc9';
export const models = {
  2: { bytes: MAIA_MODEL_BYTES, hash: MAIA_MODEL_SHA256 },
  3: { bytes: 22550022, hash: 'f7bd01b3e41dceb5e93eb9f4c61e9c4db8b35411effd1d8c984b006cd74bb804' },
};
export const maiaRatings = Array.from({ length: 19 }, (_, i) => 1000 + i * 100);
export function modelFor(rating) {
  if (!maiaRatings.includes(rating)) throw new Error('Invalid Maia rating. Choose 1000–2800 in steps of 100.');
  return rating > 2000 ? 3 : 2;
}
export function ratingLabel(rating) {
  if (rating === 1000) return 'Below 1100';
  if (rating === 2000) return '2000+';
  return rating > 2000 ? String(rating) : `${rating}–${rating + 99}`;
}
