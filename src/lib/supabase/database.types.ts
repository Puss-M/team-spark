/**
 * Hand-written subset of the generated `Database` type.
 *
 * It covers only what the data layer touches — the four tables and the two
 * retrieval RPCs from `supabase/migrations/20260101000000_init.sql`. Keeping it
 * hand-written keeps the app type-safe without a generation step, at the cost
 * of needing a manual edit whenever the migration changes.
 *
 * Note on `embedding`: PostgREST transports `vector(384)` as a text literal
 * (`"[0.1,0.2,...]"`), not a JSON array, so the Row/Insert types say `string`.
 */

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
      profiles: {
        Row: {
          id: string;
          display_name: string;
          avatar_url: string | null;
          role: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          display_name: string;
          avatar_url?: string | null;
          role?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string;
          avatar_url?: string | null;
          role?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      ideas: {
        Row: {
          id: string;
          author_id: string | null;
          author_label: string;
          title: string;
          content: string;
          is_public: boolean;
          tags: string[];
          embedding: string | null;
          likes_count: number;
          comments_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          author_id?: string | null;
          author_label?: string;
          title: string;
          content: string;
          is_public?: boolean;
          tags?: string[];
          embedding?: string | null;
          likes_count?: number;
          comments_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          author_id?: string | null;
          author_label?: string;
          title?: string;
          content?: string;
          is_public?: boolean;
          tags?: string[];
          embedding?: string | null;
          likes_count?: number;
          comments_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'ideas_author_id_fkey';
            columns: ['author_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      comments: {
        Row: {
          id: string;
          idea_id: string;
          user_id: string;
          content: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          idea_id: string;
          user_id: string;
          content: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          idea_id?: string;
          user_id?: string;
          content?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'comments_idea_id_fkey';
            columns: ['idea_id'];
            isOneToOne: false;
            referencedRelation: 'ideas';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'comments_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      likes: {
        Row: {
          idea_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          idea_id: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          idea_id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'likes_idea_id_fkey';
            columns: ['idea_id'];
            isOneToOne: false;
            referencedRelation: 'ideas';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'likes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      match_ideas: {
        Args: {
          query_embedding: string;
          match_threshold?: number;
          match_count?: number;
          exclude_idea_id?: string | null;
        };
        Returns: Array<{
          id: string;
          author_id: string | null;
          author_label: string;
          title: string;
          content: string;
          is_public: boolean;
          tags: string[];
          likes_count: number;
          comments_count: number;
          created_at: string;
          updated_at: string;
          similarity: number;
        }>;
      };
      search_ideas: {
        Args: {
          q: string;
          page_size?: number;
          page_offset?: number;
          only_author?: string | null;
          any_tags?: string[] | null;
        };
        Returns: Array<{
          id: string;
          author_id: string | null;
          author_label: string;
          title: string;
          content: string;
          is_public: boolean;
          tags: string[];
          likes_count: number;
          comments_count: number;
          created_at: string;
          updated_at: string;
          /** Window count over the full filtered result set. */
          total_count: number;
        }>;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

/** Convenience aliases used by the repository layer. */
export type IdeaRow = Database['public']['Tables']['ideas']['Row'];
export type IdeaInsert = Database['public']['Tables']['ideas']['Insert'];
export type IdeaUpdate = Database['public']['Tables']['ideas']['Update'];
export type CommentRow = Database['public']['Tables']['comments']['Row'];
export type ProfileRow = Database['public']['Tables']['profiles']['Row'];
