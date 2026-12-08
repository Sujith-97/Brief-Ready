import type {
  AnalysisRunStatus,
  ApiErrorCode,
  BriefStatus,
  ChecklistTaskCreationMode,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  ClarificationReviewStatus,
  ClarificationStatus,
  DeveloperApprovalStatus,
  DeveloperReviewDecisionStatus,
  ImportanceBand,
  MissingInfoSeverity,
  MissingInfoStatus,
  ProjectStatus,
  ReanalysisMode,
  ReadinessStatus,
  RequirementCategory,
  RequirementClassification,
  RequirementConflictKind,
  SourceType,
} from "./enums";
import type {
  BriefSectionData,
  ClientInstructionSourceType,
  ImportanceAssessment,
  ProjectSource,
  ReadinessMetrics,
  ReadinessReason,
} from "./domain";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface TableRelationship {
  foreignKeyName: string;
  columns: string[];
  isOneToOne: boolean;
  referencedRelation: string;
  referencedColumns: string[];
}

export interface Database {
  public: {
    Tables: {
      projects: {
        Row: {
          id: string;
          owner_id: string;
          name: string;
          client_name: string | null;
          summary: string;
          raw_input_text: string;
          status: ProjectStatus;
          readiness_score: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          name: string;
          client_name?: string | null;
          summary?: string;
          raw_input_text?: string;
          status?: ProjectStatus;
          readiness_score?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["projects"]["Insert"]>;
        Relationships: TableRelationship[];
      };
      project_sources: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          source_type: SourceType;
          source_label: string;
          content_hash: string;
          raw_text: string;
          char_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          source_type: SourceType;
          source_label: string;
          content_hash: string;
          raw_text: string;
          char_count: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["project_sources"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "project_sources_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      analysis_runs: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          idempotency_key: string;
          request_hash: string;
          reanalysis_mode: ReanalysisMode;
          status: AnalysisRunStatus;
          project_summary_used: string | null;
          prompt_versions: Json;
          model_name: string;
          claim_token: string | null;
          attempt_number: number;
          lease_expires_at: string | null;
          analysis_summary: string | null;
          result_summary: Json | null;
          error_code: ApiErrorCode | null;
          error_message: string | null;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          idempotency_key: string;
          request_hash: string;
          reanalysis_mode?: ReanalysisMode;
          status?: AnalysisRunStatus;
          project_summary_used?: string | null;
          prompt_versions?: Json;
          model_name: string;
          claim_token?: string | null;
          attempt_number?: number;
          lease_expires_at?: string | null;
          analysis_summary?: string | null;
          result_summary?: Json | null;
          error_code?: ApiErrorCode | null;
          error_message?: string | null;
          started_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["analysis_runs"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "analysis_runs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      analysis_run_sources: {
        Row: {
          id: string;
          analysis_run_id: string;
          project_source_id: string;
          project_id: string;
          owner_id: string;
          source_temp_key: string;
          source_label: string;
          source_type: SourceType;
          source_text: string;
          character_count: number;
          order_index: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          analysis_run_id: string;
          project_source_id: string;
          project_id: string;
          owner_id: string;
          source_temp_key: string;
          source_label: string;
          source_type: SourceType;
          source_text: string;
          character_count: number;
          order_index: number;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["analysis_run_sources"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "analysis_run_sources_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_analysis_run_sources_project_source_owned";
            columns: ["project_source_id", "project_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "project_sources";
            referencedColumns: ["id", "project_id", "owner_id"];
          },
          {
            foreignKeyName: "analysis_run_sources_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      requirements: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          code: string;
          title: string;
          description: string;
          category: RequirementCategory;
          classification: RequirementClassification;
          approval_status: DeveloperApprovalStatus;
          scope_impact: number;
          time_cost_impact: number;
          dependency_impact: number;
          urgency: number;
          weighted_importance_score: number;
          priority_band: ImportanceBand;
          importance_rationale: string | null;
          factor_rationales: ImportanceAssessment["factorRationales"] | null;
          reviewer_notes: string | null;
          approved_by: string | null;
          approved_at: string | null;
          analysis_run_id: string | null;
          ambiguity_notes: string | null;
          superseded_by_run_id: string | null;
          superseded_at: string | null;
          conflicts_with_requirement_id: string | null;
          conflict_kind: RequirementConflictKind | null;
          conflict_note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          code: string;
          title: string;
          description: string;
          category: RequirementCategory;
          classification: RequirementClassification;
          approval_status?: DeveloperApprovalStatus;
          scope_impact: number;
          time_cost_impact: number;
          dependency_impact: number;
          urgency: number;
          weighted_importance_score: number;
          priority_band?: ImportanceBand;
          importance_rationale?: string | null;
          factor_rationales?: ImportanceAssessment["factorRationales"] | null;
          reviewer_notes?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          analysis_run_id?: string | null;
          ambiguity_notes?: string | null;
          superseded_by_run_id?: string | null;
          superseded_at?: string | null;
          conflicts_with_requirement_id?: string | null;
          conflict_kind?: RequirementConflictKind | null;
          conflict_note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["requirements"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "requirements_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirements_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirements_superseded_by_run_id_fkey";
            columns: ["superseded_by_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirements_conflicts_with_requirement_id_fkey";
            columns: ["conflicts_with_requirement_id"];
            isOneToOne: false;
            referencedRelation: "requirements";
            referencedColumns: ["id"];
          },
        ];
      };
      requirement_evidence: {
        Row: {
          id: string;
          requirement_id: string;
          project_id: string;
          owner_id: string;
          source_type: SourceType;
          source_label: string;
          excerpt: string;
          location_hint: string | null;
          confidence_note: string | null;
          analysis_run_id: string | null;
          analysis_run_source_id: string | null;
          source_temp_key: string | null;
          project_source_id: string | null;
          clarification_response_id: string | null;
          start_offset: number | null;
          end_offset: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          requirement_id: string;
          project_id: string;
          owner_id: string;
          source_type: SourceType;
          source_label: string;
          excerpt: string;
          location_hint?: string | null;
          confidence_note?: string | null;
          analysis_run_id?: string | null;
          analysis_run_source_id?: string | null;
          source_temp_key?: string | null;
          project_source_id?: string | null;
          clarification_response_id?: string | null;
          start_offset?: number | null;
          end_offset?: number | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["requirement_evidence"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "requirement_evidence_requirement_id_fkey";
            columns: ["requirement_id"];
            isOneToOne: false;
            referencedRelation: "requirements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirement_evidence_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirement_evidence_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "requirement_evidence_analysis_run_source_id_fkey";
            columns: ["analysis_run_source_id"];
            isOneToOne: false;
            referencedRelation: "analysis_run_sources";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_requirement_evidence_authoritative_run_slot";
            columns: [
              "analysis_run_source_id",
              "analysis_run_id",
              "source_temp_key",
              "project_id",
              "owner_id",
              "source_type",
              "source_label",
            ];
            isOneToOne: false;
            referencedRelation: "analysis_run_sources";
            referencedColumns: [
              "id",
              "analysis_run_id",
              "source_temp_key",
              "project_id",
              "owner_id",
              "source_type",
              "source_label",
            ];
          },
          {
            foreignKeyName: "fk_requirement_evidence_project_source_owned";
            columns: ["project_source_id", "project_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "project_sources";
            referencedColumns: ["id", "project_id", "owner_id"];
          },
          {
            foreignKeyName: "requirement_evidence_clarification_response_id_fkey";
            columns: ["clarification_response_id"];
            isOneToOne: false;
            referencedRelation: "clarification_responses";
            referencedColumns: ["id"];
          },
        ];
      };
      missing_information: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          title: string;
          description: string;
          impact_summary: string;
          severity: MissingInfoSeverity;
          status: MissingInfoStatus;
          related_requirement_ids: string[];
          analysis_run_id: string | null;
          suggested_question: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          title: string;
          description: string;
          impact_summary: string;
          severity: MissingInfoSeverity;
          status?: MissingInfoStatus;
          related_requirement_ids?: string[];
          analysis_run_id?: string | null;
          suggested_question?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["missing_information"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "missing_information_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "missing_information_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      missing_information_requirements: {
        Row: {
          missing_info_id: string;
          requirement_id: string;
          project_id: string;
          owner_id: string;
          created_at: string;
        };
        Insert: {
          missing_info_id: string;
          requirement_id: string;
          project_id: string;
          owner_id: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["missing_information_requirements"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "missing_information_requirements_missing_info_id_fkey";
            columns: ["missing_info_id"];
            isOneToOne: false;
            referencedRelation: "missing_information";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "missing_information_requirements_requirement_id_fkey";
            columns: ["requirement_id"];
            isOneToOne: false;
            referencedRelation: "requirements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "missing_information_requirements_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      clarification_questions: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          missing_info_id: string | null;
          requirement_id: string | null;
          associated_requirement_ids: string[];
          analysis_run_id: string | null;
          question: string;
          context: string;
          recipient_role: string | null;
          status: ClarificationStatus;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          missing_info_id?: string | null;
          requirement_id?: string | null;
          associated_requirement_ids?: string[];
          analysis_run_id?: string | null;
          question: string;
          context?: string;
          recipient_role?: string | null;
          status?: ClarificationStatus;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["clarification_questions"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "clarification_questions_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clarification_questions_missing_info_id_fkey";
            columns: ["missing_info_id"];
            isOneToOne: false;
            referencedRelation: "missing_information";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clarification_questions_requirement_id_fkey";
            columns: ["requirement_id"];
            isOneToOne: false;
            referencedRelation: "requirements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clarification_questions_analysis_run_id_fkey";
            columns: ["analysis_run_id"];
            isOneToOne: false;
            referencedRelation: "analysis_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      clarification_responses: {
        Row: {
          id: string;
          question_id: string;
          project_id: string;
          owner_id: string;
          responder_name: string | null;
          response_text: string;
          submitted_at: string;
          review_status: ClarificationReviewStatus;
          reviewed_by: string | null;
          reviewed_at: string | null;
          review_notes: string | null;
          evidence_target_requirement_ids: string[];
        };
        Insert: {
          id?: string;
          question_id: string;
          project_id: string;
          owner_id: string;
          responder_name?: string | null;
          response_text: string;
          submitted_at?: string;
          review_status?: ClarificationReviewStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          review_notes?: string | null;
          evidence_target_requirement_ids?: string[];
        };
        Update: Partial<
          Database["public"]["Tables"]["clarification_responses"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "clarification_responses_question_id_fkey";
            columns: ["question_id"];
            isOneToOne: false;
            referencedRelation: "clarification_questions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clarification_responses_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      requirement_briefs: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          version: number;
          status: BriefStatus;
          title: string;
          summary: string;
          sections: BriefSectionData[];
          approved_requirement_ids: string[];
          unresolved_missing_info_ids: string[];
          generated_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          version?: number;
          status?: BriefStatus;
          title: string;
          summary?: string;
          sections?: BriefSectionData[];
          approved_requirement_ids?: string[];
          unresolved_missing_info_ids?: string[];
          generated_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["requirement_briefs"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "requirement_briefs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      checklist_tasks: {
        Row: {
          id: string;
          project_id: string;
          requirement_id: string;
          owner_id: string;
          title: string;
          description: string;
          status: ChecklistTaskStatus;
          priority: ChecklistTaskPriority;
          importance_score: number;
          assignee_name: string | null;
          due_date: string | null;
          creation_mode: ChecklistTaskCreationMode;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          requirement_id: string;
          owner_id: string;
          title: string;
          description?: string;
          status?: ChecklistTaskStatus;
          priority?: ChecklistTaskPriority;
          importance_score: number;
          assignee_name?: string | null;
          due_date?: string | null;
          creation_mode?: ChecklistTaskCreationMode;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["checklist_tasks"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "checklist_tasks_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "checklist_tasks_requirement_id_fkey";
            columns: ["requirement_id"];
            isOneToOne: false;
            referencedRelation: "requirements";
            referencedColumns: ["id"];
          },
        ];
      };
      readiness_assessments: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          score: number;
          status: ReadinessStatus;
          is_brief_ready: boolean;
          metrics: ReadinessMetrics | Json;
          reasons: ReadinessReason[];
          assessed_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          score: number;
          status: ReadinessStatus;
          is_brief_ready?: boolean;
          metrics?: ReadinessMetrics | Json;
          reasons?: ReadinessReason[];
          assessed_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["readiness_assessments"]["Insert"]
        >;
        Relationships: [
          {
            foreignKeyName: "readiness_assessments_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_project_source: {
        Args: {
          p_project_id: string;
          p_source_type: ClientInstructionSourceType;
          p_source_label: string;
          p_raw_text: string;
        };
        Returns: {
          replayed: boolean;
          source: ProjectSource;
        };
      };
      update_project_source: {
        Args: {
          p_source_id: string;
          p_source_type?: ClientInstructionSourceType | null;
          p_source_label?: string | null;
          p_raw_text?: string | null;
        };
        Returns: Database["public"]["Tables"]["project_sources"]["Row"];
      };
      claim_analysis_run: {
        Args: {
          p_project_id: string;
          p_idempotency_key: string;
          p_request_hash: string;
          p_reanalysis_mode?: ReanalysisMode;
          p_model_name?: string;
          p_prompt_versions?: Json;
          p_sources?: Json;
          p_lease_seconds?: number;
        };
        Returns: Json;
      };
      renew_analysis_run_lease: {
        Args: {
          p_run_id: string;
          p_claim_token: string;
          p_attempt_number: number;
          p_extend_seconds?: number;
        };
        Returns: string;
      };
      complete_analysis_run_persistence: {
        Args: {
          p_run_id: string;
          p_claim_token: string;
          p_attempt_number: number;
          p_analysis_summary: string;
          p_requirements: Json;
          p_missing_decisions?: Json;
          p_clarification_questions?: Json;
        };
        Returns: Json;
      };
      fail_analysis_run: {
        Args: {
          p_run_id: string;
          p_claim_token: string;
          p_attempt_number: number;
          p_error_code: string;
          p_error_message: string;
        };
        Returns: boolean;
      };
      review_requirement_approval: {
        Args: {
          p_requirement_id: string;
          p_approval_status: DeveloperReviewDecisionStatus;
          p_reviewer_notes?: string | null;
          p_clear_notes?: boolean;
        };
        Returns: Database["public"]["Tables"]["requirements"]["Row"];
      };
      create_requirement_with_evidence: {
        Args: {
          p_project_id: string;
          p_title: string;
          p_description: string;
          p_category: RequirementCategory;
          p_classification: RequirementClassification;
          p_scope_impact: number;
          p_time_cost_impact: number;
          p_dependency_impact: number;
          p_urgency: number;
          p_weighted_importance_score: number;
          p_priority_band: ImportanceBand;
          p_importance_rationale?: string | null;
          p_factor_rationales?: Json | null;
          p_ambiguity_notes?: string | null;
          p_evidence?: Json;
        };
        Returns: Database["public"]["Tables"]["requirements"]["Row"];
      };
      update_requirement_details: {
        Args: {
          p_requirement_id: string;
          p_title?: string | null;
          p_description?: string | null;
          p_category?: RequirementCategory | null;
          p_classification?: RequirementClassification | null;
          p_scope_impact?: number | null;
          p_time_cost_impact?: number | null;
          p_dependency_impact?: number | null;
          p_urgency?: number | null;
          p_weighted_importance_score?: number | null;
          p_priority_band?: ImportanceBand | null;
          p_importance_rationale?: string | null;
          p_factor_rationales?: Json | null;
          p_ambiguity_notes?: string | null;
        };
        Returns: Database["public"]["Tables"]["requirements"]["Row"];
      };
      add_client_instruction_evidence: {
        Args: {
          p_requirement_id: string;
          p_source_type: Exclude<SourceType, "clarification">;
          p_source_label: string;
          p_excerpt: string;
          p_location_hint?: string | null;
          p_confidence_note?: string | null;
        };
        Returns: Database["public"]["Tables"]["requirement_evidence"]["Row"];
      };
      review_clarification_response_atomic: {
        Args: {
          p_response_id: string;
          p_review_status: Exclude<ClarificationReviewStatus, "pending_review">;
          p_review_notes?: string | null;
          p_evidence_target_requirement_ids?: string[];
        };
        Returns: Json;
      };
      compute_project_readiness_metrics: {
        Args: {
          p_project_id: string;
        };
        Returns: Json;
      };
      record_readiness_assessment: {
        Args: {
          p_project_id: string;
          p_score: number;
          p_status: ReadinessStatus;
          p_is_brief_ready: boolean;
          p_metrics: Json;
          p_reasons: Json;
          p_assessed_at?: string;
        };
        Returns: Database["public"]["Tables"]["readiness_assessments"]["Row"];
      };
      create_requirement_brief_version: {
        Args: {
          p_project_id: string;
          p_title: string;
          p_summary: string;
          p_sections: Json;
          p_approved_requirement_ids: string[];
          p_unresolved_missing_info_ids?: string[];
          p_status?: BriefStatus;
        };
        Returns: Database["public"]["Tables"]["requirement_briefs"]["Row"];
      };
      update_requirement_brief_section: {
        Args: {
          p_brief_id: string;
          p_section_id: string;
          p_title?: string | null;
          p_content?: string | null;
          p_status?: BriefStatus | null;
        };
        Returns: Database["public"]["Tables"]["requirement_briefs"]["Row"];
      };
      generate_checklist_tasks_from_approved: {
        Args: {
          p_project_id: string;
        };
        Returns: Json;
      };
    };
  };
}
