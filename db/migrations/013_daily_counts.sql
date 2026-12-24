-- How often something limited per day (IST) has happened, for the whole site: 'gr_translation' is
-- new GR translations, which cost money. The limit is app_settings 'translate.daily_new'
-- (200 when it is not set; 0 stops new ones). Holds no personal data.
CREATE TABLE daily_counts (
  day   date    NOT NULL,
  name  text    NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, name)
);
