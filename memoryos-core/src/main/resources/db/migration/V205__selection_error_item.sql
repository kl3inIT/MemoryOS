-- The provider item whose verification failed a selection operation, so the browser can name the link.
ALTER TABLE source_selection_operations ADD COLUMN error_item_id VARCHAR(256);
