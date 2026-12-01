/**
 * Generates a Postman v2.1 collection from the OpenAPI document, so the
 * collection can never drift from the routes. Also importable in Bruno and Insomnia.
 *   npm run collection:postman  →  collection/doctoli.postman_collection.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';

const TAG_TOKEN = {
  Patient: 'token_patient',
  Réseau: 'token_patient',
  Paiements: 'token_patient',
  Pharmacie: 'token_pharmacy',
  Coursier: 'token_courier',
  Clinique: 'token_clinic',
  Assureur: 'token_insurer',
  Exploitation: 'token_ops',
  Gouvernance: 'token_governance',
  Auth: 'accessToken',
  Système: '',
};

const LOGINS = [
  { app: 'patient', phone: '620000001', label: 'Patient assuré (Mariama Camara)' },
  { app: 'pharmacy', phone: '621000001', label: 'Pharmacien — Pharmacie du Port' },
  { app: 'courier', phone: '622000001', label: 'Coursier (Mamadou Bah)' },
  { app: 'clinic', phone: '623000001', label: 'Médecin — Clinique Démo' },
  { app: 'insurer', phone: '626000002', label: 'Admin assureur (Jean Claude Kolie)' },
  { app: 'ops', phone: '624000002', label: 'Superviseur exploitation' },
  { app: 'governance', phone: '625000001', label: 'Propriétaire gouvernance' },
];

const lastMonth = (() => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();

const BY_KEY = {
  phone: '620000001',
  app: 'patient',
  code: '000000',
  refreshToken: '{{refresh_patient}}',
  textVersion: 'v1.0',
  firstName: 'Mariama',
  lastName: 'Camara',
  pharmacyId: 'pha-kaloum',
  establishmentId: 'pha-kaloum',
  prescriberEstablishmentId: 'cli-demo',
  prescriberName: 'Dr Kadiatou Sylla',
  clinicId: 'cli-demo',
  insurerId: 'ins-demo',
  beneficiaryId: 'ben-demo1',
  catalogueItemId: 'med-amoxicilline',
  courierId: 'cou-demo1',
  fulfilment: 'livraison',
  paymentMethod: 'mobile_money',
  qr: '{{memberQr}}',
  badge: 'C1000001',
  scanId: '{{$guid}}',
  orderId: '{{orderId}}',
  checkpoint: 'pickup',
  payload: 'doctoli:pickup:{{orderId}}',
  scannedAt: '{{$isoTimestamp}}',
  issuedAt: '{{$isoTimestamp}}',
  offline: false,
  period: lastMonth,
  month: new Date().toISOString().slice(0, 7),
  act: 'consultation_generale',
  label: 'Villa 12, Corniche Nord',
  commune: 'Dixinn',
  lat: 9.5092,
  lng: -13.7122,
  name: 'Amoxicilline 500 mg',
  quantity: 2,
  unitPrice: 26000,
  amount: 1000,
  tariff: 150000,
  commissionBps: 1500,
  approved: true,
  authorisationNumber: 'ACC-2026-001',
  reason: 'Motif à préciser',
  motive: 'Fièvre depuis 2 jours',
  symptoms: 'Fièvre, maux de tête, fatigue.',
  message: 'Prenez le traitement prescrit et revenez si la fièvre persiste.',
  holderName: 'Mariama Camara',
  policyNumber: 'POL-2026-0001',
  memberNumber: 'ADH-000123',
  description: 'Description de l’incident',
  resolution: 'Incident résolu avec le patient',
  inNetwork: true,
  inStock: true,
  fullName: 'Prénom Nom',
  type: 'agrement_sanitaire',
  reference: '{{paymentReference}}',
};

/** Data-URL uploads are left out of examples (add them by hand when needed). */
const SKIP = new Set(['image', 'cardFront', 'cardBack', 'file', 'confidence', 'companyName', 'recipientFirstName', 'instructions', 'dosage', 'validUntil', 'birthDate', 'note', 'onDutyUntil']);

function sample(schema, key = '') {
  if (!schema) return null;
  if (key in BY_KEY) {
    const v = BY_KEY[key];
    if (!schema.enum || schema.enum.includes(v)) return v;
  }
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) {
    const richest = [...variants].sort((a, b) => Object.keys(b.properties ?? {}).length - Object.keys(a.properties ?? {}).length)[0];
    return sample(richest, key);
  }
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.default !== undefined && schema.type !== 'object') return schema.default;
  switch (schema.type) {
    case 'object': {
      const out = {};
      for (const [k, v] of Object.entries(schema.properties ?? {})) {
        const required = (schema.required ?? []).includes(k);
        if (!required && SKIP.has(k)) continue;
        out[k] = sample(v, k);
      }
      return out;
    }
    case 'array':
      return [sample(schema.items, key)];
    case 'integer':
    case 'number':
      return schema.minimum ?? 1;
    case 'boolean':
      return true;
    case 'string':
      if (schema.format === 'date-time') return '{{$isoTimestamp}}';
      if (schema.format === 'date') return '2026-12-31';
      return schema.examples?.[0] ?? 'texte';
    default:
      return null;
  }
}

function paramVar(path, name) {
  const map = {
    lineId: 'lineId',
    memberId: 'memberId',
    itemId: 'catalogueItemId',
    orderId: 'orderId',
    establishmentId: 'establishmentId',
    reference: 'paymentReference',
    docId: 'documentId',
    side: 'cardSide',
  };
  if (name !== 'id') return `{{${map[name] ?? name}}}`;
  const seg = [
    [/\/(orders|missions)\/:id/, 'orderId'],
    [/\/vouchers\/:id/, 'voucherId'],
    [/\/claims\/:id/, 'claimId'],
    [/\/members\/:id/, 'memberId'],
    [/\/establishments\/:id/, 'establishmentId'],
    [/\/pharmacies\/:id/, 'establishmentId'],
    [/\/offers\/:id/, 'offerId'],
    [/\/consultations\/:id/, 'consultationId'],
    [/\/alerts\/:id/, 'alertId'],
    [/\/accounts\/:id/, 'accountId'],
    [/\/incidents\/:id/, 'incidentId'],
    [/\/settlements\/:id/, 'settlementId'],
    [/\/attestations\/:id/, 'attestationId'],
    [/\/enrolments\/:id/, 'enrolmentId'],
  ];
  return `{{${seg.find(([re]) => re.test(path))?.[1] ?? 'id'}}}`;
}

const CAPTURE_SCRIPT = `// Captures ids from responses into collection variables.
try {
  const j = pm.response.json();
  const set = (k, v) => v && pm.collectionVariables.set(k, v);
  const pick = (o) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.id === 'string') {
      if (o.id.startsWith('DOC-')) set('orderId', o.id);
      else if (o.id.startsWith('BON-')) set('voucherId', o.id);
      else if (o.id.startsWith('FAC-')) set('claimId', o.id);
      else if (o.id.startsWith('tc-')) set('consultationId', o.id);
      else if (o.id.startsWith('BRD-')) set('batchId', o.id);
    }
    if (o.order) pick(o.order);
    if (o.payment && o.payment.reference) set('paymentReference', o.payment.reference);
    if (Array.isArray(o.lines) && o.lines[0] && o.lines[0].id) set('lineId', o.lines[0].id);
    if (typeof o.payload === 'string' && o.payload.startsWith('doctoli:member:')) set('memberQr', o.payload);
    if (typeof o.qr === 'string' && o.qr.startsWith('doctoli:reception:')) set('receptionQr', o.qr);
    if (Array.isArray(o.items) && o.items[0]) pick(o.items[0]);
  };
  if (Array.isArray(j)) {
    if (j[0] && j[0].zone !== undefined) set('offerId', j[0].id);
    else pick(j[0]);
  } else pick(j);
} catch (e) {}`;

const app = await buildApp({ logger: false });
await app.ready();
const doc = app.swagger();
await app.close();

const folders = new Map();
for (const [path, methods] of Object.entries(doc.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    const tag = op.tags?.[0] ?? 'Autres';
    const postmanPath = path.replace(/\{(\w+)\}/g, ':$1');
    const segments = postmanPath.split('/').filter(Boolean);
    const params = op.parameters ?? [];
    const bodySchema = op.requestBody?.content?.['application/json']?.schema;
    const headers = bodySchema ? [{ key: 'Content-Type', value: 'application/json' }] : [];
    if (params.some((p) => p.in === 'header' && p.name === 'idempotency-key')) headers.push({ key: 'Idempotency-Key', value: '{{$guid}}' });
    if (params.some((p) => p.in === 'header' && p.name === 'x-signature')) headers.push({ key: 'X-Signature', value: '<hex HMAC-SHA256 du corps brut>' });
    const query = params.filter((p) => p.in === 'query').map((p) => ({ key: p.name, value: String(sample(p.schema, p.name) ?? ''), disabled: !p.required, description: p.description ?? '' }));
    const variables = params.filter((p) => p.in === 'path').map((p) => ({ key: p.name, value: paramVar(path, p.name) }));
    const item = {
      name: op.summary ?? `${method.toUpperCase()} ${path}`,
      request: {
        method: method.toUpperCase(),
        header: headers,
        url: { raw: `{{baseUrl}}${postmanPath}`, host: ['{{baseUrl}}'], path: segments, query, variable: variables },
        description: op.description ?? '',
      },
    };
    if (bodySchema) item.request.body = { mode: 'raw', raw: JSON.stringify(sample(bodySchema), null, 2), options: { raw: { language: 'json' } } };
    if (op.security && op.security.length === 0) item.request.auth = { type: 'noauth' };
    const list = folders.get(tag) ?? [];
    list.push(item);
    folders.set(tag, list);
  }
}

// Ready-made logins (demo OTP 000000) that store each app's token.
const loginItems = LOGINS.flatMap((l) => [
  {
    name: `${l.label} — 1. demander le code`,
    request: {
      method: 'POST',
      auth: { type: 'noauth' },
      header: [{ key: 'Content-Type', value: 'application/json' }],
      url: { raw: '{{baseUrl}}/v1/auth/otp/request', host: ['{{baseUrl}}'], path: ['v1', 'auth', 'otp', 'request'] },
      body: { mode: 'raw', raw: JSON.stringify({ phone: l.phone, app: l.app }, null, 2), options: { raw: { language: 'json' } } },
    },
  },
  {
    name: `${l.label} — 2. vérifier (000000 en démo)`,
    event: [
      {
        listen: 'test',
        script: {
          type: 'text/javascript',
          exec: [
            'const j = pm.response.json();',
            'if (j.accessToken) {',
            `  pm.collectionVariables.set('token_${l.app}', j.accessToken);`,
            `  pm.collectionVariables.set('refresh_${l.app}', j.refreshToken);`,
            "  pm.collectionVariables.set('accessToken', j.accessToken);",
            '}',
          ],
        },
      },
    ],
    request: {
      method: 'POST',
      auth: { type: 'noauth' },
      header: [{ key: 'Content-Type', value: 'application/json' }],
      url: { raw: '{{baseUrl}}/v1/auth/otp/verify', host: ['{{baseUrl}}'], path: ['v1', 'auth', 'otp', 'verify'] },
      body: { mode: 'raw', raw: JSON.stringify({ phone: l.phone, app: l.app, code: '000000' }, null, 2), options: { raw: { language: 'json' } } },
    },
  },
]);

const order = ['Système', 'Auth', 'Réseau', 'Patient', 'Pharmacie', 'Coursier', 'Clinique', 'Assureur', 'Exploitation', 'Gouvernance', 'Paiements'];
const items = order
  .filter((t) => folders.has(t))
  .map((tag) => {
    const token = TAG_TOKEN[tag];
    const folder = { name: tag, item: tag === 'Auth' ? [{ name: 'Connexions de démo', item: loginItems }, ...folders.get(tag)] : folders.get(tag) };
    if (token) folder.auth = { type: 'bearer', bearer: [{ key: 'token', value: `{{${token}}}`, type: 'string' }] };
    else folder.auth = { type: 'noauth' };
    return folder;
  });

const variables = [
  'baseUrl=http://localhost:3000',
  'accessToken=',
  ...LOGINS.flatMap((l) => [`token_${l.app}=`, `refresh_${l.app}=`]),
  'orderId=DOC-000000',
  'lineId=',
  'offerId=',
  'voucherId=',
  'claimId=',
  'memberId=mem-demo1',
  'enrolmentId=',
  'establishmentId=pha-kaloum',
  'catalogueItemId=med-amoxicilline',
  'consultationId=',
  'alertId=',
  'accountId=',
  'incidentId=',
  'settlementId=',
  'attestationId=',
  'documentId=',
  'paymentReference=',
  'memberQr=',
  'receptionQr=',
  'batchId=',
  'cardSide=front',
].map((kv) => {
  const [key, ...rest] = kv.split('=');
  return { key, value: rest.join('=') };
});

const collection = {
  info: {
    _postman_id: randomUUID(),
    name: 'DÔCTÔLI API',
    description:
      'Collection générée depuis l’OpenAPI du backend.\n\n1. Lancez le serveur (`npm run dev`) et le seed (`npm run db:seed`).\n2. Dossier **Auth › Connexions de démo** : exécutez les deux requêtes de l’application voulue (OTP de démo `000000`). Le jeton est stocké automatiquement.\n3. Les identifiants (orderId, lineId, offerId, voucherId, claimId, memberQr, receptionQr…) sont capturés automatiquement depuis les réponses.\n\nToutes les erreurs ont la forme `{ code, message }` avec un message en français.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  event: [{ listen: 'test', script: { type: 'text/javascript', exec: CAPTURE_SCRIPT.split('\n') } }],
  variable: variables,
  item: items,
};

mkdirSync('collection', { recursive: true });
writeFileSync('collection/doctoli.postman_collection.json', JSON.stringify(collection, null, 2));
const count = items.reduce((n, f) => n + f.item.length, 0);
console.log(`collection/doctoli.postman_collection.json written (${items.length} folders, ${count} entries + ${loginItems.length} login requests)`);
