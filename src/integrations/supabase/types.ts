export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      about_page_content: {
        Row: {
          founder_name: string
          founder_photo_url: string | null
          founder_story: string
          founder_title: string
          id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          founder_name?: string
          founder_photo_url?: string | null
          founder_story?: string
          founder_title?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          founder_name?: string
          founder_photo_url?: string | null
          founder_story?: string
          founder_title?: string
          id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      academic_events: {
        Row: {
          created_at: string | null
          created_by: string | null
          description: string | null
          end_date: string | null
          event_type: string
          id: string
          start_date: string
          title: string
          year_levels: number[] | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          end_date?: string | null
          event_type: string
          id?: string
          start_date: string
          title: string
          year_levels?: number[] | null
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          end_date?: string | null
          event_type?: string
          id?: string
          start_date?: string
          title?: string
          year_levels?: number[] | null
        }
        Relationships: []
      }
      admin_audit_log: {
        Row: {
          action: string
          admin_id: string
          admin_name: string
          created_at: string
          details: Json | null
          id: string
          target_id: string
          target_type: string
        }
        ComputedFields: never
        Insert: {
          action: string
          admin_id: string
          admin_name: string
          created_at?: string
          details?: Json | null
          id?: string
          target_id: string
          target_type: string
        }
        Update: {
          action?: string
          admin_id?: string
          admin_name?: string
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string
          target_type?: string
        }
        Relationships: []
      }
      ai_literacy_topics: {
        Row: {
          career_id: string
          description: string | null
          id: string
          slug: string
          title: string
          topic_order: number
        }
        ComputedFields: never
        Insert: {
          career_id: string
          description?: string | null
          id?: string
          slug: string
          title: string
          topic_order?: number
        }
        Update: {
          career_id?: string
          description?: string | null
          id?: string
          slug?: string
          title?: string
          topic_order?: number
        }
        Relationships: []
      }
      ai_rate_limits: {
        Row: {
          call_count: number
          minute_bucket: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          call_count?: number
          minute_bucket: string
          user_id: string
        }
        Update: {
          call_count?: number
          minute_bucket?: string
          user_id?: string
        }
        Relationships: []
      }
      chat_memory: {
        Row: {
          chat_key: string
          covered: number
          facts: Json
          summary: string
          updated_at: string
          user_id: string
        }
        Insert: {
          chat_key: string
          covered?: number
          facts?: Json
          summary?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          chat_key?: string
          covered?: number
          facts?: Json
          summary?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      chat_threads: {
        Row: {
          course_id: string
          created_at: string
          id: string
          title: string
          topic_id: string
          user_id: string
        }
        Insert: {
          course_id: string
          created_at?: string
          id?: string
          title: string
          topic_id: string
          user_id: string
        }
        Update: {
          course_id?: string
          created_at?: string
          id?: string
          title?: string
          topic_id?: string
          user_id?: string
        }
        Relationships: []
      }
      concept_edges: {
        Row: {
          course_id: string
          from_id: string
          id: string
          relation: string
          to_id: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          from_id: string
          id?: string
          relation?: string
          to_id: string
        }
        Update: {
          course_id?: string
          from_id?: string
          id?: string
          relation?: string
          to_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "concept_edges_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concept_edges_from_id_fkey"
            columns: ["from_id"]
            isOneToOne: false
            referencedRelation: "concept_nodes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concept_edges_to_id_fkey"
            columns: ["to_id"]
            isOneToOne: false
            referencedRelation: "concept_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      concept_nodes: {
        Row: {
          card_id: string | null
          course_id: string
          created_at: string
          id: string
          label: string
          summary: string
        }
        ComputedFields: never
        Insert: {
          card_id?: string | null
          course_id: string
          created_at?: string
          id?: string
          label: string
          summary?: string
        }
        Update: {
          card_id?: string | null
          course_id?: string
          created_at?: string
          id?: string
          label?: string
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "concept_nodes_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "lesson_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "concept_nodes_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
        ]
      }
      contributions: {
        Row: {
          accuracy_score: number | null
          ai_rejection_reason: string | null
          author_id: string | null
          author_mat: string | null
          author_mat_number: string | null
          author_name: string | null
          content: string | null
          content_type: string | null
          contribution_type: string
          course_id: string | null
          extraction_failure_reason: string | null
          extraction_status: string | null
          id: string
          is_edited: boolean | null
          is_fast_track: boolean | null
          pdf_url: string | null
          raw_extractions: string | null
          review_outcome: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string | null
          submitted_at: string | null
          title: string | null
          updated_at: string | null
          video_url: string | null
          what_it_adds: string | null
        }
        ComputedFields: never
        Insert: {
          accuracy_score?: number | null
          ai_rejection_reason?: string | null
          author_id?: string | null
          author_mat?: string | null
          author_mat_number?: string | null
          author_name?: string | null
          content?: string | null
          content_type?: string | null
          contribution_type?: string
          course_id?: string | null
          extraction_failure_reason?: string | null
          extraction_status?: string | null
          id?: string
          is_edited?: boolean | null
          is_fast_track?: boolean | null
          pdf_url?: string | null
          raw_extractions?: string | null
          review_outcome?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string | null
          submitted_at?: string | null
          title?: string | null
          updated_at?: string | null
          video_url?: string | null
          what_it_adds?: string | null
        }
        Update: {
          accuracy_score?: number | null
          ai_rejection_reason?: string | null
          author_id?: string | null
          author_mat?: string | null
          author_mat_number?: string | null
          author_name?: string | null
          content?: string | null
          content_type?: string | null
          contribution_type?: string
          course_id?: string | null
          extraction_failure_reason?: string | null
          extraction_status?: string | null
          id?: string
          is_edited?: boolean | null
          is_fast_track?: boolean | null
          pdf_url?: string | null
          raw_extractions?: string | null
          review_outcome?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string | null
          submitted_at?: string | null
          title?: string | null
          updated_at?: string | null
          video_url?: string | null
          what_it_adds?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contributions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          id: string
          messages: Json | null
          mode: string
          topic_id: string
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          messages?: Json | null
          mode: string
          topic_id: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          id?: string
          messages?: Json | null
          mode?: string
          topic_id?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      course_topics: {
        Row: {
          course_id: string
          description: string | null
          extracted_at: string
          id: string
          name: string
          slug: string
          source_section: string | null
          topic_order: number
        }
        ComputedFields: never
        Insert: {
          course_id: string
          description?: string | null
          extracted_at?: string
          id?: string
          name: string
          slug: string
          source_section?: string | null
          topic_order?: number
        }
        Update: {
          course_id?: string
          description?: string | null
          extracted_at?: string
          id?: string
          name?: string
          slug?: string
          source_section?: string | null
          topic_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "course_topics_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          active: boolean
          code: string
          created_at: string
          department: string
          description: string
          id: string
          leads_to: string[]
          prerequisites: string[]
          semester: number
          title: string
          updated_at: string
          visible: boolean
          year_level: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          department?: string
          description?: string
          id: string
          leads_to?: string[]
          prerequisites?: string[]
          semester?: number
          title: string
          updated_at?: string
          visible?: boolean
          year_level?: number
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          department?: string
          description?: string
          id?: string
          leads_to?: string[]
          prerequisites?: string[]
          semester?: number
          title?: string
          updated_at?: string
          visible?: boolean
          year_level?: number
        }
        Relationships: []
      }
      exam_dates: {
        Row: {
          course_id: string
          created_at: string
          created_by: string | null
          exam_date: string
          exam_type: string
          id: string
          label: string | null
        }
        ComputedFields: never
        Insert: {
          course_id: string
          created_at?: string
          created_by?: string | null
          exam_date: string
          exam_type?: string
          id?: string
          label?: string | null
        }
        Update: {
          course_id?: string
          created_at?: string
          created_by?: string | null
          exam_date?: string
          exam_type?: string
          id?: string
          label?: string | null
        }
        Relationships: []
      }
      exam_results: {
        Row: {
          feedback_json: Json | null
          grade: string
          id: string
          score: number
          taken_at: string | null
          topic_id: string
          total: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          feedback_json?: Json | null
          grade: string
          id?: string
          score: number
          taken_at?: string | null
          topic_id: string
          total?: number
          user_id: string
        }
        Update: {
          feedback_json?: Json | null
          grade?: string
          id?: string
          score?: number
          taken_at?: string | null
          topic_id?: string
          total?: number
          user_id?: string
        }
        Relationships: []
      }
      feedback: {
        Row: {
          category: string
          contact_email: string | null
          created_at: string | null
          description: string
          group_key: string | null
          id: string
          page_url: string | null
          resolved_at: string | null
          status: string
          title: string
          upvotes: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string
          contact_email?: string | null
          created_at?: string | null
          description: string
          group_key?: string | null
          id?: string
          page_url?: string | null
          resolved_at?: string | null
          status?: string
          title: string
          upvotes?: number | null
          user_id?: string | null
        }
        Update: {
          category?: string
          contact_email?: string | null
          created_at?: string | null
          description?: string
          group_key?: string | null
          id?: string
          page_url?: string | null
          resolved_at?: string | null
          status?: string
          title?: string
          upvotes?: number | null
          user_id?: string | null
        }
        Relationships: []
      }
      keep_alive_log: {
        Row: {
          id: number
          last_ping: string
        }
        ComputedFields: never
        Insert: {
          id: number
          last_ping?: string
        }
        Update: {
          id?: number
          last_ping?: string
        }
        Relationships: []
      }
      knowledge_bases: {
        Row: {
          content: string
          created_at: string
          entity_id: string
          generated_by: string
          id: string
          is_ready: boolean
          last_generated_at: string | null
          quality_score: number | null
          title: string
          type: string
          updated_at: string
          word_count: number | null
        }
        ComputedFields: never
        Insert: {
          content?: string
          created_at?: string
          entity_id: string
          generated_by?: string
          id?: string
          is_ready?: boolean
          last_generated_at?: string | null
          quality_score?: number | null
          title: string
          type: string
          updated_at?: string
          word_count?: never
        }
        Update: {
          content?: string
          created_at?: string
          entity_id?: string
          generated_by?: string
          id?: string
          is_ready?: boolean
          last_generated_at?: string | null
          quality_score?: number | null
          title?: string
          type?: string
          updated_at?: string
          word_count?: never
        }
        Relationships: []
      }
      knowledge_cache: {
        Row: {
          answer_text: string
          created_at: string | null
          hit_count: number | null
          id: string
          keywords: Json | null
          question_text: string
          topic_id: string
        }
        ComputedFields: never
        Insert: {
          answer_text: string
          created_at?: string | null
          hit_count?: number | null
          id?: string
          keywords?: Json | null
          question_text: string
          topic_id: string
        }
        Update: {
          answer_text?: string
          created_at?: string | null
          hit_count?: number | null
          id?: string
          keywords?: Json | null
          question_text?: string
          topic_id?: string
        }
        Relationships: []
      }
      learner_profiles: {
        Row: {
          id: string
          last_updated: string
          profile_text: string
          session_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          last_updated?: string
          profile_text?: string
          session_count?: number
          user_id: string
        }
        Update: {
          id?: string
          last_updated?: string
          profile_text?: string
          session_count?: number
          user_id?: string
        }
        Relationships: []
      }
      lesson_cards: {
        Row: {
          content: string
          course_id: string
          created_at: string
          id: string
          key_points: NonNullable<Json>
          level: string
          overview: Json | null
          parent_id: string | null
          position: number
          source_refs: NonNullable<Json>
          status: string
          title: string
          topic_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: string
          course_id: string
          created_at?: string
          id?: string
          key_points?: NonNullable<Json>
          level?: string
          overview?: Json | null
          parent_id?: string | null
          position?: number
          source_refs?: NonNullable<Json>
          status?: string
          title: string
          topic_id?: string | null
          updated_at?: string
        }
        Update: {
          content?: string
          course_id?: string
          created_at?: string
          id?: string
          key_points?: NonNullable<Json>
          level?: string
          overview?: Json | null
          parent_id?: string | null
          position?: number
          source_refs?: NonNullable<Json>
          status?: string
          title?: string
          topic_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lesson_cards_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lesson_cards_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "lesson_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lesson_cards_topic_id_fkey"
            columns: ["topic_id"]
            isOneToOne: false
            referencedRelation: "course_topics"
            referencedColumns: ["id"]
          },
        ]
      }
      lesson_card_reviews: {
        Row: {
          card_id: string
          source_content: string
          findings: Json
          content_hash: string
          checked_at: string | null
          writer_model: string | null
          unmatched_count: number
          created_at: string
          updated_at: string
        }
        Insert: {
          card_id: string
          source_content: string
          findings?: Json
          content_hash: string
          checked_at?: string | null
          writer_model?: string | null
          unmatched_count?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          card_id?: string
          source_content?: string
          findings?: Json
          content_hash?: string
          checked_at?: string | null
          writer_model?: string | null
          unmatched_count?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "lesson_card_reviews_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: true
            referencedRelation: "lesson_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_questions: {
        Row: {
          id: string
          card_id: string
          section_id: string
          type: string
          position: number
          prompt: string
          options: Json
          status: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          card_id: string
          section_id: string
          type: string
          position: number
          prompt: string
          options?: Json
          status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          card_id?: string
          section_id?: string
          type?: string
          position?: number
          prompt?: string
          options?: Json
          status?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_questions_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "lesson_cards"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quiz_questions_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "lesson_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_answer_keys: {
        Row: {
          question_id: string
          correct_option: number | null
          explanation: string
          marking_points: Json
          created_at: string
        }
        Insert: {
          question_id: string
          correct_option?: number | null
          explanation?: string
          marking_points?: Json
          created_at?: string
        }
        Update: {
          question_id?: string
          correct_option?: number | null
          explanation?: string
          marking_points?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_answer_keys_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: true
            referencedRelation: "quiz_questions"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_attempts: {
        Row: {
          id: string
          user_id: string
          card_id: string
          mcq_answers: Json
          written_answers: Json
          results: Json
          status: string
          created_at: string
          updated_at: string
          graded_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          card_id: string
          mcq_answers?: Json
          written_answers?: Json
          results?: Json
          status?: string
          created_at?: string
          updated_at?: string
          graded_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          card_id?: string
          mcq_answers?: Json
          written_answers?: Json
          results?: Json
          status?: string
          created_at?: string
          updated_at?: string
          graded_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quiz_attempts_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "lesson_cards"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          contribution_id: string | null
          created_at: string
          id: string
          message: string
          read: boolean
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          contribution_id?: string | null
          created_at?: string
          id?: string
          message: string
          read?: boolean
          type: string
          user_id: string
        }
        Update: {
          contribution_id?: string | null
          created_at?: string
          id?: string
          message?: string
          read?: boolean
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_contribution_id_fkey"
            columns: ["contribution_id"]
            isOneToOne: false
            referencedRelation: "contributions"
            referencedColumns: ["id"]
          },
        ]
      }
      past_question_answers: {
        Row: {
          answer: string
          model: string | null
          question_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          answer: string
          model?: string | null
          question_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          answer?: string
          model?: string | null
          question_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "past_question_answers_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: true
            referencedRelation: "past_questions"
            referencedColumns: ["id"]
          },
        ]
      }
      past_questions: {
        Row: {
          answer_hint: string | null
          course_id: string
          created_at: string
          exam_type: string
          id: string
          marks: number | null
          question_text: string
          section: string | null
          semester: number
          uploaded_by: string | null
          uploader_name: string | null
          year: number
        }
        ComputedFields: never
        Insert: {
          answer_hint?: string | null
          course_id: string
          created_at?: string
          exam_type?: string
          id?: string
          marks?: number | null
          question_text: string
          section?: string | null
          semester?: number
          uploaded_by?: string | null
          uploader_name?: string | null
          year: number
        }
        Update: {
          answer_hint?: string | null
          course_id?: string
          created_at?: string
          exam_type?: string
          id?: string
          marks?: number | null
          question_text?: string
          section?: string | null
          semester?: number
          uploaded_by?: string | null
          uploader_name?: string | null
          year?: number
        }
        Relationships: []
      }
      profiles: {
        Row: {
          accuracy_score: number | null
          api_calls: number | null
          avatar_url: string | null
          cache_hits: number | null
          career_path: string | null
          created_at: string | null
          department: string | null
          display_name: string | null
          email: string | null
          id: string
          level: number | null
          mat_number: string | null
          plan_type: string | null
          rejection_note: string | null
          reviewed_contributions: number | null
          status: string | null
          subscription_expires_at: string | null
          terms_accepted_at: string | null
          tier: string | null
          total_contributions: number | null
          tutor_level: number | null
          updated_at: string | null
          weak_areas: string[] | null
          year_level: number | null
        }
        ComputedFields: never
        Insert: {
          accuracy_score?: number | null
          api_calls?: number | null
          avatar_url?: string | null
          cache_hits?: number | null
          career_path?: string | null
          created_at?: string | null
          department?: string | null
          display_name?: string | null
          email?: string | null
          id: string
          level?: number | null
          mat_number?: string | null
          plan_type?: string | null
          rejection_note?: string | null
          reviewed_contributions?: number | null
          status?: string | null
          subscription_expires_at?: string | null
          terms_accepted_at?: string | null
          tier?: string | null
          total_contributions?: number | null
          tutor_level?: number | null
          updated_at?: string | null
          weak_areas?: string[] | null
          year_level?: number | null
        }
        Update: {
          accuracy_score?: number | null
          api_calls?: number | null
          avatar_url?: string | null
          cache_hits?: number | null
          career_path?: string | null
          created_at?: string | null
          department?: string | null
          display_name?: string | null
          email?: string | null
          id?: string
          level?: number | null
          mat_number?: string | null
          plan_type?: string | null
          rejection_note?: string | null
          reviewed_contributions?: number | null
          status?: string | null
          subscription_expires_at?: string | null
          terms_accepted_at?: string | null
          tier?: string | null
          total_contributions?: number | null
          tutor_level?: number | null
          updated_at?: string | null
          weak_areas?: string[] | null
          year_level?: number | null
        }
        Relationships: []
      }
      progress: {
        Row: {
          completed_at: string | null
          id: string
          status: string | null
          topic_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          id?: string
          status?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          id?: string
          status?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: []
      }
      quiz_results: {
        Row: {
          answers_json: Json | null
          id: string
          score: number
          taken_at: string | null
          topic_id: string
          total: number
          user_id: string
          weak_areas: string[] | null
        }
        ComputedFields: never
        Insert: {
          answers_json?: Json | null
          id?: string
          score: number
          taken_at?: string | null
          topic_id: string
          total?: number
          user_id: string
          weak_areas?: string[] | null
        }
        Update: {
          answers_json?: Json | null
          id?: string
          score?: number
          taken_at?: string | null
          topic_id?: string
          total?: number
          user_id?: string
          weak_areas?: string[] | null
        }
        Relationships: []
      }
      scenario_results: {
        Row: {
          gaps: string[] | null
          id: string
          radar_json: Json | null
          score: number
          strengths: string[] | null
          taken_at: string | null
          topic_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          gaps?: string[] | null
          id?: string
          radar_json?: Json | null
          score: number
          strengths?: string[] | null
          taken_at?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          gaps?: string[] | null
          id?: string
          radar_json?: Json | null
          score?: number
          strengths?: string[] | null
          taken_at?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: []
      }
      session_states: {
        Row: {
          id: string
          session_key: string
          state: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          session_key: string
          state?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          id?: string
          session_key?: string
          state?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      student_concept_state: {
        Row: {
          last_seen: string
          mastery: number
          node_id: string
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          last_seen?: string
          mastery?: number
          node_id: string
          note?: string | null
          user_id: string
        }
        Update: {
          last_seen?: string
          mastery?: number
          node_id?: string
          note?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_concept_state_node_id_fkey"
            columns: ["node_id"]
            isOneToOne: false
            referencedRelation: "concept_nodes"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_replies: {
        Row: {
          action_id: string
          body: string
          created_at: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          action_id: string
          body?: string
          created_at?: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          action_id?: string
          body?: string
          created_at?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      student_memory: {
        Row: { data: Json; updated_at: string; user_id: string }
        Insert: { data?: Json; updated_at?: string; user_id: string }
        Update: { data?: Json; updated_at?: string; user_id?: string }
        Relationships: []
      }
      student_memory_update_limits: {
        Row: { call_count: number; day: string; in_progress: boolean; lock_at: string | null; user_id: string }
        Insert: { call_count?: number; day: string; in_progress?: boolean; lock_at?: string | null; user_id: string }
        Update: { call_count?: number; day?: string; in_progress?: boolean; lock_at?: string | null; user_id?: string }
        Relationships: []
      }
      student_memory_update_cursors: {
        Row: { chat_key: string; student_turn_count: number; updated_at: string; user_id: string }
        Insert: { chat_key: string; student_turn_count?: number; updated_at?: string; user_id: string }
        Update: { chat_key?: string; student_turn_count?: number; updated_at?: string; user_id?: string }
        Relationships: []
      }
      student_learning_prefs: {
        Row: {
          depth: string
          example_style: string
          monitoring: boolean
          placement_status: string
          tone: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          depth?: string
          example_style?: string
          monitoring?: boolean
          placement_status?: string
          tone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          depth?: string
          example_style?: string
          monitoring?: boolean
          placement_status?: string
          tone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      study_note_chunks: {
        Row: {
          chunk_index: number
          content: string
          course_id: string
          created_at: string | null
          embedding: string | null
          heading: string
          id: string
          token_est: number
        }
        ComputedFields: never
        Insert: {
          chunk_index: number
          content: string
          course_id: string
          created_at?: string | null
          embedding?: string | null
          heading?: string
          id?: string
          token_est?: number
        }
        Update: {
          chunk_index?: number
          content?: string
          course_id?: string
          created_at?: string | null
          embedding?: string | null
          heading?: string
          id?: string
          token_est?: number
        }
        Relationships: []
      }
      study_notes: {
        Row: {
          content: string
          course_id: string
          embedding_chunk_count: number | null
          embedding_error: string | null
          embedding_status: string
          embedding_updated_at: string | null
          generated_at: string | null
          id: string
          included_contribution_ids: string[] | null
          raw_extractions: string | null
          source_count: number | null
          sync_meta: Json | null
        }
        ComputedFields: never
        Insert: {
          content: string
          course_id: string
          embedding_chunk_count?: number | null
          embedding_error?: string | null
          embedding_status?: string
          embedding_updated_at?: string | null
          generated_at?: string | null
          id?: string
          included_contribution_ids?: string[] | null
          raw_extractions?: string | null
          source_count?: number | null
          sync_meta?: Json | null
        }
        Update: {
          content?: string
          course_id?: string
          embedding_chunk_count?: number | null
          embedding_error?: string | null
          embedding_status?: string
          embedding_updated_at?: string | null
          generated_at?: string | null
          id?: string
          included_contribution_ids?: string[] | null
          raw_extractions?: string | null
          source_count?: number | null
          sync_meta?: Json | null
        }
        Relationships: []
      }
      subscription_events: {
        Row: {
          amount_kobo: number | null
          created_at: string | null
          event_type: string
          expires_at: string | null
          id: string
          paystack_ref: string | null
          plan_type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_kobo?: number | null
          created_at?: string | null
          event_type: string
          expires_at?: string | null
          id?: string
          paystack_ref?: string | null
          plan_type?: string | null
          user_id: string
        }
        Update: {
          amount_kobo?: number | null
          created_at?: string | null
          event_type?: string
          expires_at?: string | null
          id?: string
          paystack_ref?: string | null
          plan_type?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      system_logs: {
        Row: {
          correlation_id: string | null
          created_at: string | null
          data: Json | null
          duration: number | null
          id: string
          level: string
          module: string
          msg: string
          session_id: string | null
          ts: string
          url: string | null
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          correlation_id?: string | null
          created_at?: string | null
          data?: Json | null
          duration?: number | null
          id?: string
          level: string
          module: string
          msg: string
          session_id?: string | null
          ts: string
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          correlation_id?: string | null
          created_at?: string | null
          data?: Json | null
          duration?: number | null
          id?: string
          level?: string
          module?: string
          msg?: string
          session_id?: string | null
          ts?: string
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      topic_flags: {
        Row: {
          course_id: string
          flagged_at: string
          id: string
          topic_name: string
        }
        ComputedFields: never
        Insert: {
          course_id: string
          flagged_at?: string
          id?: string
          topic_name: string
        }
        Update: {
          course_id?: string
          flagged_at?: string
          id?: string
          topic_name?: string
        }
        Relationships: []
      }
      topic_progress: {
        Row: {
          completed_at: string | null
          id: string
          status: string | null
          topic_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          id?: string
          status?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          id?: string
          status?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      begin_student_memory_update: { Args: { p_user_id: string }; Returns: boolean }
      finish_student_memory_update: { Args: { p_user_id: string }; Returns: undefined }

      cleanup_ai_rate_limits: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      delete_expired_exam_dates: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      delete_user_data: { Args: { target_user_id: string }; Returns: undefined }
      get_topic_flag_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          count: number
          course_id: string
          topic_name: string
        }[]
      }
      increment_ai_call_count: {
        Args: { p_bucket: string; p_user_id: string }
        Returns: undefined
      }
      is_admin:
        | { Args: Record<PropertyKey, never>; Returns: boolean }
        | { Args: { _user_id: string }; Returns: boolean }
      is_admin_or_trusted: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      ping: { Args: Record<PropertyKey, never>; Returns: string }
      refund_ai_call: {
        Args: { p_bucket: string; p_user_id: string }
        Returns: undefined
      }
      reserve_ai_call: {
        Args: { p_day_limit: number; p_minute_limit: number; p_user_id: string }
        Returns: {
          bucket: string
          ok: boolean
          reason: string
          today: number
        }[]
      }
      search_note_chunks: {
        Args: { p_course_id: string; p_embedding: string; p_limit?: number }
        Returns: {
          chunk_index: number
          content: string
          heading: string
          similarity: number
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
