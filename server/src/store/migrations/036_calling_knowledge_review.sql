-- The calling knowledge base is reviewed by exception (2026-10-24): which passages the agent's answers on real
-- calls relied on (used_count, last_used_at), and which a person has read and found right (reviewed_at, reviewed_by),
-- so the screen can show only what is worth a look instead of every passage. Kept across rebuilds by the text.
ALTER TABLE calling_knowledge
  ADD COLUMN used_count INT NOT NULL DEFAULT 0,
  ADD COLUMN last_used_at DATETIME NULL,
  ADD COLUMN reviewed_at DATETIME NULL,
  ADD COLUMN reviewed_by VARCHAR(100) NULL;
