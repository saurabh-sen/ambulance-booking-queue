import type { AmbulanceType, Priority } from '../domain/types.js';

export type BookingEvent =
  | {
      type: 'booking.assigned';
      eventId: string;
      occurredAt: string;
      bookingId: number;
      patientName: string;
      phone: string;
      priority: Priority;
      ambulance: { vehicleNumber: string; type: AmbulanceType };
      etaMinutes: number | null;
    }
  | {
      type: 'booking.completed';
      eventId: string;
      occurredAt: string;
      bookingId: number;
      patientName: string;
      phone: string;
      destinationHospital: string;
    };
