-- ImageKit file ids of the shop's current avatar and cover, so a replaced
-- image can be deleted from ImageKit instead of being left behind.
ALTER TABLE shops
  ADD COLUMN avatar_file_id text,
  ADD COLUMN cover_banner_file_id text;
