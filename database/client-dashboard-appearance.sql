-- Additive presentation setting. No existing client, assistant, project or usage rows are changed.
CREATE TABLE IF NOT EXISTS public.portal_client_dashboard_appearance (
  client_id BIGINT PRIMARY KEY REFERENCES public.portal_clients(id) ON DELETE CASCADE,
  style TEXT NOT NULL CHECK (style IN ('classic','donut','bento','compact','dark','action')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
