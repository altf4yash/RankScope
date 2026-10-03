-- A calendar entry points at the content written for it, so the calendar can show "written" and link to it.
ALTER TABLE marketing_plan_items
  ADD COLUMN content_id CHAR(36) NULL AFTER idea_id;
