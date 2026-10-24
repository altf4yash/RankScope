-- A piece's earlier videos, kept when a new one replaces it (a remake, the Manual tab's "Make my video"), so a
-- person can switch back: [{ id, url, name, format, seconds, width, height, size, drawn, credit, aiGenerated, at }],
-- newest first, at most 6 (video/index.js useVideoOption). Until 2026-10-23 a new video was added beside the old
-- one, and a Reel carried two.

ALTER TABLE marketing_content ADD COLUMN video_options JSON NULL;
