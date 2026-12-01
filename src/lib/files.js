import { decrypt, encrypt } from './crypto.js';
import { Errors } from './errors.js';

const ALLOWED = new Map([
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/webp', [0x52, 0x49, 0x46, 0x46]],
  ['application/pdf', [0x25, 0x50, 0x44, 0x46]],
]);
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Accepts `data:<mime>;base64,<data>` and checks the magic bytes match the declared type. */
export function decodeDataUrl(dataUrl) {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!m) throw Errors.business('invalid_file', 'Fichier invalide : image JPEG, PNG, WebP ou PDF attendue.');
  const mime = m[1].toLowerCase();
  const magic = ALLOWED.get(mime);
  if (!magic) throw Errors.business('invalid_file', 'Type de fichier non autorisé.');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw Errors.business('file_too_large', 'Fichier trop volumineux (5 Mo maximum).');
  if (!magic.every((b, i) => bytes[i] === b)) throw Errors.business('invalid_file', 'Le contenu du fichier ne correspond pas à son type.');
  return { mime, bytes };
}

export async function storeEncryptedFile(db, dataUrl, purpose, ownerAccountId) {
  const { mime, bytes } = decodeDataUrl(dataUrl);
  const box = encrypt(bytes);
  const file = await db.storedFile.create({
    data: { purpose, mime, size: bytes.length, ownerAccountId, iv: box.iv, tag: box.tag, data: box.data },
    select: { id: true },
  });
  return file.id;
}

export async function readEncryptedFile(db, id) {
  const file = await db.storedFile.findUnique({ where: { id } });
  if (!file) throw Errors.notFound('Fichier');
  return { mime: file.mime, bytes: decrypt(file) };
}
