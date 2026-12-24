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

export const zSurface = z.enum(['web', 'mobile']);
const zCode = z.string().regex(/^\d{6}$/).meta({ examples: ['000000'] });
export const signInRequestBody = z.object({ phone: zPhone, surface: zSurface });
export const signInVerifyBody = z.object({ phone: zPhone, surface: zSurface, code: zCode });
export const signInSelectBody = z.object({ selectionToken: z.string().min(20).max(1000), surface: zSurface, accountId: z.string().min(1).max(64) });
export const signInRegisterBody = z.object({
  selectionToken: z.string().min(20).max(1000),
  as: z.enum(['patient', 'courier']),
  fullName: z.string().trim().min(2).max(120).optional(),
});
