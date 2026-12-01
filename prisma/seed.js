/**
 * Demo data idempotent. Fictional establishments and people, except the two
 * insurer staff accounts named in BACKEND-REQUIREMENTS §6.1.
 * Refused in production.
 */
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';

if (process.env.NODE_ENV === 'production') {
  console.error('Seed refused: NODE_ENV=production');
  process.exit(1);
}

const db = new PrismaClient();
const YEAR = 365 * 86_400_000;
const qrKey = () => randomBytes(32).toString('base64url');

const HOURS = { lun: '08:00-20:00', mar: '08:00-20:00', mer: '08:00-20:00', jeu: '08:00-20:00', ven: '08:00-20:00', sam: '09:00-18:00' };

const insurers = [
  { id: 'ins-demo', name: 'Mutuelle Démo Conakry', defaultAnnualCeiling: 5_000_000n, defaultCoverageRateBps: 8000 },
  { id: 'ins-kaloum', name: 'Assurances Kaloum Démo', defaultAnnualCeiling: 3_000_000n, defaultCoverageRateBps: 7000 },
];

const companies = [
  { id: 'ent-mines', name: 'Société Minière Démo', insurerId: 'ins-demo' },
  { id: 'ent-banque', name: 'Banque Démo de Guinée', insurerId: 'ins-demo' },
  { id: 'ent-port', name: 'Port Autonome Démo', insurerId: 'ins-kaloum' },
];

const establishments = [
  { id: 'pha-kaloum', kind: 'pharmacie', name: 'Pharmacie du Port', commune: 'Kaloum', address: 'Avenue de la République, Kaloum', lat: 9.5092, lng: -13.7122, phone: '+224620100001' },
  { id: 'pha-dixinn', kind: 'pharmacie', name: 'Pharmacie de Dixinn', commune: 'Dixinn', address: 'Route de Donka, Dixinn', lat: 9.545, lng: -13.678, phone: '+224620100002' },
  { id: 'pha-ratoma', kind: 'pharmacie', name: 'Pharmacie de Ratoma', commune: 'Ratoma', address: 'Carrefour Hamdallaye, Ratoma', lat: 9.587, lng: -13.638, phone: '+224620100003' },
  { id: 'pha-matoto', kind: 'pharmacie', name: 'Pharmacie de Matoto', commune: 'Matoto', address: 'Marché de Matoto', lat: 9.573, lng: -13.606, phone: '+224620100004' },
  { id: 'cli-demo', kind: 'clinique', name: 'Clinique Démo de Dixinn', commune: 'Dixinn', address: 'Corniche Nord, Dixinn', lat: 9.548, lng: -13.675, phone: '+224620200001', specialties: ['médecine générale', 'pédiatrie', 'gynécologie'] },
  { id: 'hop-demo', kind: 'hopital', name: 'Hôpital Démo de Conakry', commune: 'Matam', address: 'Route du Niger, Matam', lat: 9.536, lng: -13.682, phone: '+224620200002', specialties: ['urgences', 'chirurgie', 'maternité'] },
];

const network = {
  'ins-demo': ['pha-kaloum', 'pha-dixinn', 'pha-ratoma', 'cli-demo', 'hop-demo'],
  'ins-kaloum': ['pha-matoto', 'pha-kaloum', 'hop-demo'],
};

const catalogue = [
  { id: 'med-paracetamol', name: 'Paracétamol 500 mg', form: 'comprimé, boîte de 16', dispensingClass: 'libre', price: 8_000 },
  { id: 'med-ibuprofene', name: 'Ibuprofène 400 mg', form: 'comprimé, boîte de 20', dispensingClass: 'libre', price: 12_000 },
  { id: 'med-sro', name: 'Sels de réhydratation orale', form: 'sachet', dispensingClass: 'libre', price: 3_000 },
  { id: 'med-amoxicilline', name: 'Amoxicilline 500 mg', form: 'gélule, boîte de 12', dispensingClass: 'sur_ordonnance', price: 25_000 },
  { id: 'med-artemether', name: 'Artéméther-luméfantrine 20/120 mg', form: 'comprimé, boîte de 24', dispensingClass: 'sur_ordonnance', price: 45_000 },
  { id: 'med-metformine', name: 'Metformine 850 mg', form: 'comprimé, boîte de 30', dispensingClass: 'sur_ordonnance', price: 30_000 },
  { id: 'med-omeprazole', name: 'Oméprazole 20 mg', form: 'gélule, boîte de 14', dispensingClass: 'sur_ordonnance', price: 20_000 },
  { id: 'med-insuline', name: 'Insuline glargine 100 UI/ml', form: 'stylo prérempli', dispensingClass: 'sur_ordonnance', price: 350_000 },
  { id: 'med-salbutamol', name: 'Salbutamol 100 µg', form: 'aérosol doseur', dispensingClass: 'sur_ordonnance', price: 60_000 },
];

const formulary = {
  'ins-demo': [
    { id: 'med-paracetamol', covered: true },
    { id: 'med-ibuprofene', covered: false },
    { id: 'med-amoxicilline', covered: true },
    { id: 'med-artemether', covered: true, rateBps: 10_000 },
    { id: 'med-metformine', covered: true },
    { id: 'med-omeprazole', covered: true },
    { id: 'med-insuline', covered: true, pa: true },
    { id: 'med-salbutamol', covered: true, pa: true },
  ],
  'ins-kaloum': [
    { id: 'med-amoxicilline', covered: true },
    { id: 'med-artemether', covered: true },
  ],
};

const acts = [
  { act: 'consultation_generale', label: 'Consultation de médecine générale', tariff: 150_000 },
  { act: 'consultation_specialiste', label: 'Consultation de spécialiste', tariff: 250_000 },
  { act: 'echographie', label: 'Échographie', tariff: 300_000 },
  { act: 'bilan_sanguin', label: 'Bilan sanguin standard', tariff: 200_000 },
];

const staff = [
  { phone: '621000001', app: 'pharmacy', role: 'pharmacien', fullName: 'Aïssatou Diallo', establishmentId: 'pha-kaloum' },
  { phone: '621000002', app: 'pharmacy', role: 'pharmacien', fullName: 'Ousmane Barry', establishmentId: 'pha-dixinn' },
  { phone: '621000003', app: 'pharmacy', role: 'pharmacien', fullName: 'Hawa Keïta', establishmentId: 'pha-matoto' },
  { phone: '622000001', app: 'courier', role: 'coursier', fullName: 'Mamadou Bah', courier: { id: 'cou-demo1', badge: 'C1000001' } },
  { phone: '622000002', app: 'courier', role: 'coursier', fullName: 'Sékou Condé', courier: { id: 'cou-demo2', badge: 'C1000002' } },
  { phone: '623000001', app: 'clinic', role: 'medecin', fullName: 'Dr Kadiatou Sylla', establishmentId: 'cli-demo' },
  { phone: '623000002', app: 'clinic', role: 'accueil', fullName: 'Fanta Touré', establishmentId: 'cli-demo' },
  { phone: '623000003', app: 'clinic', role: 'medecin', fullName: 'Dr Alpha Soumah', establishmentId: 'hop-demo' },
  { phone: '624000001', app: 'ops', role: 'AGENT', fullName: 'Nènè Bangoura' },
  { phone: '624000002', app: 'ops', role: 'SUPERVISEUR', fullName: 'Lansana Kourouma' },
  { phone: '625000001', app: 'governance', role: 'owner', fullName: 'Propriétaire Démo' },
  { phone: '625000002', app: 'governance', role: 'administrator', fullName: 'Administrateur Démo' },
  { phone: '625000003', app: 'governance', role: 'reader', fullName: 'Lecteur Démo' },
  { phone: '626000001', app: 'insurer', role: 'agent_sinistres', fullName: 'Ansoumane Djiguinee', insurerId: 'ins-demo' },
  { phone: '626000002', app: 'insurer', role: 'admin_assureur', fullName: 'Jean Claude Kolie', insurerId: 'ins-demo' },
  { phone: '626000003', app: 'insurer', role: 'agent_sinistres', fullName: 'Agent Kaloum Démo', insurerId: 'ins-kaloum' },
];

async function main() {
  for (const i of insurers) await db.insurer.upsert({ where: { id: i.id }, create: i, update: { name: i.name } });
  for (const c of companies) await db.company.upsert({ where: { id: c.id }, create: c, update: { name: c.name } });

  for (const e of establishments) {
    const data = {
      kind: e.kind,
      name: e.name,
      commune: e.commune,
      address: e.address,
      lat: e.lat,
      lng: e.lng,
      phone: e.phone,
      specialties: 'specialties' in e ? [...e.specialties] : [],
      weeklyHours: HOURS,
      status: 'actif',
      counterStatus: e.kind === 'pharmacie' ? ('ouverte') : ('fermee'),
    };
    await db.establishment.upsert({ where: { id: e.id }, create: { id: e.id, ...data }, update: data });
    const required = e.kind === 'pharmacie' ? ['agrement_sanitaire', 'registre_commerce', 'diplome_pharmacien'] : ['agrement_sanitaire', 'registre_commerce', 'autorisation_exercice'];
    for (const type of required) {
      const exists = await db.establishmentDocument.findFirst({ where: { establishmentId: e.id, type } });
      if (!exists) await db.establishmentDocument.create({ data: { establishmentId: e.id, type, status: 'verifie', verifiedAt: new Date() } });
    }
  }

  for (const [insurerId, ids] of Object.entries(network)) {
    for (const establishmentId of ids) {
      await db.insurerNetwork.upsert({ where: { insurerId_establishmentId: { insurerId, establishmentId } }, create: { insurerId, establishmentId }, update: {} });
    }
  }

  for (const item of catalogue) {
    await db.catalogueItem.upsert({
      where: { id: item.id },
      create: { id: item.id, name: item.name, form: item.form, dispensingClass: item.dispensingClass },
      update: { name: item.name, form: item.form, dispensingClass: item.dispensingClass },
    });
    for (const e of establishments.filter((x) => x.kind === 'pharmacie')) {
      const price = item.price + (e.id === 'pha-kaloum' ? 1_000 : 0);
      await db.pharmacyStock.upsert({
        where: { pharmacyId_catalogueItemId: { pharmacyId: e.id, catalogueItemId: item.id } },
        create: { pharmacyId: e.id, catalogueItemId: item.id, unitPrice: price, inStock: true },
        update: {},
      });
    }
  }

  for (const [insurerId, entries] of Object.entries(formulary)) {
    for (const f of entries) {
      const data = { covered: f.covered, rateBps: f.rateBps ?? null, requiresPriorAuthorisation: f.pa ?? false };
      await db.formularyEntry.upsert({ where: { insurerId_catalogueItemId: { insurerId, catalogueItemId: f.id } }, create: { insurerId, catalogueItemId: f.id, ...data }, update: data });
    }
  }

  for (const est of ['cli-demo', 'hop-demo']) {
    for (const a of acts) {
      await db.actTariff.upsert({ where: { establishmentId_act: { establishmentId: est, act: a.act } }, create: { establishmentId: est, ...a }, update: { label: a.label, tariff: a.tariff } });
    }
  }

  for (const s of staff) {
    const account = await db.account.upsert({
      where: { phone_app: { phone: s.phone, app: s.app } },
      create: { phone: s.phone, app: s.app, role: s.role, fullName: s.fullName, establishmentId: s.establishmentId ?? null, insurerId: s.insurerId ?? null },
      update: { role: s.role, fullName: s.fullName, establishmentId: s.establishmentId ?? null, insurerId: s.insurerId ?? null, active: true },
    });
    if (s.courier) {
      await db.courier.upsert({
        where: { accountId: account.id },
        create: { id: s.courier.id, accountId: account.id, fullName: s.fullName, badgeCode: s.courier.badge },
        update: { fullName: s.fullName },
      });
    }
  }

  // Insured demo patient with verified rights and three beneficiaries.
  const insuredAccount = await db.account.upsert({
    where: { phone_app: { phone: '620000001', app: 'patient' } },
    create: { phone: '620000001', app: 'patient', role: 'patient' },
    update: {},
  });
  const insured = await db.patient.upsert({
    where: { accountId: insuredAccount.id },
    create: { id: 'pat-demo1', accountId: insuredAccount.id, firstName: 'Mariama', lastName: 'Camara', commune: 'Dixinn' },
    update: {},
  });
  if ((await db.consent.count({ where: { patientId: insured.id } })) === 0) await db.consent.create({ data: { patientId: insured.id, textVersion: 'v1.0' } });
  await db.insuredMember.upsert({
    where: { id: 'mem-demo1' },
    create: {
      id: 'mem-demo1',
      insurerId: 'ins-demo',
      companyId: 'ent-mines',
      policyNumber: 'POL-2026-0001',
      memberNumber: 'ADH-000123',
      holderName: 'Mariama Camara',
      validUntil: new Date(Date.now() + YEAR),
      status: 'verifie',
      annualCeiling: 5_000_000n,
      qrKey: qrKey(),
      patientId: insured.id,
      beneficiaries: {
        create: [
          { id: 'ben-demo1', fullName: 'Mariama Camara', relation: 'titulaire', coverageRateBps: 8000 },
          { id: 'ben-demo2', fullName: 'Ibrahima Camara', relation: 'conjoint', coverageRateBps: 7000 },
          { id: 'ben-demo3', fullName: 'Fatoumata Camara', relation: 'enfant', coverageRateBps: 10000 },
        ],
      },
    },
    update: { status: 'verifie', validUntil: new Date(Date.now() + YEAR) },
  });

  // Uninsured demo patient (direct basket, teleconsultation).
  const uninsuredAccount = await db.account.upsert({
    where: { phone_app: { phone: '620000002', app: 'patient' } },
    create: { phone: '620000002', app: 'patient', role: 'patient' },
    update: {},
  });
  const uninsured = await db.patient.upsert({
    where: { accountId: uninsuredAccount.id },
    create: { id: 'pat-demo2', accountId: uninsuredAccount.id, firstName: 'Thierno', lastName: 'Sow', commune: 'Ratoma', insuranceSkipped: true },
    update: {},
  });
  if ((await db.consent.count({ where: { patientId: uninsured.id } })) === 0) await db.consent.create({ data: { patientId: uninsured.id, textVersion: 'v1.0' } });

  // A member of the insurer roster not yet linked to an app account (enrolment test).
  await db.insuredMember.upsert({
    where: { id: 'mem-demo2' },
    create: {
      id: 'mem-demo2',
      insurerId: 'ins-demo',
      companyId: 'ent-banque',
      policyNumber: 'POL-2026-0002',
      memberNumber: 'ADH-000456',
      holderName: 'Kadiatou Bah',
      validUntil: new Date(Date.now() + YEAR),
      status: 'en_attente',
      annualCeiling: 4_000_000n,
      qrKey: qrKey(),
      beneficiaries: { create: [{ id: 'ben-demo4', fullName: 'Kadiatou Bah', relation: 'titulaire', coverageRateBps: 8000 }] },
    },
    update: {},
  });

  console.log('Seed OK:', {
    insurers: insurers.length,
    establishments: establishments.length,
    catalogue: catalogue.length,
    staff: staff.length,
    patients: 2,
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
