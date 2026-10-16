-- What an AI call knows about where its enquiry came from and how it was greeted:
--   context  { source, journey, step, title, reference, introLine, gender, voice }

ALTER TABLE calling_calls ADD COLUMN context JSON NULL;
