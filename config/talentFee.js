// All stored and gateway amounts are integer paise.
export const LEGACY_TALENT_FEE = 10000;
export const DEFAULT_TALENT_FEE = 100;
export const MAX_TALENT_FEE = 10000000;
export const validTalentFee = value => Number.isSafeInteger(value) && value >= 100 && value <= MAX_TALENT_FEE;
function amount(value) {
  if (!validTalentFee(value)) throw new RangeError('Invalid stored registration fee');
  return value;
}
export const settingsFee = settings => amount(settings?.feePaise ?? DEFAULT_TALENT_FEE);
export const registrationFee = registration => amount(registration?.amountPaise ?? LEGACY_TALENT_FEE);
