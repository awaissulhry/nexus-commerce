-- Written by hand (Prisma does not model CHECK constraints), after 202612231800_auth_start_page_schema. When the migrations are
-- renumbered, keep this file as it is under its new timestamp.
--
--   User.startPage   the page an office person begins with. Held here for every login:
--                      an address inside their company, never another site ("//…", "https:…") and never the company's own prefix
--                      ("/w/…"): a page, or a saved view of a list. It is a convenience, it opens nothing by itself.
--                      only an office person has one: a partner person begins at their portal's own first page.

ALTER TABLE "User" ADD CONSTRAINT "User_start_page_check"
  CHECK ("startPage" IS NULL OR ("audience" = 'OFFICE' AND length("startPage") <= 200 AND "startPage" ~ '^/[a-z0-9-]+(/[a-z0-9-]+)*([?]savedView=[0-9a-fA-F-]{36})?$' AND "startPage" !~ '^/w(/|$)'));
