-- Is a published article actually on the website?
--
-- Publishing writes a snapshot that the website's build reads; it does not prove the build ran. The
-- last check of the real URL is stored on the publication so the pipeline can say "live", "not on the
-- site yet" or "withdrawn but still served" without fetching anything on page load.
--
-- One ALTER statement on purpose: it is atomic, so a failure cannot leave half the columns behind.

ALTER TABLE publications
  ADD COLUMN live_status      VARCHAR(20)   NULL AFTER withdrawn_at,  -- live | mismatch | missing | removed | still_live | error
  ADD COLUMN live_url         VARCHAR(2048) NULL AFTER live_status,   -- the URL that was checked
  ADD COLUMN live_http_status SMALLINT      NULL AFTER live_url,
  ADD COLUMN live_detail      VARCHAR(500)  NULL AFTER live_http_status,
  ADD COLUMN live_checked_at  DATETIME(3)   NULL AFTER live_detail;
