import { z } from 'zod';
import { zLatLng } from '../../lib/http.js';
import { FAILED_DELIVERY_REASONS } from '../../domain/checkpoint.js';

export const onlineBody = z.object({ location: zLatLng.optional() });

export const scanBody = z.object({
  /** Client-generated id (UUID): re-sending the same scan is idempotent. */
  scanId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  orderId: z.string().regex(/^DOC-\d{4,10}$/),
  checkpoint: z.enum(['pickup', 'reception']),
  /** Raw QR content: `doctoli:pickup:<orderId>` or `doctoli:reception:<orderId>:<code>`. */
  payload: z.string().min(10).max(200),
  /** Capture time on the device. The scan is judged at this time. */
  scannedAt: z.iso.datetime({ offset: true }),
  location: zLatLng.optional(),
  offline: z.boolean().default(false),
});

export const syncBody = z.object({ scans: z.array(scanBody).min(1).max(50) });
export const arrivalBody = z.object({ location: zLatLng });
export const failedBody = z.object({ reason: z.enum(FAILED_DELIVERY_REASONS), location: zLatLng.optional(), note: z.string().max(255).optional() });
export const offerParams = z.object({ id: z.string().min(1).max(64) });
