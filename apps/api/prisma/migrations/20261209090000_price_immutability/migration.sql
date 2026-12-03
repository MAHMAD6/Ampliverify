-- AT-012: a plan price is a version. Its plan, interval, currency and amount
-- never change (a new price is created instead); its Stripe price mapping is
-- set once; a retired price is never reactivated.
CREATE OR REPLACE FUNCTION av_plan_price_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW."plan_id" <> OLD."plan_id" OR NEW."billing_interval" <> OLD."billing_interval"
     OR NEW."currency" <> OLD."currency" OR NEW."amount_minor" <> OLD."amount_minor" THEN
    RAISE EXCEPTION 'plan_prices are immutable: create a new price instead' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."provider_price_id" IS NOT NULL AND NEW."provider_price_id" IS DISTINCT FROM OLD."provider_price_id" THEN
    RAISE EXCEPTION 'plan_prices.provider_price_id is set once' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."active" = false AND NEW."active" = true THEN
    RAISE EXCEPTION 'a retired plan price cannot be reactivated' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "plan_prices_immutable" BEFORE UPDATE ON "plan_prices"
  FOR EACH ROW EXECUTE FUNCTION av_plan_price_immutable();

CREATE TRIGGER "plan_prices_no_delete" BEFORE DELETE ON "plan_prices"
  FOR EACH ROW EXECUTE FUNCTION av_forbid_delete();
