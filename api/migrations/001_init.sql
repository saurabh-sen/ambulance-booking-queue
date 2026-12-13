CREATE TYPE ambulance_type AS ENUM ('BLS', 'ALS');
CREATE TYPE ambulance_status AS ENUM ('available', 'busy');
CREATE TYPE booking_priority AS ENUM ('critical', 'urgent', 'normal');
CREATE TYPE booking_status AS ENUM (
  'requested', 'assigned', 'en_route', 'at_pickup', 'to_hospital', 'completed', 'cancelled'
);

CREATE TABLE ambulances (
  id             INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vehicle_number TEXT NOT NULL UNIQUE,
  type           ambulance_type NOT NULL,
  lat            DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng            DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  status         ambulance_status NOT NULL DEFAULT 'available',
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE bookings (
  id                   INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_name         TEXT NOT NULL,
  phone                TEXT NOT NULL,
  pickup_lat           DOUBLE PRECISION NOT NULL CHECK (pickup_lat BETWEEN -90 AND 90),
  pickup_lng           DOUBLE PRECISION NOT NULL CHECK (pickup_lng BETWEEN -180 AND 180),
  destination_hospital TEXT NOT NULL,
  priority             booking_priority NOT NULL,
  status               booking_status NOT NULL DEFAULT 'requested',
  ambulance_id         INTEGER REFERENCES ambulances(id),
  distance_km          DOUBLE PRECISION,
  eta_minutes          INTEGER,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Database-level guarantee: an ambulance can be attached to at most one
-- active booking, no matter what the application code does.
CREATE UNIQUE INDEX bookings_one_active_per_ambulance
  ON bookings (ambulance_id)
  WHERE status IN ('assigned', 'en_route', 'at_pickup', 'to_hospital');

CREATE INDEX bookings_status_priority_idx ON bookings (status, priority, created_at);

-- One row per status change (including the initial 'requested').
CREATE TABLE booking_status_history (
  id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id  INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status booking_status,
  to_status   booking_status NOT NULL,
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX booking_status_history_booking_idx ON booking_status_history (booking_id, changed_at);
