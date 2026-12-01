import { z } from 'zod';
import { APPS } from '../../domain/roles.js';
import { zPhone } from '../../lib/http.js';

export const zApp = z.enum(APPS);

export const requestOtpBody = z.object({ phone: zPhone, app: zApp });
export const verifyOtpBody = z.object({
  phone: zPhone,
  app: zApp,
  code: z.string().regex(/^\d{6}$/).meta({ examples: ['000000'] }),
});
export const refreshBody = z.object({ refreshToken: z.string().min(20).max(200) });
