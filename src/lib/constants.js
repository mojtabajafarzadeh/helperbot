// Shared queue tuning, kept out of index.js so dispatch.js can read it without
// a circular import (index.js imports dispatch.js).

// Deliveries per update before it is dropped. Failed runs are retried with a growing delay.
export const MAX_ATTEMPTS = 3;
