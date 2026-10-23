-- A plan's theme or direction, typed by a person when generating it ("Forest + Pet", "Diwali, family and pets"): the
-- planner follows it, and every piece written from the plan carries it in its brief to the writer and the art director.
ALTER TABLE marketing_plans ADD COLUMN theme VARCHAR(300) NULL;
