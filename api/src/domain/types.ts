export const BOOKING_STATUSES = [
  'requested',
  'assigned',
  'en_route',
  'at_pickup',
  'to_hospital',
  'completed',
  'cancelled',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PRIORITIES = ['critical', 'urgent', 'normal'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const AMBULANCE_TYPES = ['BLS', 'ALS'] as const;
export type AmbulanceType = (typeof AMBULANCE_TYPES)[number];

export type AmbulanceStatus = 'available' | 'busy';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Ambulance extends LatLng {
  id: number;
  vehicleNumber: string;
  type: AmbulanceType;
  status: AmbulanceStatus;
  updatedAt: string;
}

export interface StatusChange {
  from: BookingStatus | null;
  to: BookingStatus;
  at: string;
}

export interface Booking {
  id: number;
  patientName: string;
  phone: string;
  pickup: LatLng;
  destinationHospital: string;
  priority: Priority;
  status: BookingStatus;
  ambulanceId: number | null;
  ambulance: Pick<Ambulance, 'id' | 'vehicleNumber' | 'type'> | null;
  distanceKm: number | null;
  etaMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingWithHistory extends Booking {
  history: StatusChange[];
}
