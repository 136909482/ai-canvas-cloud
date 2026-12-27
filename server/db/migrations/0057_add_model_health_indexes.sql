-- Only completed attempts at the user task level count toward model health.
CREATE INDEX IF NOT EXISTS official_tasks_health_idx
  ON public.official_generation_tasks (completed_at) INCLUDE (model_id, status)
  WHERE status IN ('succeeded', 'failed');
CREATE INDEX IF NOT EXISTS official_chat_health_idx
  ON public.official_chat_requests (completed_at) INCLUDE (model_id, status)
  WHERE status IN ('succeeded', 'failed');
