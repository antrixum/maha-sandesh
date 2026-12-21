-- Sign-in with mobile number and password (C.28), beside the WhatsApp code.
--
--   password_hash        scrypt, salted (api/auth.js); never sent to the browser
--   phone_verified_at    when the number was last confirmed by a WhatsApp code. A
--                        profile made with a password starts without it: it can
--                        use chat, but the worker sends it no alerts until then
--   sessions_valid_from  sign-in tokens issued before this are refused (set when a
--                        password is reset, or a confirmed owner takes a number back)
ALTER TABLE users
  ADD COLUMN password_hash       text,
  ADD COLUMN password_set_at     timestamptz,
  ADD COLUMN phone_verified_at   timestamptz,
  ADD COLUMN sessions_valid_from timestamptz;

-- Every profile so far was made by a WhatsApp code.
UPDATE users SET phone_verified_at = created_at;

-- v1's plain credential columns never existed here; make sure they never do.
ALTER TABLE users DROP COLUMN IF EXISTS password, DROP COLUMN IF EXISTS dob;
