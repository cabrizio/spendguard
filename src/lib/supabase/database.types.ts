export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      account_openings: {
        Row: {
          amount_cents: number;
          effective_on: string;
          household_id: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          effective_on: string;
          household_id: string;
          version?: number;
        };
        Update: {
          amount_cents?: number;
          effective_on?: string;
          household_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "account_openings_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: true;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "account_openings_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: true;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      budgets: {
        Row: {
          category: Database["public"]["Enums"]["budget_category"];
          household_id: string;
          limit_cents: number;
          month: string;
        };
        ComputedFields: never;
        Insert: {
          category: Database["public"]["Enums"]["budget_category"];
          household_id: string;
          limit_cents: number;
          month: string;
        };
        Update: {
          category?: Database["public"]["Enums"]["budget_category"];
          household_id?: string;
          limit_cents?: number;
          month?: string;
        };
        Relationships: [
          {
            foreignKeyName: "budgets_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "budgets_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      cash_state: {
        Row: {
          household_id: string;
          last_order: number;
          revision: number;
        };
        ComputedFields: never;
        Insert: {
          household_id: string;
          last_order?: number;
          revision?: number;
        };
        Update: {
          household_id?: string;
          last_order?: number;
          revision?: number;
        };
        Relationships: [
          {
            foreignKeyName: "cash_state_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: true;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "cash_state_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: true;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      expenses: {
        Row: {
          amount_cents: number;
          category: Database["public"]["Enums"]["budget_category"];
          created_at: string;
          created_by: string;
          goal_vault_id: string | null;
          household_id: string;
          id: string;
          payee: string;
          save_order: number;
          spent_on: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          category: Database["public"]["Enums"]["budget_category"];
          created_at?: string;
          created_by?: string;
          goal_vault_id?: string | null;
          household_id: string;
          id?: string;
          payee: string;
          save_order: number;
          spent_on: string;
          version?: number;
        };
        Update: {
          amount_cents?: number;
          category?: Database["public"]["Enums"]["budget_category"];
          created_at?: string;
          created_by?: string;
          goal_vault_id?: string | null;
          household_id?: string;
          id?: string;
          payee?: string;
          save_order?: number;
          spent_on?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "expenses_goal_vault_fkey";
            columns: ["household_id", "goal_vault_id"];
            isOneToOne: false;
            referencedRelation: "goal_vault_holdings";
            referencedColumns: ["household_id", "goal_vault_id"];
          },
          {
            foreignKeyName: "expenses_goal_vault_fkey";
            columns: ["household_id", "goal_vault_id"];
            isOneToOne: false;
            referencedRelation: "goal_vaults";
            referencedColumns: ["household_id", "id"];
          },
          {
            foreignKeyName: "expenses_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "expenses_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      goal_vault_moves: {
        Row: {
          amount_cents: number;
          created_at: string;
          created_by: string;
          direction: string;
          goal_vault_id: string;
          household_id: string;
          id: string;
          kind: string;
          moved_on: string;
          note: string | null;
          save_order: number;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          created_by?: string;
          direction: string;
          goal_vault_id: string;
          household_id: string;
          id: string;
          kind?: string;
          moved_on: string;
          note?: string | null;
          save_order: number;
          version?: number;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          created_by?: string;
          direction?: string;
          goal_vault_id?: string;
          household_id?: string;
          id?: string;
          kind?: string;
          moved_on?: string;
          note?: string | null;
          save_order?: number;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "goal_vault_moves_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "goal_vault_moves_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "goal_vault_moves_household_id_goal_vault_id_fkey";
            columns: ["household_id", "goal_vault_id"];
            isOneToOne: false;
            referencedRelation: "goal_vault_holdings";
            referencedColumns: ["household_id", "goal_vault_id"];
          },
          {
            foreignKeyName: "goal_vault_moves_household_id_goal_vault_id_fkey";
            columns: ["household_id", "goal_vault_id"];
            isOneToOne: false;
            referencedRelation: "goal_vaults";
            referencedColumns: ["household_id", "id"];
          },
        ];
      };
      goal_vaults: {
        Row: {
          category: Database["public"]["Enums"]["goal_vault_category"];
          close_disposition: string | null;
          closed_at: string | null;
          closed_by: string | null;
          created_at: string;
          created_by: string;
          household_id: string;
          id: string;
          name: string;
          starting_cents: number;
          starting_on: string;
          status: string;
          target_cents: number;
          target_on: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          category: Database["public"]["Enums"]["goal_vault_category"];
          close_disposition?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string;
          household_id: string;
          id: string;
          name: string;
          starting_cents?: number;
          starting_on: string;
          status?: string;
          target_cents: number;
          target_on?: string | null;
          version?: number;
        };
        Update: {
          category?: Database["public"]["Enums"]["goal_vault_category"];
          close_disposition?: string | null;
          closed_at?: string | null;
          closed_by?: string | null;
          created_at?: string;
          created_by?: string;
          household_id?: string;
          id?: string;
          name?: string;
          starting_cents?: number;
          starting_on?: string;
          status?: string;
          target_cents?: number;
          target_on?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "goal_vaults_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "goal_vaults_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      household_members: {
        Row: {
          household_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          household_id: string;
          user_id: string;
        };
        Update: {
          household_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "household_members_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      households: {
        Row: {
          currency: Database["public"]["Enums"]["household_currency"];
          id: string;
          name: string;
          owner_id: string;
          time_zone: string;
        };
        ComputedFields: never;
        Insert: {
          currency?: Database["public"]["Enums"]["household_currency"];
          id?: string;
          name: string;
          owner_id?: string;
          time_zone?: string;
        };
        Update: {
          currency?: Database["public"]["Enums"]["household_currency"];
          id?: string;
          name?: string;
          owner_id?: string;
          time_zone?: string;
        };
        Relationships: [];
      };
      income_payments: {
        Row: {
          amount_cents: number;
          created_at: string;
          created_by: string;
          description: string | null;
          household_id: string;
          id: string;
          kind: string;
          received_on: string;
          save_order: number;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          created_at?: string;
          created_by?: string;
          description?: string | null;
          household_id: string;
          id: string;
          kind: string;
          received_on: string;
          save_order: number;
          version?: number;
        };
        Update: {
          amount_cents?: number;
          created_at?: string;
          created_by?: string;
          description?: string | null;
          household_id?: string;
          id?: string;
          kind?: string;
          received_on?: string;
          save_order?: number;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "income_payments_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "income_payments_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      salary_expectations: {
        Row: {
          amount_cents: number;
          household_id: string;
          month: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          household_id: string;
          month: string;
          version?: number;
        };
        Update: {
          amount_cents?: number;
          household_id?: string;
          month?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "salary_expectations_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "salary_expectations_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      goal_vault_holdings: {
        Row: {
          goal_vault_id: string;
          holding_cents: number | null;
          household_id: string;
        };
        ComputedFields: never;
        Insert: {
          goal_vault_id?: string | null;
          holding_cents?: never;
          household_id?: string | null;
        };
        Update: {
          goal_vault_id?: string | null;
          holding_cents?: never;
          household_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "goal_vaults_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "household_accounts";
            referencedColumns: ["household_id"];
          },
          {
            foreignKeyName: "goal_vaults_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      household_accounts: {
        Row: {
          account_cents: number | null;
          household_id: string;
        };
        ComputedFields: never;
        Relationships: [];
      };
      household_time_zones: {
        Row: {
          name: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      accept_ownership: { Args: { target: string }; Returns: undefined };
      cancel_ownership: { Args: { target: string }; Returns: undefined };
      cancel_undelivered_invitation: {
        Args: { invitation_id: string; target: string };
        Returns: undefined;
      };
      cash_snapshot: { Args: { query: Json; target: string }; Returns: Json };
      close_goal_vault: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      confirm_import: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      create_expense: {
        Args: {
          cents: number;
          expense_category: Database["public"]["Enums"]["budget_category"];
          expense_id: string;
          merchant: string;
          purchase_date: string;
          target: string;
        };
        Returns: {
          amount_cents: number;
          category: Database["public"]["Enums"]["budget_category"];
          created_at: string;
          created_by: string;
          goal_vault_id: string | null;
          household_id: string;
          id: string;
          payee: string;
          save_order: number;
          spent_on: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "expenses";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_goal_vault: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      create_income: { Args: { command: Json; target: string }; Returns: Json };
      create_purchase: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      decline_ownership: { Args: { target: string }; Returns: undefined };
      delete_expense: {
        Args: { expected_version: number; expense_id: string; target: string };
        Returns: undefined;
      };
      delete_goal_vault: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      delete_goal_vault_move: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      delete_income: { Args: { command: Json; target: string }; Returns: Json };
      health_check: { Args: Record<PropertyKey, never>; Returns: boolean };
      household_access: {
        Args: { target: string };
        Returns: {
          email: string;
          entry_id: string;
          expires_at: string;
          kind: string;
        }[];
      };
      household_activity: {
        Args: { before?: number; target: string };
        Returns: Json;
      };
      household_month: {
        Args: { target: string };
        Returns: {
          has_limits: boolean;
          month_start: string;
          planned_cents: string;
          spent_cents: string;
        }[];
      };
      import_matches: { Args: { query: Json; target: string }; Returns: Json };
      invitee_is_approved: {
        Args: { recipient: string; target: string };
        Returns: boolean;
      };
      issue_invitation: {
        Args: { recipient: string; target: string; token_digest: string };
        Returns: string;
      };
      leave_household: { Args: { target: string }; Returns: undefined };
      monthly_category_totals: {
        Args: { period_start: string; target: string };
        Returns: {
          category: Database["public"]["Enums"]["budget_category"];
          has_limit: boolean;
          planned_cents: string;
          remaining_cents: string;
          spent_cents: string;
        }[];
      };
      monthly_totals: {
        Args: { period_start: string; target: string };
        Returns: {
          has_limits: boolean;
          month_start: string;
          planned_cents: string;
          remaining_cents: string;
          spent_cents: string;
        }[];
      };
      move_goal_vault: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      my_ownership_offers: {
        Args: Record<PropertyKey, never>;
        Returns: {
          expires_at: string;
          household_id: string;
          household_name: string;
        }[];
      };
      offer_ownership: {
        Args: { member: string; target: string };
        Returns: undefined;
      };
      preview_opening: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      record_denial: { Args: { kind: string }; Returns: undefined };
      record_invitation_failure: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      record_sessions_signed_out: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      redeem_invitation: { Args: { token: string }; Returns: string };
      redeem_invitation_v2: { Args: { token: string }; Returns: Json };
      refuse_invitation: { Args: { token: string }; Returns: undefined };
      remove_member: {
        Args: { member_id: string; target: string };
        Returns: undefined;
      };
      reopen_goal_vault: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      request_step_up: {
        Args: { digest: string; salt: string };
        Returns: Json;
      };
      revoke_invitation: {
        Args: { invitation_id: string; target: string };
        Returns: undefined;
      };
      set_expectation: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      set_opening: { Args: { command: Json; target: string }; Returns: Json };
      update_expense: {
        Args: {
          cents: number;
          expected_version: number;
          expense_category: Database["public"]["Enums"]["budget_category"];
          expense_id: string;
          merchant: string;
          purchase_date: string;
          target: string;
        };
        Returns: {
          amount_cents: number;
          category: Database["public"]["Enums"]["budget_category"];
          created_at: string;
          created_by: string;
          goal_vault_id: string | null;
          household_id: string;
          id: string;
          payee: string;
          save_order: number;
          spent_on: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "expenses";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_goal_vault: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      update_goal_vault_move: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      update_income: { Args: { command: Json; target: string }; Returns: Json };
      update_purchase: {
        Args: { command: Json; target: string };
        Returns: Json;
      };
      vault_snapshot: { Args: { query: Json; target: string }; Returns: Json };
      verify_step_up: { Args: { code: string }; Returns: Json };
    };
    Enums: {
      budget_category:
        "Housing" | "Groceries" | "Transport" | "Leisure" | "Other";
      goal_vault_category:
        "holiday" | "home" | "car" | "emergency" | "education" | "other";
      household_currency: "USD" | "EUR";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      budget_category: [
        "Housing",
        "Groceries",
        "Transport",
        "Leisure",
        "Other",
      ],
      goal_vault_category: [
        "holiday",
        "home",
        "car",
        "emergency",
        "education",
        "other",
      ],
      household_currency: ["USD", "EUR"],
    },
  },
} as const;
