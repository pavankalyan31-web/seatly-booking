export type EventRow = {
  id: string;
  name: string;
  description: string | null;
  starts_at: string | null;
  capacity: number;
  confirmed_seats: number;
  held_seats: number;
  available_seats: number;
  organiser_id: string;
  is_mine: boolean;
  created_at: string;
  has_ended: boolean;
};

export type ReservationStatus = 'held' | 'confirmed' | 'cancelled' | 'expired';

export type Reservation = {
  id: string;
  event_id: string;
  event_name?: string;
  seats: number;
  status: ReservationStatus;
  expires_at: string | null;
  created_at: string;
  confirmed_at: string | null;
  cancelled_at: string | null;
};

export type Attendee = {
  id: string;
  attendee_email: string;
  seats: number;
  status: ReservationStatus;
  created_at: string;
  confirmed_at: string | null;
  expires_at: string | null;
};
