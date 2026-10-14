-- The media agent's last attempt at a piece's pictures or video, so a piece that reached approval without them
-- says why, and the scheduler's `media` task can finish what a restart or a passing failure left undone.
--
-- media_agent  { status: working | done | failed, kind: video | slides | story | card, note, attempts, at }

ALTER TABLE marketing_content ADD COLUMN media_agent JSON NULL;
