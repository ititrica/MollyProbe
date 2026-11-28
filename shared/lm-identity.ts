// Class IDs and labels are from the pinned Ikaleio/lm-detector reference bank.
import bank from '../server/vendor/lm-detector/bank.json';

const names = new Map(bank.models.map(model => [model.id, model.display_name]));
export function lmClassName(id: string) {
  return names.get(id) ?? id;
}

const normalize = (id: string) => id.toLowerCase().replace(/[. _-]/g, '');
const ids = new Map<string, string>();
for (const model of bank.models) {
  ids.set(normalize(model.id), model.id);
  ids.set(normalize(model.display_name), model.id);
}
// The 2026-10-08 bank revision enrolled both requested models under this class.
ids.set(normalize('gpt-6.1-sol'), 'gpt-6-astra');

export function referenceFor(requested: string) {
  const name = requested.trim().split(':')[0];
  const id = name.split('/').pop()!;
  return ids.get(normalize(name)) ?? ids.get(normalize(id))
    ?? ids.get(normalize(id.replace(/-\d{4}-?\d{2}-?\d{2}$/, '')));
}
