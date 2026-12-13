export type BookingStatus =
  | 'requested'
  | 'assigned'
  | 'en_route'
  | 'at_pickup'
  | 'to_hospital'
  | 'completed'
  | 'cancelled';
export type Priority = 'critical' | 'urgent' | 'normal';

export interface Booking {
  id: number;
  patientName: string;
  phone: string;
  pickup: { lat: number; lng: number };
  destinationHospital: string;
  priority: Priority;
  status: BookingStatus;
  ambulanceId: number | null;
  ambulance: { id: number; vehicleNumber: string; type: 'ALS' | 'BLS' } | null;
  distanceKm: number | null;
  etaMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Ambulance {
  id: number;
  vehicleNumber: string;
  type: 'ALS' | 'BLS';
  lat: number;
  lng: number;
  status: 'available' | 'busy';
  activeBookingId: number | null;
}

export interface CreateBookingInput {
  patientName: string;
  phone: string;
  pickup: { lat: number; lng: number };
  destinationHospital: string;
  priority: Priority;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Array<{ path: string; message: string }> };
}

export const ACTIVE_STATUSES: BookingStatus[] = ['requested', 'assigned', 'en_route', 'at_pickup', 'to_hospital'];

export const STATUS_LABEL: Record<BookingStatus, string> = {
  requested: 'Requested',
  assigned: 'Assigned',
  en_route: 'En route',
  at_pickup: 'At pickup',
  to_hospital: 'To hospital',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** Label for the button that moves a booking to its next status. */
export const NEXT_ACTION: Partial<Record<BookingStatus, string>> = {
  assigned: 'Mark en route',
  en_route: 'Mark at pickup',
  at_pickup: 'Mark to hospital',
  to_hospital: 'Complete',
};

/** The status the next-step button moves to. Sent explicitly so a stale click gets a 409 instead of skipping ahead. */
export const NEXT_STATUS: Partial<Record<BookingStatus, BookingStatus>> = {
  assigned: 'en_route',
  en_route: 'at_pickup',
  at_pickup: 'to_hospital',
  to_hospital: 'completed',
};

export const CANCELLABLE: BookingStatus[] = ['requested', 'assigned', 'en_route', 'at_pickup'];

export const PRIORITY_RANK: Record<Priority, number> = { critical: 0, urgent: 1, normal: 2 };
