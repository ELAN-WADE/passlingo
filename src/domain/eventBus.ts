export type DomainEventType =
  | 'EventPublished'
  | 'BookingHoldCreated'
  | 'PaymentCompleted'
  | 'BookingCancelled'
  | 'BookingRefunded'
  | 'BookingExpired'
  | 'SeatReleased'
  | 'WaitlistJoined'
  | 'WaitlistOfferIssued'
  | 'WaitlistOfferExpired'
  | 'TicketCheckedIn'
  | 'CheckInRejected'
  | 'OversellPrevented';

export interface DomainEvent {
  id: string;
  type: DomainEventType;
  aggregateId: string;
  actor: string;
  summary: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

type DomainListener = (event: DomainEvent) => void;

export class DomainEventBus {
  private listeners = new Map<DomainEventType | '*', Set<DomainListener>>();

  on(type: DomainEventType | '*', listener: DomainListener): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  emit(event: DomainEvent): void {
    const direct = this.listeners.get(event.type);
    if (direct) {
      for (const listener of direct) listener(event);
    }
    const wildcard = this.listeners.get('*');
    if (wildcard) {
      for (const listener of wildcard) listener(event);
    }
  }
}
