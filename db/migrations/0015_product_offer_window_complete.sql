-- A limited-time offer needs both a start and an end; a product with only
-- one of the two would be neither a normal listing nor a valid offer.
ALTER TABLE products
  ADD CONSTRAINT products_offer_window_complete
  CHECK ((starting_date IS NULL) = (ending_date IS NULL));
