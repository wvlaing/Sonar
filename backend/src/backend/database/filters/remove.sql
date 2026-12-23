DELETE FROM filters WHERE lower(applies_to) = lower(?) AND kind = ? AND lower(keyword) = lower(?)
