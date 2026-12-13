'use client';

import { useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { AREAS, HOSPITALS } from '@/lib/places';
import type { Booking, Priority } from '@/lib/types';

const EMPTY = {
  patientName: '',
  phone: '',
  area: '',
  lat: '',
  lng: '',
  destinationHospital: '',
  priority: 'urgent' as Priority,
};

type FieldErrors = Partial<Record<'patientName' | 'phone' | 'pickup' | 'destinationHospital' | 'priority', string>>;

export function BookingForm({ onCreated }: { onCreated: (b: Booking) => void }) {
  const [form, setForm] = useState(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const clearError = (k: keyof FieldErrors) => setFieldErrors(({ [k]: _, ...rest }) => rest);
  const set = <K extends 'patientName' | 'phone' | 'destinationHospital' | 'priority'>(k: K, v: (typeof EMPTY)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    clearError(k);
  };

  const pickArea = (name: string) => {
    const a = AREAS.find((x) => x.name === name);
    setForm((f) => ({ ...f, area: name, lat: a ? String(a.lat) : f.lat, lng: a ? String(a.lng) : f.lng }));
    clearError('pickup');
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});
    try {
      const b = await api.createBooking({
        patientName: form.patientName,
        phone: form.phone,
        // Send what was typed; the API validates and explains problems.
        pickup: { lat: form.lat === '' ? NaN : Number(form.lat), lng: form.lng === '' ? NaN : Number(form.lng) },
        destinationHospital: form.destinationHospital,
        priority: form.priority,
      });
      setForm({ ...EMPTY, priority: form.priority });
      onCreated(b);
    } catch (err) {
      if (err instanceof ApiError) {
        const fe: FieldErrors = {};
        for (const d of err.details) {
          const key = d.path.split('.')[0] as keyof FieldErrors;
          fe[key] ??= d.message;
        }
        setFieldErrors(fe);
        setError(err.details.length ? 'Please fix the highlighted fields.' : err.message);
      } else {
        setError('Could not create the booking.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="panel form" onSubmit={submit} noValidate aria-label="New booking">
      <h2>New booking</h2>

      <label>
        Patient name
        <input
          name="patientName"
          value={form.patientName}
          onChange={(e) => set('patientName', e.target.value)}
          aria-invalid={!!fieldErrors.patientName}
          autoComplete="off"
        />
        {fieldErrors.patientName && <span className="field-error">{fieldErrors.patientName}</span>}
      </label>

      <label>
        Phone
        <input
          name="phone"
          inputMode="tel"
          placeholder="98xxxxxxxx"
          value={form.phone}
          onChange={(e) => set('phone', e.target.value)}
          aria-invalid={!!fieldErrors.phone}
          autoComplete="off"
        />
        {fieldErrors.phone && <span className="field-error">{fieldErrors.phone}</span>}
      </label>

      <fieldset>
        <legend>Pickup</legend>
        <select name="area" value={form.area} onChange={(e) => pickArea(e.target.value)} aria-label="Pickup area">
          <option value="">Choose an area…</option>
          {AREAS.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
        <div className="row">
          <input
            name="lat"
            aria-label="Latitude"
            placeholder="Latitude"
            inputMode="decimal"
            value={form.lat}
            onChange={(e) => {
              setForm((f) => ({ ...f, lat: e.target.value, area: '' }));
              clearError('pickup');
            }}
            aria-invalid={!!fieldErrors.pickup}
          />
          <input
            name="lng"
            aria-label="Longitude"
            placeholder="Longitude"
            inputMode="decimal"
            value={form.lng}
            onChange={(e) => {
              setForm((f) => ({ ...f, lng: e.target.value, area: '' }));
              clearError('pickup');
            }}
            aria-invalid={!!fieldErrors.pickup}
          />
        </div>
        {fieldErrors.pickup && <span className="field-error">{fieldErrors.pickup}</span>}
      </fieldset>

      <label>
        Destination hospital
        <input
          name="destinationHospital"
          list="hospitals"
          value={form.destinationHospital}
          onChange={(e) => set('destinationHospital', e.target.value)}
          aria-invalid={!!fieldErrors.destinationHospital}
          autoComplete="off"
        />
        <datalist id="hospitals">
          {HOSPITALS.map((h) => (
            <option key={h} value={h} />
          ))}
        </datalist>
        {fieldErrors.destinationHospital && <span className="field-error">{fieldErrors.destinationHospital}</span>}
      </label>

      <fieldset className="priority">
        <legend>Priority</legend>
        {(['critical', 'urgent', 'normal'] as const).map((p) => (
          <label key={p} className={`chip prio-${p} ${form.priority === p ? 'chip-on' : ''}`}>
            <input
              type="radio"
              name="priority"
              value={p}
              checked={form.priority === p}
              onChange={() => set('priority', p)}
            />
            {p}
          </label>
        ))}
      </fieldset>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}

      <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
        {submitting ? 'Creating…' : 'Create booking'}
      </button>
    </form>
  );
}
