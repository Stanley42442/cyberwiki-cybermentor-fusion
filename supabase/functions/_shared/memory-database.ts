export type MemoryJson = string | number | boolean | null | { [key: string]: MemoryJson | undefined } | MemoryJson[];
export interface MemoryDatabase {
  public: {
    Tables: {
      student_memory: {
        Row: { user_id: string; data: MemoryJson; updated_at: string };
        Insert: { user_id: string; data?: MemoryJson; updated_at?: string };
        Update: { user_id?: string; data?: MemoryJson; updated_at?: string };
        Relationships: [];
      };
      student_learning_prefs: {
        Row: { user_id: string; depth: string | null; tone: string | null; example_style: string | null };
        Insert: { user_id: string; depth?: string | null; tone?: string | null; example_style?: string | null };
        Update: { user_id?: string; depth?: string | null; tone?: string | null; example_style?: string | null };
        Relationships: [];
      };
      student_memory_update_limits: {
        Row: { user_id: string; day: string; call_count: number; in_progress: boolean; lock_at: string | null };
        Insert: { user_id: string; day: string; call_count?: number; in_progress?: boolean; lock_at?: string | null };
        Update: { user_id?: string; day?: string; call_count?: number; in_progress?: boolean; lock_at?: string | null };
        Relationships: [];
      };
      student_memory_update_cursors: {
        Row: { user_id: string; chat_key: string; student_turn_count: number; updated_at: string };
        Insert: { user_id: string; chat_key: string; student_turn_count?: number; updated_at?: string };
        Update: { user_id?: string; chat_key?: string; student_turn_count?: number; updated_at?: string };
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      begin_student_memory_update: { Args: { p_user_id: string }; Returns: boolean };
      finish_student_memory_update: { Args: { p_user_id: string }; Returns: undefined };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
}
