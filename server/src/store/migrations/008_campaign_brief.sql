-- Campaigns gain measurable goals, the channels they run on, and the brief the campaign builder wrote
-- (key message, hooks, proof points, call to action, whether it needs a landing page).
ALTER TABLE marketing_campaigns
  ADD COLUMN goals    JSON NULL AFTER objective,
  ADD COLUMN channels JSON NULL AFTER goals,
  ADD COLUMN brief    JSON NULL AFTER channels;
