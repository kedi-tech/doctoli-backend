/** Comparing medicine names as people type them: "Paracetamol 500mg" is "Paracétamol 500 mg". */

const fold = (value) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export function isSameMedicine(a, b) {
  return fold(a.name) === fold(b.name) && fold(a.form ?? '') === fold(b.form ?? '');
}

const firstWord = (name) => fold(name.trim().split(/\s+/)[0] ?? '');

/** Same molecule or brand, whatever the dose or the box: what a reviewer compares against. */
export function isSimilarMedicine(a, b) {
  return firstWord(a.name) !== '' && firstWord(a.name) === firstWord(b.name);
}
