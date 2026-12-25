-- Operator-only recovery, executed with bound values in the private people DB.
-- Bind the exact admin hostname and the previously confirmed credential ID.
-- Require one affected key and verify cascading session removal before setup.
DELETE FROM keys
WHERE host = ?1 AND account = 'owner:' || ?1 AND credential = ?2
  AND NOT EXISTS (
    SELECT 1 FROM challenges
    WHERE host = ?1 AND account = 'owner:' || ?1
      AND expires > unixepoch() * 1000
  );
