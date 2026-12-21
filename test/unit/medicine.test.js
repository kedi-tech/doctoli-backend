import { describe, expect, it } from 'vitest';
import { isSameMedicine, isSimilarMedicine } from '../../src/domain/medicine.js';

describe('medicine names', () => {
  it('ignores accents, case and spacing', () => {
    expect(isSameMedicine({ name: 'Paracetamol 500mg', form: 'Comprimé, boîte de 16' }, { name: 'Paracétamol 500 mg', form: 'comprimé, boîte de 16' })).toBe(true);
  });
  it('keeps doses and boxes apart', () => {
    expect(isSameMedicine({ name: 'Paracétamol 500 mg', form: 'sirop' }, { name: 'Paracétamol 500 mg', form: 'comprimé' })).toBe(false);
    expect(isSameMedicine({ name: 'Paracétamol 1 g', form: 'comprimé' }, { name: 'Paracétamol 500 mg', form: 'comprimé' })).toBe(false);
  });
  it('finds the same molecule at another dose', () => {
    expect(isSimilarMedicine({ name: 'paracetamol 1 g' }, { name: 'Paracétamol 500 mg' })).toBe(true);
    expect(isSimilarMedicine({ name: 'Ibuprofène 400 mg' }, { name: 'Paracétamol 500 mg' })).toBe(false);
  });
});
