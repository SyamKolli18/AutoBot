export type FollowStatus = "FOLLOWING" | "NOT_FOLLOWING" | "UNKNOWN";
export type Paged<T> = { total: number; page: number; page_size: number; items: T[] };
export type Issue = { level: "error" | "warning"; message: string; node: string | null };
export type GraphNode = { id: string; type: string; position: { x: number; y: number }; config: Record<string, any> };
export type GraphEdge = { source: string; sourceHandle: string; target: string };
export type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

export type Wizard = {
  trigger: "comment" | "dm" | "story"; media_scope: "selected" | "all" | "future"; media_ids: string[]; match: "any" | "exact" | "contains" | "whole_word" | "starts_with";
  keywords: string[]; excluded: string[]; public_reply_enabled: boolean; public_replies: string[]; opening_text: string; opening_button: string; opening_fallback: string; opening_keywords: string[];
  require_follow: boolean; follow_text: string; follow_button: string; verify_button: string; retry_text: string; retry_button: string; unknown_text: string; unknown_button: string; max_verify_attempts: number;
  resource_id: string; resource_text: string; resource_button: string; collect_lead: boolean; lead_consent_text: string; lead_prompt_text: string;
};
export type Automation = {
  id: string; account_id: string; name: string; description: string | null; template: string | null; status: "draft" | "active" | "paused"; pause_reason: string | null; priority: number;
  settings: { cooldown_minutes: number }; published_at: string | null; published_version_id: string | null; revision: number; updated_at: string; has_wizard: boolean;
  starts_at: string | null; ends_at: string | null; schedule: "waiting" | "ended" | null;
  trigger: { type: string | null; keywords: string[]; match: string | null; media_scope: string | null; media_ids: string[] };
  runs?: number; delivered?: number; last_run_at?: string | null; graph: Graph; wizard: Wizard | null; issues?: Issue[]; version_number?: number | null; open_conversations?: number; has_unpublished_changes?: boolean;
};
export type Catalog = { nodes: { type: string; label: string; handles: string[]; defaults: Record<string, any> }[]; templates: { id: string; name: string; description: string; wizard: Wizard }[]; wizard_defaults: Wizard };
export type Check = { key: string; label: string; state: "ok" | "warn" | "fail" | "unknown"; detail: string };
export type Account = {
  id: string; ig_user_id: string; username: string; name: string | null; profile_picture_url: string | null; account_type: string | null; followers_count: number | null; status: string; status_reason: string | null;
  paused: boolean; token_expires_at: string | null; last_webhook_at: string | null; checklist: Check[];
};
export type AccountsResponse = {
  items: Account[]; app: { configured: boolean; graph_version: string; redirect_uri: string; webhook_url: string; deauthorize_url: string; data_deletion_url: string; privacy_url: string; verify_token_set: boolean; https: boolean };
};
export type Media = {
  id: string; account_id: string; ig_media_id: string; media_type: string; is_reel: boolean; caption: string | null; permalink: string | null; thumbnail_url: string | null; like_count: number | null; comments_count: number | null;
  insights: Record<string, number> | null; published_at: string | null; missing_since: string | null; automations: { id: string; name: string; status: string }[];
};
export type Resource = {
  id: string; name: string; description: string | null; category: string; kind: "link" | "file"; url_host: string | null; button_label: string; enabled: boolean; expires_at: string | null; track_clicks: boolean;
  link_ttl_hours: number | null; file: { name: string; size: number } | null; automations: { id: string; name: string; status: string }[]; deliveries: number; clicks: number; created_at: string;
};
export type Contact = {
  id: string; username: string | null; name: string | null; fields: Record<string, string>; follow_status: FollowStatus; follow_checked_at: string | null; last_user_message_at: string | null; window_open: boolean; window_expires_at: string | null;
  automation_paused: boolean; created_at: string; tags: string[]; opted_out: boolean; blocked: boolean; automation: { name: string; status: string; execution_id: string } | null;
};
export type ContactDetail = Contact & {
  conversation_id: string | null; deliveries: { id: string; resource: string; status: string; sent_at: string | null }[]; verifications: { id: string; result: FollowStatus; checked_at: string }[]; notes: { id: string; body: string; created_at: string }[];
};
export type Message = { id: string; direction: "in" | "out"; kind: string; text: string; buttons: { type: string; title: string; url?: string | null; payload?: string }[]; source?: string; status: string; created_at: string };
export type Conversation = { id: string; unread_count: number; last_message_at: string; last_direction: string; preview: string; contact: Contact };
