-- Amounts in messages use each currency's own number of decimals (JPY has
-- none, KWD three), matching CURRENCY_EXPONENTS in packages/utils/money.
CREATE FUNCTION format_minor_amount(p_amount_minor bigint, p_currency text) RETURNS text AS $$
  SELECT p_currency || ' ' || CASE upper(p_currency)
    WHEN 'JPY' THEN to_char(p_amount_minor, 'FM999,999,999,999,990')
    WHEN 'KWD' THEN to_char(p_amount_minor / 1000.0, 'FM999,999,999,990.000')
    ELSE to_char(p_amount_minor / 100.0, 'FM999,999,999,990.00')
  END;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION notify_seller_payout() RETURNS trigger AS $$
BEGIN
  PERFORM add_notification(NULL, NEW.seller_id, 'payout_sent', 'Payout sent',
    'Ebuy sent ' || format_minor_amount(NEW.amount_minor, NEW.currency)
      || ' to your ' || NEW.bank_name || ' account ending ' || NEW.account_number_last4
      || '. Transfer reference: ' || NEW.reference || '.',
    '/dashboard/payments');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
