-- The Manual tab (media/manual.js): polished prompts for making a piece's pictures and video by hand in a free AI
-- tool, written once on request and kept with the piece (the version they were written for, so a rewrite shows them
-- as out of date).
ALTER TABLE marketing_content ADD COLUMN manual_prompts JSON NULL;
