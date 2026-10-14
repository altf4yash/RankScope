/** Dollars as the screens show them, with rupees alongside (about ₹88 to the dollar). */
export function usd(value) {
  const dollars = Number(value) || 0;
  const rupees = Math.round(dollars * 88);
  return `$${dollars < 1 ? dollars.toFixed(2) : dollars.toFixed(2).replace(/\.00$/, '')} (₹${rupees.toLocaleString('en-IN')})`;
}

/** Why a premium option cannot be used right now, or null. */
export function premiumBlocker(status, service) {
  if (!status) return 'Loading…';
  if (service === 'fal' && !status.fal) return 'Add the fal.ai API key in Settings → Marketing → Media';
  if (service === 'elevenlabs' && !status.elevenlabs) return 'Add the ElevenLabs API key in Settings → Marketing → Media';
  if (!status.budgetUsd) return 'Set a monthly premium budget in Brand → Brand kit → Premium';
  if (status.remainingUsd <= 0) return "This month's premium budget is used up";
  return null;
}
