-- 014: questions left behind by deleted profiles.
--
-- Deleting a profile used to clear only the phone number on its chat_audit rows and left the
-- question. The API now clears the words in the same transaction; this does it for profiles
-- deleted before. The rows stay, for spend.
UPDATE chat_audit SET asked = NULL, searched = NULL
WHERE phone IS NULL AND (asked IS NOT NULL OR searched IS NOT NULL);
