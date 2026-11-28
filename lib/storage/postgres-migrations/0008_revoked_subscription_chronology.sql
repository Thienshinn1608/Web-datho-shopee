-- Immediate revocation may close an entitlement at its exact start timestamp.
-- Active entitlements must still span a strictly positive interval.
ALTER TABLE commerce_subscriptions DROP CONSTRAINT commerce_subscriptions_check;
ALTER TABLE commerce_subscriptions ADD CONSTRAINT commerce_subscription_chronology
  CHECK (ends_at > starts_at OR (ends_at = starts_at AND status IN ('expired','cancelled')));
