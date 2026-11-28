-- Keep the one-code-per-order rule while accepting configured voucher codes.
ALTER TABLE request_reservations DROP CONSTRAINT request_reservations_check;
ALTER TABLE request_reservations ADD CONSTRAINT request_reservations_voucher_check
  CHECK (kind <> 'voucher' OR (quantity = 1 AND resource ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'));
