-- Every paid AI call, kept for good. Spend used to be read back from the rows the calls produced (a
-- piece's cost_usd, a plan's, a draft's), so deleting a piece took its cost off the "Spent" figure and
-- off the monthly budget, as if the money came back. Nothing deletes from this table.
--
-- Filled once from what we already know: the rows that still exist, plus the audit trail (append-only,
-- with the cost in its details) for rows that were deleted and for calls that were never stored in a
-- table (brand suggestions, lead plans). From now on `generateJson` writes a row per call.

CREATE TABLE IF NOT EXISTS ai_spend (
  id           CHAR(36)       NOT NULL,
  site_id      CHAR(36)           NULL,   -- NULL for calls made before a site exists (site autofill)
  feature      VARCHAR(40)    NOT NULL,   -- content | draft | plan | research | campaign | tool | lead | brand | …
  provider     VARCHAR(30)        NULL,
  model        VARCHAR(120)       NULL,
  label        VARCHAR(120)       NULL,   -- the call's own label, e.g. marketing:linkedin/post
  entity_type  VARCHAR(40)        NULL,
  entity_id    VARCHAR(64)        NULL,
  cost_usd     DECIMAL(10,5)  NOT NULL,
  source       VARCHAR(10)    NOT NULL DEFAULT 'call',  -- call | backfill
  created_at   DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_ai_spend_site (site_id, created_at),
  KEY idx_ai_spend_feature (site_id, feature, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One statement, so a failure leaves nothing half-copied; the guard makes a re-run add nothing
INSERT INTO ai_spend (id, site_id, feature, entity_type, entity_id, cost_usd, source, created_at)
SELECT UUID(), spent.site_id, spent.feature, spent.entity_type, spent.entity_id, spent.cost_usd, 'backfill', spent.created_at
FROM (
  -- Rows that still exist: a piece's cost covers every write, rewrite and final check it had
  SELECT site_id, 'content' AS feature, 'marketing_content' AS entity_type, id AS entity_id, cost_usd, created_at
    FROM marketing_content WHERE cost_usd > 0
  UNION ALL
  -- An article's cost is already on its content row; only drafts written in the pipeline count here
  SELECT d.site_id, 'draft', 'draft', d.id, d.cost_usd, d.created_at
    FROM drafts d
   WHERE d.cost_usd > 0 AND NOT EXISTS (SELECT 1 FROM marketing_content c WHERE c.draft_id = d.id)
  UNION ALL
  SELECT site_id, 'research', 'research_run', id, cost_usd, created_at FROM marketing_research_runs WHERE cost_usd > 0
  UNION ALL
  SELECT site_id, 'plan', 'marketing_plan', id, cost_usd, created_at FROM marketing_plans WHERE cost_usd > 0
  UNION ALL
  -- A lead's follow-up plan is stored as a tool run too
  SELECT site_id, CASE WHEN tool_id = 'leadplan' THEN 'lead' ELSE 'tool' END, 'marketing_tool_run', id, cost_usd, created_at
    FROM marketing_tool_runs WHERE cost_usd > 0
  UNION ALL
  SELECT site_id, 'campaign', 'marketing_campaign', id,
         CAST(JSON_UNQUOTE(JSON_EXTRACT(brief, '$.costUsd')) AS DECIMAL(10,5)), created_at
    FROM marketing_campaigns
   WHERE JSON_TYPE(JSON_EXTRACT(brief, '$.costUsd')) IN ('DOUBLE', 'INTEGER', 'DECIMAL')
     AND CAST(JSON_UNQUOTE(JSON_EXTRACT(brief, '$.costUsd')) AS DECIMAL(10,5)) > 0
  UNION ALL
  -- Calls whose row was deleted, or that never had a row: the audit trail kept their cost
  SELECT a.site_id,
         CASE
           WHEN a.action LIKE 'marketing.content.%' THEN 'content'
           WHEN a.action LIKE 'draft.%' THEN 'draft'
           WHEN a.action LIKE 'marketing.research%' THEN 'research'
           WHEN a.action LIKE 'marketing.plan.%' THEN 'plan'
           WHEN a.action LIKE 'marketing.campaign.%' THEN 'campaign'
           WHEN a.action LIKE 'marketing.tool.%' THEN 'tool'
           WHEN a.action LIKE 'marketing.lead.%' THEN 'lead'
           WHEN a.action LIKE 'brand.%' THEN 'brand'
           ELSE LEFT(a.action, 40)
         END,
         a.entity_type, a.entity_id,
         CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.costUsd')) AS DECIMAL(10,5)), a.created_at
    FROM audit_events a
   WHERE a.site_id IS NOT NULL
     AND JSON_TYPE(JSON_EXTRACT(a.details, '$.costUsd')) IN ('DOUBLE', 'INTEGER', 'DECIMAL')
     AND CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.costUsd')) AS DECIMAL(10,5)) > 0
     AND CASE a.entity_type
           WHEN 'marketing_content' THEN NOT EXISTS (SELECT 1 FROM marketing_content c WHERE c.id = a.entity_id)
           WHEN 'draft' THEN NOT EXISTS (SELECT 1 FROM drafts d WHERE d.id = a.entity_id)
           WHEN 'research_run' THEN NOT EXISTS (SELECT 1 FROM marketing_research_runs r WHERE r.id = a.entity_id)
           WHEN 'marketing_plan' THEN NOT EXISTS (SELECT 1 FROM marketing_plans p WHERE p.id = a.entity_id)
           WHEN 'marketing_campaign' THEN NOT EXISTS (SELECT 1 FROM marketing_campaigns m WHERE m.id = a.entity_id)
           WHEN 'marketing_tool_run' THEN NOT EXISTS (SELECT 1 FROM marketing_tool_runs t WHERE t.id = a.entity_id)
           WHEN 'marketing_lead' THEN NOT EXISTS (
             SELECT 1 FROM marketing_tool_runs t
              WHERE t.site_id = a.site_id AND t.tool_id = 'leadplan'
                AND JSON_UNQUOTE(JSON_EXTRACT(t.input, '$.leadId')) = a.entity_id
                AND ABS(TIMESTAMPDIFF(SECOND, t.created_at, a.created_at)) <= 120)
           ELSE TRUE
         END
) AS spent
WHERE NOT EXISTS (SELECT 1 FROM ai_spend WHERE source = 'backfill');
