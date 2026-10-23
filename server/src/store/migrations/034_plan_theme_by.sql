-- Who chose a plan's theme: 'person' (typed when generating or edited later) or 'agent' (the planner chose it from the
-- evidence when none was given: an occasion in the period, the season, a trend).
ALTER TABLE marketing_plans ADD COLUMN theme_by VARCHAR(20) NULL;
