import { v7 } from 'uuid';

/** UUID v7: time-ordered, so ids sort by creation time. Clients may also create them offline. */
export function newId(): string {
  return v7();
}
