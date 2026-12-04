CREATE INDEX "employees_simper_type_id_idx" ON "employees" USING btree ("simper_type_id");--> statement-breakpoint
CREATE INDEX "tickets_printer_id_idx" ON "tickets" USING btree ("printer_id");--> statement-breakpoint
CREATE INDEX "units_model_id_idx" ON "units" USING btree ("model_id");--> statement-breakpoint
CREATE INDEX "units_simper_code_id_idx" ON "units" USING btree ("simper_code_id");--> statement-breakpoint
CREATE INDEX "units_department_id_idx" ON "units" USING btree ("department_id");