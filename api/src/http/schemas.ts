import { z } from 'zod';
import { haversineKm } from '../domain/assignment.js';
import { BOOKING_STATUSES, PRIORITIES } from '../domain/types.js';

/** RapidDispatch serves one city: Hyderabad. Pickups must be within this radius. */
export const CITY_CENTRE = { lat: 17.385, lng: 78.4867 };
export const SERVICE_RADIUS_KM = 50;

const latLng = z
  .object({
    lat: z.number({ invalid_type_error: 'must be a number' }).min(-90).max(90),
    lng: z.number({ invalid_type_error: 'must be a number' }).min(-180).max(180),
  })
  .strict()
  .refine((p) => haversineKm(p, CITY_CENTRE) <= SERVICE_RADIUS_KM, {
    message: `Pickup must be within ${SERVICE_RADIUS_KM} km of Hyderabad city centre.`,
  });

export const createBookingSchema = z
  .object({
    patientName: z.string().trim().min(2, 'must be at least 2 characters').max(100),
    phone: z
      .string()
      .trim()
      .regex(/^(\+91)?[6-9]\d{9}$/, 'must be a 10-digit Indian mobile number, optionally prefixed with +91'),
    pickup: latLng,
    destinationHospital: z.string().trim().min(2, 'must be at least 2 characters').max(120),
    priority: z.enum(PRIORITIES),
  })
  .strict();
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

/** Accepts `?status=a,b` or repeated `?status=a&status=b`. */
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : [v]).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)));

export const listBookingsQuery = z.object({
  status: csvEnum(BOOKING_STATUSES).optional(),
  priority: csvEnum(PRIORITIES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** `priority` (default): critical first, then oldest. `recent`: most recently updated first. */
  sort: z.enum(['priority', 'recent']).default('priority'),
});

export const idParams = z.object({
  id: z.coerce.number().int().positive('must be a positive integer'),
});

export const statusBody = z
  .object({ status: z.enum(BOOKING_STATUSES).optional() })
  .strict()
  .nullish()
  .transform((v) => v ?? {});

export const listAmbulancesQuery = z.object({
  status: z.enum(['available', 'busy']).optional(),
});

export const dailySummaryQuery = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date in YYYY-MM-DD format')
    .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'must be a valid date')
    .optional(),
});
