-- výchozí text e-mailu dokladů bez výzvy „odpovězte na tento e-mail“ (jen přesně výchozí věta, vlastní texty zůstanou)
UPDATE "org_entity" SET "mail_invoice_body" = replace("mail_invoice_body", 'Děkujeme za spolupráci. Kdybyste měli jakýkoli dotaz, stačí odpovědět na tento e-mail.', 'Děkujeme za spolupráci.')
  WHERE "mail_invoice_body" LIKE '%stačí odpovědět na tento e-mail.%';
UPDATE "org_entity" SET "mail_advance_body" = replace("mail_advance_body", 'Děkujeme a v případě dotazů stačí odpovědět na tento e-mail.', 'Děkujeme.')
  WHERE "mail_advance_body" LIKE '%stačí odpovědět na tento e-mail.%';
