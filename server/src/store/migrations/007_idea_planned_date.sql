-- A campaign's content plan dates its ideas; the weekly planner then schedules each one in its own week.
ALTER TABLE marketing_ideas
  ADD COLUMN planned_date DATE NULL AFTER format;
