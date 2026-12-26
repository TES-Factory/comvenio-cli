/**
 * Reasons of the finance-service (app/routes, app/crud) that may reach the customer
 * as their bare code. The service writes them as {"code": "<code>"} or as
 * "<code>: <english text>"; the text can name an account, a position or a person of
 * the club, so only the code passes — never the text after it (BUG 8916dcef).
 *
 * Every finance action answers only after the finance right of the caller in the
 * club of the sign-in (the K14 club check in the connector), so the codes speak of
 * the caller's own club. Each code is a fixed snake_case word of the service; a new
 * code is added here after a look at what its route checks first.
 *
 * Source: git grep of detail codes in finance-service origin/dev, 2026-12-05.
 * The Datenhoheit codes (finance_locked, …) stay in PUBLIC_DETAIL_CODES.
 */
export const FINANCE_DETAIL_CODES: ReadonlySet<string> = new Set([
  "account_has_bookings", "account_has_open_transfer", "account_method_mismatch", "already_labeled",
  "already_set_up", "amount_invalid", "amount_mismatch", "analysis_limit_reached", "audit_errors",
  "audit_export_not_found", "audit_export_too_large", "bank_details_required", "booking_before_opening",
  "booking_date_outside_period", "cash_negative", "cash_report_in_kind", "cash_report_invalid",
  "change_reason_required", "check_value_invalid", "child_node_outside_parent", "claim_action_pending",
  "claim_missing", "claim_not_allowed", "claim_not_approved", "claim_not_submitted", "claim_required",
  "claim_status_invalid", "closed_plan_confirmation_required", "club_admin_required",
  "correction_reason_required", "default_department_missing", "default_department_plan",
  "department_is_default", "department_plans_retired", "department_transfer_invalid",
  "department_transfer_not_found", "device_unknown", "document_file_forbidden", "document_file_invalid",
  "document_file_taken", "document_label_invalid", "document_node_required", "document_not_found",
  "document_plan_mismatch", "document_window_invalid", "encryption_migration_pending",
  "entry_already_reversed", "entry_delete_not_allowed", "entry_locked", "entry_not_found", "entry_objected",
  "entry_part_of_transfer", "entry_read_only", "entry_reversal_fixed", "event_in_other_plan",
  "event_not_found", "event_required", "expense_claim_not_found", "finance_or_event_permission_required",
  "finance_or_object_permission_required", "finance_permission_required", "grant_exists", "grant_invalid",
  "grant_manage_required", "grant_node_is_owner", "grant_not_found", "iban_invalid",
  "journal_number_conflict", "link_kind_invalid", "lock_target_required", "money_account_archived",
  "money_account_default_not_bank", "money_account_invalid", "money_account_kept_elsewhere",
  "money_account_name_taken", "money_account_not_granted", "money_account_other_department",
  "money_account_required", "money_account_stripe_not_provider", "money_account_stripe_taken",
  "money_account_stripe_unknown", "no_grant", "node_filter_incomplete", "node_not_found", "node_not_in_plan",
  "not_a_member", "note_required", "objection_not_own", "objection_open", "objection_reason_required",
  "objection_resolved", "objections_open", "open_item_invalid", "open_item_not_found",
  "opening_after_bookings", "opening_derived", "opening_fixed", "opening_mismatch", "opening_provisional",
  "opening_stale", "own_submission", "period_invalid", "period_not_on_department", "period_reported",
  "personal_grant_required", "plan_audited", "plan_closed", "plan_not_bookable", "plan_not_closed",
  "plan_not_found", "plan_scope_locked", "planned_period_invalid", "position_conflict",
  "position_not_in_period", "position_outside_subtree", "position_required", "presale_has_no_shopping_list",
  "procedure_doc_conflict", "procedure_doc_invalid", "procedure_doc_version_not_found", "reason_required",
  "receipt_action_pending", "receipt_already_set", "receipt_file_in_use", "receipt_file_invalid",
  "receipt_file_type", "receipt_file_unavailable", "receipt_forbidden", "receipt_move_refused",
  "receipt_not_attached", "receipt_plan_fixed", "receipt_required", "receipt_scan_kind",
  "receipt_scan_not_found", "receipt_scan_open", "receipt_scan_processed", "receipt_scan_status_invalid",
  "receipt_too_large", "recovery_grant_required", "rejection_reason_required", "report_approved",
  "report_stale", "resolution_invalid", "resolution_not_found", "reversal_of_reversal",
  "reversal_reason_required", "role_only_for_event", "rubric_not_found", "rubric_not_in_catalog",
  "rubric_required", "settlement_account_invalid", "setup_grants_for_self_only", "split_child_has_entries",
  "split_node_ambiguous", "split_node_is_parent", "split_node_twice", "split_total_changed",
  "successor_report_approved", "takeover_positions_required", "target_has_no_finance_right",
  "tax_sphere_invalid", "team_department_mismatch", "transfer_account_changed", "transfer_account_required",
  "transfer_entry_reversed", "transfer_no_active_plan", "transfer_not_confirmed", "transfer_not_pending",
  "transfer_plan_not_active", "transfer_unclear", "unapproved_entries_in_period", "use_recovery_route",
  "window_group_not_found", "window_invalid", "window_part_negative",
  // Refusals that carried only an English sentence until finance-service fix/finance-codes-ohne-code
  // (Vereinsjahr-Simulation B20): bookings, positions, plans, investments, cash reports.
  "actual_requires_completed", "context_id_required", "copy_same_year", "core_fields_frozen",
  "date_range_invalid", "entry_already_approved", "entry_amount_missing", "entry_type_unknown",
  "festival_nesting_depth", "four_eyes_self_approval", "generated_line_not_deletable",
  "generated_line_read_only", "investment_plan_read_only", "item_status_unknown", "loan_detail_exists",
  "loan_detail_present", "manual_entries_would_be_discarded", "monthly_payment_required", "nothing_to_generate",
  "parent_has_children",
  "parent_in_other_plan", "parent_is_self", "plan_not_active", "plan_read_only", "position_has_entries",
  "position_not_linked_to_event", "repayment_terms_loan_only", "repayment_type_unknown",
  "report_not_approvable", "report_not_rejectable", "report_not_submittable", "shopping_import_needs_event",
  "source_type_unknown", "status_transition_invalid", "status_unknown", "use_close_route",
  "year_range_invalid",
  // Contract steuerprofil v1 §§ 1–5 (finance-service PR #135): tax profile, VAT per entry and
  // the VAT default of a position. entry_reversal_fixed stands above. tax_profile_missing is a
  // 404: public-tool-error passes it only for cai.finance.42.tax_profile.
  // The connector's own: tax_profile_tax_number_invalid (a masked or blank tax number) and
  // tax_profile_read_failed / tax_profile_stored_invalid (set stopped before the PUT, nothing written).
  "tax_profile_missing", "tax_profile_opt_out_invalid", "tax_profile_regime_input_tax", "tax_profile_tax_number_invalid",
  "tax_profile_read_failed", "tax_profile_stored_invalid",
  // steuerprofil v2 § 3.1/3.7: the year holds v2 facts that v1 cannot show; read or write it over v2.
  "tax_profile_needs_v2",
  // steuerprofil v2 § 3.4/3.7: the conditional write and the bound recalculation refused, nothing
  // changed; tax_profile_mark_missing is the connector's own (the read carried no usable mark).
  "tax_profile_revision_mismatch", "tax_recalculate_preview_stale", "tax_profile_mark_missing",
  "tax_profile_share_invalid", "tax_profile_vat_id_invalid", "tax_profile_year_closed",
  "vat_rate_not_allowed", "vat_rate_required", "vat_rate_unknown", "vat_treatment_invalid",
  // steuerprofil v2.5 § C (payment dates, correction notes, payment groups) with § H.1 (the D15
  // probe). They reach the CLI on the existing routes too: PATCH of an entry
  // (payment_date_crosses_year, document_group_movement_mismatch, document_group_sum_mismatch),
  // single approval and reversal of a member (document_group_incomplete). The sentence after the
  // code can name an entry or a group; only the code passes. The 404s
  // (document_group_not_found, document_group_entry_not_member) stay NOT_FOUND without a reason.
  "payment_date_confirmation_required", "payment_date_correction_department_transfer", "payment_date_correction_exists",
  "payment_date_correction_reversed", "payment_date_correction_transfer", "payment_date_correction_unchanged",
  "payment_date_crosses_year", "payment_date_reason_required",
  "document_group_changed", "document_group_club_mismatch", "document_group_empty", "document_group_entry_not_member",
  "document_group_entry_taken", "document_group_fixed", "document_group_in_kind", "document_group_incomplete",
  "document_group_movement_mismatch", "document_group_not_found", "document_group_not_open", "document_group_reason_required",
  "document_group_sum_mismatch", "document_group_transfer_entry",
  "payment_date_probe_filter_unknown", "payment_date_probe_too_large",
  // steuerprofil v2.5 § C, used from the stock: the group reversal answers 422 no_open_day like
  // the single reversal (Gegenlesen a1da7de6, 4).
  "no_open_day",
  // steuerprofil v2.9 § 6 (chain of payment-date notes): the six payment_date_* codes answer
  // POST /entries/{id}/payment-date-correction and POST /document-groups/{id}/payment-date-correction
  // (follow-up notes, clarifications, withdrawals). No connector action calls these routes yet
  // (candidate since v2.5); the codes stand ready for it. The sentence after a code can name an
  // entry, a group or the head of the chain; only the code passes.
  // recording_clock_behind (§ 7, also on the existing reversals) is deliberately NOT here: this
  // list lets the first word of any conflict through, and that code carries the sentence "nothing
  // was written". The client turns only the finance 503 into the bare code, and the bare code
  // reaches the customer through PUBLIC_REASON_SENTENCES (Gegenlesen 5c043fdd).
  "payment_date_correction_unknown", "payment_date_correction_not_current", "payment_date_correction_chain_unclear",
  "payment_date_correction_chain_not_enabled", "payment_date_correction_changed", "payment_date_receipt_required",
  // finanz-fluss v1 § 1 (finance-service #155): the kind of a position — a sub position keeps the
  // kind of its parent; changing the kind of a position with entries needs kind_change_reason.
  "position_kind_parent_mismatch", "position_kind_reason_required",
  // finanz-fluss v1.1a § 14 (finance-service #156): the check point of the write paths (§ 6.4),
  // the cash shortfall cases (§ 6.5, cai.finance.24 shortfall_*), the held rows of a cash report
  // (§ 5.2: report_not_approved answers entries with as=approved) and the reversal of an entry
  // whose account belongs to no account of the club (money_account_foreign). The sentence after
  // a code can name a day, an account or a case; only the code passes. cash_shortfall_not_found
  // is a 404 and stays NOT_FOUND. switch_evidence_unavailable is a 503 that wrote nothing: like
  // recording_clock_behind it is NOT here, the client reads it by its code (client.ts).
  "payment_day_in_closed_period", "money_account_foreign", "report_not_approved",
  // finanz-fluss v1.4 § 2 no. 2, § 3 no. 4: a payment-date note that touches a closed plan without
  // the matching confirmation (422, nothing written). The sentence after the code names the plan
  // and its id; only the code passes, with the fixed sentence of PUBLIC_REASON_SENTENCES.
  "closed_period_confirmation_required",
  // The connector's own (v1.4 § 3 no. 4): the check route is missing (older service, 404/405);
  // the note is not sent.
  "closed_period_check_missing",
  // The connector's own (finanz-fluss v1.6 § 3 no. 5): even the short form of the hint exceeds
  // 1,000 characters; no confirmation, nothing sent.
  "closed_period_hint_too_long",
  // The connector's own (finanz-fluss v1.6 § 2.10 no. 1): an older CLI would confirm the reversal by itself.
  "cli_update_required",
  "cash_shortfall_open", "cash_shortfall_evidence_required", "cash_shortfall_reason_required",
  "cash_shortfall_transition_invalid", "cash_shortfall_filter_invalid",
  // finanz-fluss v1.2 (Z4.1): project links, take-over, completion, classification, reassign.
  // The sentence after a code can name a plan year or an amount; only the code passes.
  "flow_link_function_mismatch", "flow_link_other_club", "flow_link_reason_required", "flow_link_removed",
  "flow_link_target_in_use", "flow_link_target_invalid", "flow_link_target_type_unsupported",
  "take_over_amount_invalid", "take_over_department_plan", "parts_sum_mismatch",
  "actual_cost_derived", "status_via_complete", "item_canceled",
  "classification_note_required", "classification_unsupported",
  "reassign_other_plan", "reassign_reason_required", "reassign_target_not_linked",
  // finanz-fluss v1.3 (Z4.2, finance-service #160) B13: funding case and decisions, loan terms and
  // schedule, final costs, instalments, liquidity window, capital confirmation. The sentence after
  // a code can name a decision, an entry, a plan year or an amount; only the code passes.
  // decision_duplicate_suspected names the twin decision in its sentence: the CLI reads it with
  // `decisions`, the code alone travels. capital_confirmation_required is the connector's own
  // refusal before sending (the service drops the answer without the confirmed amount silently);
  // service_type_invalid as well: a number or boolean of a decision or an instalment that the
  // service would not read as one, refused before the preview (Gegenlesen 51b24773..1aba4c74, 8).
  "funding_case_exists", "funding_case_in_use", "funding_case_type_invalid", "funding_case_role_unsupported",
  "funding_case_basis_invalid", "funding_case_purpose_required", "assessment_ref_invalid",
  "decision_changed", "decision_claim_invalid", "decision_correction_target_invalid", "decision_duplicate_suspected",
  "decision_idempotency_conflict", "decision_order_invalid", "decision_reason_required", "decision_repayment_invalid",
  "open_item_plan_mismatch",
  "loan_terms_invalid", "loan_schedule_incomplete", "loan_schedule_negative_amortization",
  "final_cost_below_paid", "item_not_completed",
  "instalment_unknown", "instalment_amount_invalid", "instalment_positions_missing", "instalment_entries_invalid",
  "instalment_position_not_club_wide", "flow_link_node_not_club_wide", "instalment_already_booked",
  "instalment_entry_taken", "instalment_link_changed", "instalment_entry_changed", "instalment_loan_repaid",
  "instalment_receipt_ambiguous", "booking_date_required", "payment_date_required",
  "liquidity_window_invalid", "capital_confirmation_mismatch", "capital_confirmation_required", "service_type_invalid",
  // Reasons of the v1.2/v1.3 routes the first lists missed (found 2026-12-14, when the Z4.2 run on DEV
  // showed only "Die Eingabe passt nicht zur Action"). All of them answer after the finance right.
  "take_over_duplicate_line", "take_over_sphere_required", "flow_link_conflict", "flow_node_changed",
  "transfer_position_no_project", "reassign_transfer_entry", "reassign_external_source", "invalid_reference_date",
  // finance-audit-assignment v1 § 3 (all but the 404 audit_assignment_not_found): the assignment of a
  // member to a budget year. They answer after
  // the club-wide write right, so they speak of the caller's own club.
  "audit_plan_is_draft", "audit_assignment_exists", "audit_evidence_pending", "audit_assignment_ended",
  "audit_assignment_date_invalid", "audit_assignee_not_member",
  // finance-audit-assignment v1.3 § 1, § 2, § 3 and v1.4 § 2.5: a befangene person (409), the period
  // not yet ended (409), a confirmation without an effective assignment (403, passed only for the
  // audit label of cai.finance.21.plan_period) and the limit of the resend (429).
  "audit_assignee_not_independent", "plan_period_not_ended", "audit_label_assignee_only", "audit_notice_limit",
  // finance-audit-assignment v2 § 12 (§ 8.1, § 8.2, § 8.4) and v2.1 § 8: the auditor without an account
  // (no_grant stands above). A 403 and a 404 pass only where tool-set.ts names them; audit_link_not_configured
  // and user_service_unavailable only with the client's mark "nothing written" (MARKED_REASONS).
  "audit_session_invalid", "audit_link_code_wrong", "audit_link_four_eyes", "audit_remark_not_yours",
  "audit_link_not_found", "audit_device_not_found", "audit_remark_not_found", "audit_link_expired",
  "audit_link_locked", "audit_link_device_limit", "audit_link_device_removed",
  "audit_session_recheck_required", "audit_bundle_running", "audit_auditor_name_similar",
  "audit_link_use_reissue", "audit_assignment_not_link", "audit_remark_limit", "audit_remark_closed",
  "audit_remark_answered", "audit_link_not_configured", "user_service_unavailable", "device_id_required",
  "audit_link_approval_declaration_required", "audit_independence_declaration_required",
  "audit_assignee_ambiguous", "audit_auditor_invalid", "audit_appointment_required",
  "audit_remark_text_invalid", "audit_remark_entry_invalid", "kinds_invalid", "audit_link_rate_limited",
  "audit_link_reissue_limit", "member_service_unavailable", "audit_log_unavailable",
  // The connector's own refusal over an AI assistant (/mcp): the code of the audit link leaves only over the CLI.
  "audit_link_code_cli_only",
  // Its own refusal of settings update, and member_service_unavailable where the client can say "nothing written".
  "audit_link_four_eyes_off_confirm", "audit_member_check_unavailable",
  // finance-key-grant-cli v1 § 5: grant_manage_required and target_has_no_finance_right stand
  // above (403, passed only for cai.finance.40.crypto, REVIEWED_REFUSALS_OF_ACTION); finance_locked
  // and club_encryption_not_set_up are Datenhoheit codes in PUBLIC_DETAIL_CODES. device_not_waiting
  // is the connector's own 404 of the grant_add preview (nothing sent), passed only for that action.
  "device_not_waiting",
  // budget seasons (01 DC-4): the club has no season start yet (422 after the finance right), it
  // speaks of the caller's own club settings.
  "season_not_configured",
  // finanz-pruefsicherheit v1a § 3 (no booking day after today, Europe/Berlin) and v1b § 3, § 4
  // (closing only after the period with a statement per account): 422 after the finance right,
  // they speak of the caller's own plan and accounts.
  "booking_date_in_future",
  "period_not_ended", "statement_missing", "statement_not_at_period_end", "statement_difference",
  "statement_incomplete", "statement_date_outside_period", "statement_negative",
  // finanz-pruefsicherheit v1c § 9: receipt checksum on attach and the audit package. 409, 429, 503 after
  // the finance right, so they speak of the caller's own plan. receipt_too_large (413),
  // receipt_file_invalid (422) and finance_permission_required (403) stand above;
  // finance_locked (423) is a Datenhoheit code in PUBLIC_DETAIL_CODES.
  "receipt_checksum_mismatch", "receipt_file_other_plan", "content_service_unavailable",
  "audit_export_without_receipt_list", "audit_export_package_busy", "audit_export_protocol_unavailable", "audit_export_integrity",
  // steuerprofil v2.4 § C.8 (all but the 404 clarification_not_found; content_service_unavailable stands
  // above, finance_locked is a Datenhoheit code): the clarification cases of the club. They answer after
  // the finance right of the club of the sign-in, so they speak of the caller's own club.
  "clarification_filter_invalid", "clarification_status_invalid", "clarification_reason_required", "clarification_reason_invalid",
  "clarification_resolution_incomplete", "clarification_resolution_invalid", "clarification_evidence_invalid",
  "clarification_resolved_by_source", "clarification_stale", "clarification_transition_invalid", "clarification_audit_failed",
  // steuerprofil v2 § 5 (all but the 404 tax_declaration_not_found): declarations towards the tax office.
  "tax_declaration_kind_invalid", "tax_declaration_effective_invalid", "tax_declaration_field_required", "tax_declaration_revokes_nothing",
  "tax_declaration_document_invalid", "tax_declaration_referenced",
  // steuerprofil v2.2 § A.5 and v2 § 7 (all but the 404 input_tax_key_not_found): the input tax allocation keys.
  "input_tax_key_area_invalid", "input_tax_key_final", "input_tax_key_in_use", "input_tax_key_method_invalid", "input_tax_key_method_unspecified",
  "input_tax_key_name_taken", "input_tax_key_object_invalid", "input_tax_key_reason_required", "input_tax_key_share_invalid",
  "input_tax_key_whole_percent", "input_tax_key_year_invalid",
  // Expense claims (belegerfassung-03 § 4.4, -05 § 4.3): approve and settle, after the club-wide finance right.
  "position_other_club", "presale_plan_mismatch", "transit_position_fixed",
  // finance-service #212 (receipt-capture v1.1 § 4): never paid twice, never more than is open. The JSON behind claim_maybe_paid
  // reaches the caller only as the checked sentence of expense-claims.ts.
  "claim_maybe_paid", "claim_nothing_open", "claim_receipt_overbooked", "claim_amount_changed", "claim_busy", "entry_pays_other_claim",
  "entry_pays_claim_already", "entry_no_payout",
  // finance-opening-correction v1 § 2, § 4 no. 2, § 5 no. 1 (finance-service #198): the correction of a
  // fixed opening balance. They answer after the club-wide finance write right, so they speak of the
  // caller's own plan and accounts; the sentence after a code can name an account, only the code
  // passes. plan_closed, period_reported, opening_derived, reason_required, receipt_required,
  // cash_negative and booking_before_opening stand above; the 404 not_found passes by REVIEWED_NOT_FOUND (public-tool-error);
  // finance_locked is a Datenhoheit code (PUBLIC_DETAIL_CODES). idempotency_conflict is public as a
  // bare word there; the finance-service writes it with a sentence after the colon, so it is here too.
  "idempotency_conflict", "opening_not_fixed", "correction_stale", "successor_opening_fixed", "opening_missing", "opening_derivable",
  "correction_kind_unsupported", "correction_amount_invalid", "opening_error_not_confirmed", "booking_date_outside_plan",
  "correction_position_fixed", "opening_corrected",
]);
