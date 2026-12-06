/* DEADPIXEL recorded filter rituals.
 *
 * A ritual is an ordered list of filter steps recorded from the Signal panel
 * and saved locally. Storage is intentionally tiny and defensive: malformed
 * records are dropped and a quota/private-mode failure never breaks the shell.
 */

export const ACTION_STORAGE_KEY = 'deadpixel.actions';
const MAX_ACTIONS = 50;
const MAX_STEPS = 32;

function defaultStorage() {
  try { return typeof localStorage === 'undefined' ? null : localStorage; }
  catch (_) { return null; }
}

export function validStep(step) {
  return !!step && typeof step === 'object' &&
    typeof step.filter === 'string' && step.filter.length > 0;
}

export function validAction(action) {
  return !!action && typeof action === 'object' &&
    typeof action.id === 'string' && action.id.length > 0 &&
    typeof action.name === 'string' && action.name.length > 0 &&
    Array.isArray(action.steps) && action.steps.length > 0 &&
    action.steps.length <= MAX_STEPS && action.steps.every(validStep);
}

export function listActions(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(ACTION_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(validAction).slice(0, MAX_ACTIONS) : [];
  } catch (_) {
    return [];
  }
}

export function saveActions(actions, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    const safe = (Array.isArray(actions) ? actions : []).filter(validAction).slice(0, MAX_ACTIONS);
    storage.setItem(ACTION_STORAGE_KEY, JSON.stringify(safe));
    return true;
  } catch (_) {
    return false;
  }
}

export function upsertAction(action, storage = defaultStorage()) {
  if (!validAction(action)) return false;
  const next = [action, ...listActions(storage).filter((entry) => entry.id !== action.id)];
  return saveActions(next, storage);
}

export function removeAction(id, storage = defaultStorage()) {
  return saveActions(listActions(storage).filter((entry) => entry.id !== id), storage);
}
