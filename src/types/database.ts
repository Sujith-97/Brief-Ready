import type {
  BriefStatus,
  ChecklistTaskPriority,
  ChecklistTaskStatus,
  ClarificationReviewStatus,
  ClarificationStatus,
  DeveloperApprovalStatus,
  MissingInfoSeverity,
  MissingInfoStatus,
  ProjectStatus,
  RequirementCategory,
  RequirementClassification,
  SourceType,
  VerificationFindingKind,
  VerificationReviewAction,
} from "./enums";
import type { BriefSectionData, ReadinessReason } from "./domain";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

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
        Relationships: [];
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
          importance_rationale: string | null;
          reviewer_notes: string | null;
          approved_by: string | null;
          approved_at: string | null;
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
          importance_rationale?: string | null;
          reviewer_notes?: string | null;
          approved_by?: string | null;
          approved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["requirements"]["Insert"]>;
        Relationships: [];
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
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["requirement_evidence"]["Insert"]
        >;
        Relationships: [];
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
          resolution_note: string | null;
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
          resolution_note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["missing_information"]["Insert"]
        >;
        Relationships: [];
      };
      analysis_runs: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          source_type: SourceType;
          source_label: string;
          source_text: string;
          analysis_summary: string;
          verification_report: Json;
          grounding_report: Json;
          created_requirement_ids: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          source_type: SourceType;
          source_label: string;
          source_text: string;
          analysis_summary?: string;
          verification_report?: Json;
          grounding_report?: Json;
          created_requirement_ids?: string[];
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["analysis_runs"]["Insert"]
        >;
        Relationships: [];
      };
      verification_finding_reviews: {
        Row: {
          id: string;
          analysis_run_id: string;
          project_id: string;
          owner_id: string;
          finding_kind: VerificationFindingKind;
          finding_index: number;
          action: VerificationReviewAction;
          promoted_requirement_id: string | null;
          reason: string | null;
          reviewed_by: string;
          reviewed_at: string;
        };
        Insert: {
          id?: string;
          analysis_run_id: string;
          project_id: string;
          owner_id: string;
          finding_kind: VerificationFindingKind;
          finding_index: number;
          action: VerificationReviewAction;
          promoted_requirement_id?: string | null;
          reason?: string | null;
          reviewed_by: string;
          reviewed_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["verification_finding_reviews"]["Insert"]
        >;
        Relationships: [];
      };
      clarification_questions: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          missing_info_id: string | null;
          requirement_id: string | null;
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
          question: string;
          context: string;
          recipient_role?: string | null;
          status?: ClarificationStatus;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["clarification_questions"]["Insert"]
        >;
        Relationships: [];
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
        };
        Update: Partial<
          Database["public"]["Tables"]["clarification_responses"]["Insert"]
        >;
        Relationships: [];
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
          summary: string;
          sections: BriefSectionData[];
          approved_requirement_ids?: string[];
          unresolved_missing_info_ids?: string[];
          generated_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["requirement_briefs"]["Insert"]
        >;
        Relationships: [];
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
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          requirement_id: string;
          owner_id: string;
          title: string;
          description: string;
          status?: ChecklistTaskStatus;
          priority?: ChecklistTaskPriority;
          importance_score: number;
          assignee_name?: string | null;
          due_date?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["checklist_tasks"]["Insert"]
        >;
        Relationships: [];
      };
      readiness_assessments: {
        Row: {
          id: string;
          project_id: string;
          owner_id: string;
          score: number;
          status: string;
          is_brief_ready: boolean;
          reasons: ReadinessReason[];
          assessed_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          owner_id: string;
          score: number;
          status: string;
          is_brief_ready: boolean;
          reasons: ReadinessReason[];
          assessed_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["readiness_assessments"]["Insert"]
        >;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_requirements_with_evidence: {
        Args: {
          p_project_id: string;
          p_items: Json;
        };
        Returns: {
          requirement_id: string;
          code: string;
        }[];
      };
      persist_project_analysis: {
        Args: {
          p_project_id: string;
          p_requirements: Json;
          p_missing_info: Json;
          p_clarifications: Json;
          p_project_status: string;
          p_analysis_summary?: string | null;
        };
        Returns: Json;
      };
      update_requirement_details: {
        Args: {
          p_requirement_id: string;
          p_patch: Json;
        };
        Returns: Database["public"]["Tables"]["requirements"]["Row"][];
      };
      review_requirement_approval: {
        Args: {
          p_requirement_id: string;
          p_approval_status: string;
          p_reviewer_notes?: string | null;
        };
        Returns: Database["public"]["Tables"]["requirements"]["Row"][];
      };
      add_requirement_evidence: {
        Args: {
          p_project_id: string;
          p_requirement_id: string;
          p_items: Json;
        };
        Returns: Database["public"]["Tables"]["requirement_evidence"]["Row"][];
      };
      create_requirement_brief_version: {
        Args: {
          p_project_id: string;
          p_status: string;
          p_title: string;
          p_summary: string;
          p_sections: Json;
          p_approved_requirement_ids: string[];
          p_unresolved_missing_info_ids: string[];
        };
        Returns: Database["public"]["Tables"]["requirement_briefs"]["Row"][];
      };
      record_readiness_assessment: {
        Args: {
          p_project_id: string;
          p_score: number;
          p_status: string;
          p_is_brief_ready: boolean;
          p_reasons: Json;
          p_assessed_at?: string;
        };
        Returns: Database["public"]["Tables"]["readiness_assessments"]["Row"][];
      };
      promote_verification_missed_requirement: {
        Args: {
          p_analysis_run_id: string;
          p_finding_index: number;
          p_scope_impact?: number;
          p_time_cost_impact?: number;
          p_dependency_impact?: number;
          p_urgency?: number;
          p_weighted_importance_score?: number;
          p_reason?: string | null;
        };
        Returns: Json;
      };
    };
  };
}
