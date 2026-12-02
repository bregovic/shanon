-- hodinové řádky výkazů: množství se nevede zvlášť (bylo = hodiny), sloupec Množství je jen pro činnosti v jednotkách
UPDATE "hr_timesheet_line" SET "qty" = NULL WHERE "qty" = "hours";
